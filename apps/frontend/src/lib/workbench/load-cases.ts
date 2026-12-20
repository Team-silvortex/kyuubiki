import type { Beam1dJobInput } from "../api/fem-1d.ts";
import type { BatchModel, BatchNode } from "./model-batch-selection.ts";

export type LoadStudy = "truss_2d" | "truss_3d" | "frame_2d" | "beam_1d";
export type LoadCaseModel = BatchModel | Beam1dJobInput;
type Boundary = Pick<BatchNode, "id" | "load_y" | "fix_y"> &
  Partial<Pick<BatchNode, "load_x" | "fix_x" | "load_z" | "fix_z" | "moment_z" | "fix_rz">>;
type MemberLoad = { id: string; distributed_load_y: number };
type Mesh = { nodes: Boundary[]; elements: { id: string; distributed_load_y?: number }[] };
export type LoadCase = {
  name: string; conditions: readonly Boundary[]; missing: number;
  member_loads?: readonly MemberLoad[];
};
type CaseEdit = { op: "create" | "replace" | "delete" | "apply"; name: string }
  | { op: "sweep"; name: string; factors: unknown };

const key = Symbol("load_cases");
const empty: readonly LoadCase[] = [];
export const loadCases = (mesh: object): readonly LoadCase[] =>
  (mesh as { [key]?: readonly LoadCase[] })[key] ?? empty;

function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw new Error("load_case:" + code);
}

export function isLoadStudy(kind: string): kind is LoadStudy {
  return kind === "truss_2d" || kind === "truss_3d" || kind === "frame_2d" || kind === "beam_1d";
}

function normalize(name: string) {
  check(typeof name === "string", "invalid_name");
  const text = name.trim().normalize("NFC");
  check(text.length && text.length <= 80 && !/[\x00-\x1f\x7f]/.test(text), "invalid_name");
  return text;
}

