import type { BatchNode } from "./model-batch-selection.ts";

export type LoadStudy = "truss_2d" | "truss_3d" | "frame_2d";
type Mesh = { nodes: BatchNode[] };
type Boundary = Omit<BatchNode, "x" | "y" | "z">;
export type LoadCase = { name: string; conditions: readonly Boundary[]; missing: number };
type CaseEdit = { op: "create" | "replace" | "delete" | "apply"; name: string };

const key = Symbol("load_cases");
const empty: readonly LoadCase[] = [];
export const loadCases = (mesh: object): readonly LoadCase[] =>
  (mesh as { [key]?: readonly LoadCase[] })[key] ?? empty;

function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw new Error("load_case:" + code);
}

export function isLoadStudy(kind: string): kind is LoadStudy {
  return kind === "truss_2d" || kind === "truss_3d" || kind === "frame_2d";
}

function normalize(name: string) {
  check(typeof name === "string", "invalid_name");
  const text = name.trim().normalize("NFC");
  check(text.length && text.length <= 80 && !/[\x00-\x1f\x7f]/.test(text), "invalid_name");
  return text;
}

function condition(kind: LoadStudy, node: Boundary): Boundary {
  const { id, load_x, load_y, fix_x, fix_y, load_z, fix_z, moment_z, fix_rz } = node;
  check(typeof id === "string" && id && Number.isFinite(load_x) && Number.isFinite(load_y)
    && typeof fix_x === "boolean" && typeof fix_y === "boolean", "invalid_condition");
  const xy = { id, load_x, load_y, fix_x, fix_y };
  if (kind === "truss_3d") {
    check(Number.isFinite(load_z) && typeof fix_z === "boolean", "invalid_condition");
    return { ...xy, load_z, fix_z };
  }
  if (kind === "frame_2d") {
    check(Number.isFinite(moment_z) && typeof fix_rz === "boolean", "invalid_condition");
    return { ...xy, moment_z, fix_rz };
  }
  return xy;
}

function nodeIds(mesh: Mesh) {
  const ids = new Set<string>();
  for (const node of mesh.nodes) {
    check(typeof node.id === "string" && node.id && !ids.has(node.id), "ambiguous_id");
    ids.add(node.id);
  }
  return ids;
}

function capture(kind: LoadStudy, model: Mesh) {
  nodeIds(model);
  const conditions: Boundary[] = [];
  for (const node of model.nodes) {
    const row = condition(kind, node);
    if (row.fix_x || row.fix_y || row.fix_z || row.fix_rz || row.load_x || row.load_y || row.load_z || row.moment_z) {
      conditions.push(row);
    }
  }
  return conditions;
}

// A case replaces the entire boundary state, not just its nonzero rows.
export function applyLoadCase<T extends Mesh>(kind: LoadStudy, model: T, entry: LoadCase): T {
  check(!entry.missing, "incomplete");
  const remaining = new Map(entry.conditions.map(row => [row.id, row]));
  const zero: Omit<Boundary, "id"> = { load_x: 0, load_y: 0, fix_x: false, fix_y: false,
    ...(kind === "truss_3d" ? { load_z: 0, fix_z: false } :
      kind === "frame_2d" ? { moment_z: 0, fix_rz: false } : {}) };
  let nodes = model.nodes;
  for (let i = 0; i < model.nodes.length; i++) {
    const node = model.nodes[i];
    const bc = remaining.get(node.id) ?? zero;
    remaining.delete(node.id);
    if (node.load_x === bc.load_x && node.load_y === bc.load_y && node.fix_x === bc.fix_x &&
        node.fix_y === bc.fix_y && node.fix_z === bc.fix_z && node.load_z === bc.load_z &&
        node.moment_z === bc.moment_z && node.fix_rz === bc.fix_rz) continue;
    if (nodes === model.nodes) nodes = nodes.slice();
    nodes[i] = { ...node, ...bc };
  }
  check(!remaining.size, "incomplete");
  return nodes === model.nodes ? model : { ...model, nodes };
}

export function editLoadCases<T extends Mesh>(kind: LoadStudy, model: T, edit: CaseEdit): T {
  const entries = loadCases(model);
  const name = normalize(edit.name);
  const prior = entries.find(item => item.name.toLowerCase() === name.toLowerCase());
  if (edit.op === "create") check(!prior, "duplicate_name");
  else check(prior, "not_found");
  if (edit.op === "delete") return { ...model, [key]: entries.filter(item => item !== prior) };
  if (edit.op === "apply") return applyLoadCase(kind, model, prior!);
  const next = { name: prior?.name ?? name, conditions: capture(kind, model), missing: 0 };
  return { ...model, [key]: prior ? entries.map(item => item === prior ? next : item) : [...entries, next] };
}

export function savedLoadCases(mesh: object) {
  const entries = loadCases(mesh);
  return entries.length ? { load_cases: { schema_version: 1, entries } } : {};
}

export function restoreLoadCases(kind: LoadStudy, mesh: Mesh, value: unknown) {
  const data = value as { schema_version: unknown; entries: unknown };
  check(data?.schema_version === 1 && Array.isArray(data.entries), "invalid_format");
  const ids = nodeIds(mesh);
  const names = new Set<string>();
  const entries: LoadCase[] = [];
  for (const item of data.entries) {
    const name = normalize(item?.name);
    check(!names.has(name.toLowerCase()), "duplicate_name");
    names.add(name.toLowerCase());
    check(Array.isArray(item.conditions) && Number.isSafeInteger(item.missing) && item.missing >= 0, "invalid_format");
    const seen = new Set<string>();
    const conditions: Boundary[] = [];
    for (const row of item.conditions) {
      check(row && ids.has(row.id) && !seen.has(row.id), "invalid_id");
      const bc = condition(kind, row);
      check(Object.keys(row).length === Object.keys(bc).length, "invalid_condition");
      seen.add(row.id);
      conditions.push(bc);
    }
    entries.push({ name, conditions, missing: item.missing });
  }
  if (entries.length) Object.assign(mesh, { [key]: entries });
}

// Retire references as soon as a loaded or restrained node disappears, before its ID can be reused.
export function reconcileLoadCases<T extends { nodes: readonly { id: string }[] }>(before: T, after: T): T {
  const entries = loadCases(after);
  if (!entries.length || entries !== loadCases(before) || before.nodes === after.nodes) return after;
  if (before.nodes.length === after.nodes.length && before.nodes.every((node, i) => node.id === after.nodes[i].id)) return after;
  const present = new Set(after.nodes.map(node => node.id));
  const next = entries.map(item => {
    const conditions = item.conditions.filter(row => present.has(row.id));
    return conditions.length === item.conditions.length ? item :
      { ...item, conditions, missing: item.missing + item.conditions.length - conditions.length };
  });
  return next.every((item, i) => item === entries[i]) ? after : { ...after, [key]: next };
}
