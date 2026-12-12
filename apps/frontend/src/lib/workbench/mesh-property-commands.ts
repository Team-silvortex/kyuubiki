import { preservePanelEdgesAfterMove, type PanelModel } from "../models/panel-edge.ts";
import { assertValidBatchSpan, type BatchVector } from "./model-batch-geometry.ts";
import { batchAssert, ModelBatchError } from "./model-batch-selection.ts";

const coordinates = ["x", "y", "z"] as const;
const section = ["area", "moment_of_inertia", "section_modulus", "thickness"] as const;
type Axis = typeof coordinates[number];
type Section = typeof section[number];
export type MeshField = Axis | Section;
export type MeshPatch = Partial<Record<MeshField, number>>;
export type MeshTarget = { kind: "member" | "node"; indices: readonly number[] };
type Point = BatchVector & { id: string };
type Cell = Partial<Record<Section, number>> & {
  id: string; node_i: number; node_j: number; node_k?: number; node_l?: number;
};
export type PropertyMesh = { nodes: Point[]; elements: Cell[] };

function fieldsFor(mesh: PropertyMesh, target: MeshTarget): readonly MeshField[] {
  const first = target.indices[0];
  if (target.kind === "node") return mesh.nodes[first]?.z === undefined ? ["x", "y"] : coordinates;
  const element = mesh.elements[first];
  if (element?.node_k !== undefined) return ["thickness"];
  return element && "moment_of_inertia" in element ? ["area", "moment_of_inertia", "section_modulus"] : ["area"];
}

export function describeMeshProperties(mesh: PropertyMesh, target: MeshTarget) {
  const rows = target.kind === "node" ? mesh.nodes : mesh.elements;
  if (target.indices.length < 2) return [];
  const fields = fieldsFor(mesh, target).map(field => ({ field, min: Infinity, max: -Infinity }));
  for (const index of target.indices) {
    if (!Number.isSafeInteger(index) || !rows[index]) return [];
    const row: MeshPatch = rows[index];
    for (const range of fields) {
      const value = row[range.field];
      if (value === undefined || !Number.isFinite(value)) return [];
      range.min = Math.min(range.min, value);
      range.max = Math.max(range.max, value);
    }
  }
  return fields;
}

function turn(a: Point, b: Point, c: Point) {
  batchAssert(a && b && c, "invalid_topology");
  const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  batchAssert(Number.isFinite(det) && det !== 0, "degenerate_member");
  return Math.sign(det);
}

function structuralPanel(mesh: PropertyMesh): mesh is PanelModel {
  const node = mesh.nodes[0], cell = mesh.elements[0];
  return !!node && "fix_x" in node && !!cell && cell.node_k !== undefined && "youngs_modulus" in cell;
}

function validateMove(mesh: PropertyMesh, next: PropertyMesh, selected: ReadonlySet<number>) {
  // Also check adjacent cells: moving one endpoint can collapse an unselected member.
  for (const { node_i: i, node_j: j, node_k: k, node_l: l } of mesh.elements) {
    if (!selected.has(i) && !selected.has(j) && (k === undefined || !selected.has(k)) &&
        (l === undefined || !selected.has(l))) continue;
    if (k === undefined) {
      assertValidBatchSpan(next.nodes[i], next.nodes[j]);
      continue;
    }
    // Preserve orientation at every corner, not just the total signed area of a quad.
    const ring = l === undefined ? [i, j, k] : [i, j, k, l];
    const sign = turn(mesh.nodes[i], mesh.nodes[j], mesh.nodes[k]);
    for (let n = 0; n < ring.length; n++) {
      const a = ring[n], b = ring[(n + 1) % ring.length], c = ring[(n + 2) % ring.length];
      batchAssert(turn(next.nodes[a], next.nodes[b], next.nodes[c]) === sign, "degenerate_member");
    }
  }
  if (structuralPanel(mesh) && structuralPanel(next)) {
    try { preservePanelEdgesAfterMove(mesh, next); }
    catch (error) {
      if (error instanceof Error && error.message.startsWith("panel_edge:")) throw new ModelBatchError("boundary_changed");
      throw error;
    }
  }
}

export function applyMeshProperties<T extends PropertyMesh>(
  mesh: T, target: MeshTarget, patch: MeshPatch, translate = false,
): T {
  const isNode = target.kind === "node";
  batchAssert((isNode || target.kind === "member") && (!translate || isNode), "invalid_operation");
  const indices = new Set(target.indices);
  batchAssert(indices.size >= 2, "empty_selection");
  const allowed = fieldsFor(mesh, target);
  const keys = Object.keys(patch) as MeshField[];
  batchAssert(keys.length && keys.every(key => allowed.includes(key) && Number.isFinite(patch[key]) &&
    (isNode || patch[key]! > 0)), "invalid_properties");

  const rows = isNode ? mesh.nodes : mesh.elements;
  let edited = rows;
  for (const index of indices) {
    const row = rows[index];
    batchAssert(Number.isSafeInteger(index) && row, "invalid_indices");
    const current: MeshPatch = row;
    let changes: MeshPatch | undefined;
    for (const key of keys) {
      const value = current[key];
      batchAssert(value !== undefined && Number.isFinite(value), "invalid_properties");
      const next = translate ? value + patch[key]! : patch[key]!;
      // A rounded-away translation on just one node would distort the selection.
      batchAssert(Number.isFinite(next) && (!translate || patch[key] === 0 || next !== value), "invalid_number");
      if (next !== value) (changes ??= {})[key] = next;
    }
    if (!changes) continue;
    if (edited === rows) edited = rows.slice();
    edited[index] = { ...row, ...changes };
  }
  if (edited === rows) return mesh;
  const result = { ...mesh, [isNode ? "nodes" : "elements"]: edited };
  if (isNode) validateMove(mesh, result, indices);
  return result;
}
