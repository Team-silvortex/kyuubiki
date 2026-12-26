import type { WorkflowResultItem } from "@/lib/api/workflow-types";
import { convertQuantity, nativeUnit, resultLimits } from "@/lib/workbench/workflow-result-panel";

export type SolidItem = Extract<WorkflowResultItem, { kind: "solid3d" }>;
export type Vec = [number, number, number];
type Face = { nodes: Vec; cell: number };
export type Surface = {
  positions: Vec[];
  faces: Face[];
  nodal: boolean;
  values: number[];
  min: number;
  max: number;
};
export type Prepared = { surface: Surface } | { error: "limit" | "gateContract" | "viewScale" };

// Only preview bounded linear tetrahedra. Never show the first N cells as
// though they were the complete surface of a larger or higher-order mesh.
export const previewBudget = { nodes: 16_384, cells: 32_768 };
const bad = { error: "gateContract" } as const;
const record = (o: unknown): o is Record<string, unknown> =>
  !!o && typeof o === "object" && !Array.isArray(o);
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const localFaces = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];
const corners = ["node_a", "node_b", "node_c", "node_d"];

function orientation(vertices: Vec[], ids: number[]) {
  const [p, a, b, c] = ids.map(i => vertices[i]);
  const [x, y, z] = a.map((v, i) => v - p[i]);
  const [u, v, w] = b.map((n, i) => n - p[i]);
  const [l, m, n] = c.map((v, i) => v - p[i]);
  return x * (v * n - w * m) + y * (w * l - u * n) + z * (u * m - v * l);
}

export function prepareSurface(payload: unknown, item: SolidItem): Prepared {
  if (!record(payload) || payload.element_order !== "P1" || !record(payload.input)) return bad;
  const { elements, nodes, input } = payload;
  if (!Array.isArray(nodes) || !Array.isArray(elements) || nodes.length < 4 || !elements.length) return bad;
  if (nodes.length > previewBudget.nodes || elements.length > previewBudget.cells) return { error: "limit" };
  if (!Array.isArray(input.nodes) || input.nodes.length !== nodes.length ||
      !Array.isArray(input.elements) || input.elements.length !== elements.length ||
      !finite(item.deformation_scale) || item.deformation_scale < 0 || item.deformation_scale > resultLimits.scale) return bad;
  const nodal = item.field === "displacement";
  const original: Vec[] = [], positions: Vec[] = [], values: number[] = [];
  const unit = nativeUnit(item);
  const add = (raw: unknown) => {
    if (!finite(raw) || raw < 0) return false;
    const n = convertQuantity(raw, unit, item.unit);
    if (n === undefined) return false;
    values.push(n);
    return true;
  };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i], source = input.nodes[i];
    if (!record(node) || !record(source) || node.index !== i || node.id !== source.id ||
        node.x !== source.x || node.y !== source.y || node.z !== source.z) return bad;
    const { x, y, z, ux, uy, uz } = node;
    if (!finite(x) || !finite(y) || !finite(z) || !finite(ux) || !finite(uy) || !finite(uz)) return bad;
    original.push([x, y, z]);
    const displacement = [ux, uy, uz];
    const magnitude = Math.hypot(ux, uy, uz);
    if (nodal && (!finite(node.displacement_magnitude) || !Number.isFinite(magnitude) ||
        Math.abs(node.displacement_magnitude - magnitude) > magnitude * 1e-9 ||
        !add(node.displacement_magnitude))) return bad;
    const xyz = original[i].map((v, k) => v + item.deformation_scale * displacement[k]) as Vec;
    for (let k = 0; k < 3; k++) {
      if (!finite(xyz[k])) return { error: "viewScale" };
      lo[k] = Math.min(lo[k], xyz[k]);
      hi[k] = Math.max(hi[k], xyz[k]);
    }
    positions.push(xyz);
  }

  // An internal face has two owners; a third is inconsistent, not a new exterior face.
  const boundary = new Map<string, Face | null>();
  const cells = new Set<string>();
  for (let i = 0; i < elements.length; i++) {
    const cell = elements[i], source = input.elements[i];
    if (!record(cell) || !record(source) || cell.index !== i || cell.id !== source.id) return bad;
    const ids: number[] = [];
    for (const key of corners) {
      const id = cell[key];
      if (!finite(id) || !Number.isInteger(id) || id < 0 || id >= nodes.length || source[key] !== id) return bad;
      ids.push(id);
    }
    const before = orientation(original, ids);
    if (!finite(before) || before === 0) return bad;
    const after = orientation(positions, ids);
    if (!finite(after) || Math.sign(before) !== Math.sign(after)) return { error: "viewScale" };
    if (!nodal && !add(cell.von_mises_stress)) return bad;
    ids.sort((a, b) => a - b);
    const key = ids.join(",");
    if (cells.has(key)) return bad;
    cells.add(key);
    for (const corners of localFaces) {
      const nodes = corners.map(k => ids[k]) as Vec;
      const id = nodes.join(",");
      const prior = boundary.get(id);
      if (prior === null) return bad;
      boundary.set(id, prior ? null : { nodes, cell: i });
    }
  }
  const faces = Array.from(boundary.values()).filter((face): face is Face => !!face);
  const ranges = hi.map((max, k) => max - lo[k]);
  const diagonal = Math.hypot(...ranges);
  if (!faces.length || !finite(diagonal) || diagonal <= 0) return bad;
  for (const p of positions) {
    for (let k = 0; k < 3; k++) p[k] = ((p[k] - lo[k]) - ranges[k] * 0.5) / diagonal;
  }
  const min = Math.min(...values), max = Math.max(...values);
  return { surface: { positions, faces, nodal, values, min, max } };
}