function condition(kind: LoadStudy, node: Boundary): Boundary {
  const { id, load_x, load_y, fix_x, fix_y, load_z, fix_z, moment_z, fix_rz } = node;
  check(typeof id === "string" && id && Number.isFinite(load_y) && typeof fix_y === "boolean", "invalid_condition");
  if (kind === "beam_1d") {
    check(Number.isFinite(moment_z) && typeof fix_rz === "boolean", "invalid_condition");
    return { id, load_y, fix_y, moment_z, fix_rz };
  }
  check(Number.isFinite(load_x) && typeof fix_x === "boolean", "invalid_condition");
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

function uniqueIds(items: readonly { id: string }[]) {
  const ids = new Set<string>();
  for (const node of items) {
    check(typeof node.id === "string" && node.id && !ids.has(node.id), "ambiguous_id");
    ids.add(node.id);
  }
  return ids;
}

function capture(kind: LoadStudy, model: Mesh) {
  uniqueIds(model.nodes);
  const conditions: Boundary[] = [];
  for (const node of model.nodes) {
    const row = condition(kind, node);
    if (row.fix_x || row.fix_y || row.fix_z || row.fix_rz || row.load_x || row.load_y || row.load_z || row.moment_z) {
      conditions.push(row);
    }
  }
  if (kind !== "beam_1d") return { conditions };
  uniqueIds(model.elements);
  const member_loads: MemberLoad[] = [];
  for (const { id, distributed_load_y } of model.elements) {
    check(Number.isFinite(distributed_load_y), "invalid_condition");
    if (distributed_load_y) member_loads.push({ id, distributed_load_y });
  }
  return { conditions, member_loads };
}

// A case replaces the entire boundary state, not just its nonzero rows.
export function applyLoadCase<T extends Mesh>(kind: LoadStudy, model: T, entry: LoadCase): T {
  check(!entry.missing, "incomplete");
  const remaining = new Map(entry.conditions.map(row => [row.id, row]));
  const zero: Omit<Boundary, "id"> = kind === "beam_1d"
    ? { load_y: 0, fix_y: false, moment_z: 0, fix_rz: false }
    : { load_x: 0, load_y: 0, fix_x: false, fix_y: false,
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
  let elements = model.elements;
  if (kind === "beam_1d") {
    check(entry.member_loads, "invalid_condition");
    const loads = new Map(entry.member_loads.map(row => [row.id, row.distributed_load_y]));
    for (let i = 0; i < model.elements.length; i++) {
      const member = model.elements[i];
      const load = loads.get(member.id) ?? 0;
      loads.delete(member.id);
      if (member.distributed_load_y === load) continue;
      if (elements === model.elements) elements = elements.slice();
      elements[i] = { ...member, distributed_load_y: load };
    }
    check(!loads.size, "incomplete");
  }
  return nodes === model.nodes && elements === model.elements ? model : { ...model, nodes, elements };
}

export const maxSweepSize = 24;

// Use the same plan for the preview and the actual edit. Never replace an existing case implicitly.
export function planLoadSweep(model: object, prefix: string, factors: unknown) {
  const base = normalize(prefix);
  check(Array.isArray(factors) && factors.length >= 2 && factors.length <= maxSweepSize, "invalid_factors");
  const names = new Set(loadCases(model).map(item => item.name.toLowerCase()));
  const seen = new Set<number>();
  return Array.from(factors, (factor: unknown) => {
    check(typeof factor === "number" && Number.isFinite(factor) && !seen.has(factor), "invalid_factors");
    seen.add(factor);
    const name = normalize(base + " ×" + factor);
    check(!names.has(name.toLowerCase()), "duplicate_name");
    return { name, factor };
  });
}

function scaleLoad(value: number, factor: number) {
  const scaled = value * factor;
  check(Number.isFinite(scaled) && (scaled !== 0 || !factor || !value), "scale_out_of_range");
  return scaled || 0;
}

function buildSweep(kind: LoadStudy, model: Mesh, edit: Extract<CaseEdit, { op: "sweep" }>): LoadCase[] {
  const plan = planLoadSweep(model, edit.name, edit.factors);
  const { conditions, member_loads } = capture(kind, model);
  const axes = ["load_x", "load_y", "load_z", "moment_z"] as const;
  check(member_loads?.length || conditions.some(row => axes.some(key => row[key])), "no_load");
  // Bound the expanded archive before cloning potentially large support sets.
  check((conditions.length + (member_loads?.length ?? 0)) * plan.length <= 1_000_000, "sweep_too_large");
  return plan.map(({ name, factor }) => {
    const nodes = conditions.map(row => {
      const next = { ...row };
      for (const axis of axes) {
        const value = row[axis];
        if (value !== undefined) next[axis] = scaleLoad(value, factor);
      }
      return next;
    }).filter(row => row.fix_x || row.fix_y || row.fix_z || row.fix_rz || axes.some(key => row[key]));
    const loads = member_loads?.map(row => ({
      id: row.id, distributed_load_y: scaleLoad(row.distributed_load_y, factor),
    })).filter(row => row.distributed_load_y !== 0);
    return { name, conditions: nodes, missing: 0, ...(loads && { member_loads: loads }) };
  });
}

export function editLoadCases<T extends Mesh>(kind: LoadStudy, model: T, edit: CaseEdit): T {
  const entries = loadCases(model);
  if (edit.op === "sweep") return { ...model, [key]: [...entries, ...buildSweep(kind, model, edit)] };
  const name = normalize(edit.name);
  const prior = entries.find(item => item.name.toLowerCase() === name.toLowerCase());
  if (edit.op === "create") check(!prior, "duplicate_name");
  else check(prior, "not_found");
  if (edit.op === "delete") return { ...model, [key]: entries.filter(item => item !== prior) };
  if (edit.op === "apply") return applyLoadCase(kind, model, prior!);
  const next = { name: prior?.name ?? name, ...capture(kind, model), missing: 0 };
  return { ...model, [key]: prior ? entries.map(item => item === prior ? next : item) : [...entries, next] };
}

export function savedLoadCases(mesh: object) {
  const entries = loadCases(mesh);
  return entries.length ? { load_cases: { schema_version: 1, entries } } : {};
}

export function restoreLoadCases(kind: LoadStudy, mesh: Mesh, value: unknown) {
  const data = value as { schema_version: unknown; entries: unknown };
  check(data?.schema_version === 1 && Array.isArray(data.entries), "invalid_format");
  const ids = uniqueIds(mesh.nodes);
  const members = kind === "beam_1d" ? uniqueIds(mesh.elements) : null;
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
    const entry: LoadCase = { name, conditions, missing: item.missing };
    if (members) {
      check(Array.isArray(item.member_loads), "invalid_format");
      seen.clear();
      const loads: MemberLoad[] = [];
      for (const row of item.member_loads) {
        check(row && members.has(row.id) && !seen.has(row.id), "invalid_id");
        check(Object.keys(row).length === 2 && Number.isFinite(row.distributed_load_y), "invalid_condition");
        seen.add(row.id);
        loads.push({ id: row.id, distributed_load_y: row.distributed_load_y });
      }
      entry.member_loads = loads;
    } else check(item.member_loads === undefined, "invalid_format");
    entries.push(entry);
  }
  if (entries.length) Object.assign(mesh, { [key]: entries });
}

// Retire references before a deleted node or loaded member ID can be reused.
type Topology = { nodes: readonly { id: string }[]; elements: readonly { id: string }[] };
function sameIds(a: Topology["nodes"], b: Topology["nodes"]) {
  return a === b || (a.length === b.length && a.every((row, i) => row.id === b[i].id));
}

export function reconcileLoadCases<T extends Topology>(before: T, after: T): T {
  const entries = loadCases(after);
  if (!entries.length || entries !== loadCases(before)) return after;
  const nodes = sameIds(before.nodes, after.nodes) ? null : new Set(after.nodes.map(node => node.id));
  const members = !entries.some(entry => entry.member_loads?.length) || sameIds(before.elements, after.elements)
    ? null : new Set(after.elements.map(member => member.id));
  if (!nodes && !members) return after;
  const next = entries.map(item => {
    const conditions = nodes ? item.conditions.filter(row => nodes.has(row.id)) : item.conditions;
    const loads = members ? item.member_loads?.filter(row => members.has(row.id)) : item.member_loads;
    const lost = item.conditions.length - conditions.length + (item.member_loads?.length ?? 0) - (loads?.length ?? 0);
    return lost ? { ...item, conditions, ...(loads && { member_loads: loads }), missing: item.missing + lost } : item;
  });
  return next.every((item, i) => item === entries[i]) ? after : { ...after, [key]: next };
}
