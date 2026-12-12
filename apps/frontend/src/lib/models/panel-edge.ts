import type { PlaneNodeInput, PlaneQuad2dJobInput, PlaneTriangle2dJobInput } from "../api/fem-2d-surface";
import { isDistributed, panelSpanForces, panelSpanWeights, validPanelSpans, type PanelDistributedLoad } from "./panel-span-load.ts";
import { adjacentDistributions, assemblePanelJunctions } from "./panel-load-junctions.ts";

export type PanelModel = PlaneTriangle2dJobInput | PlaneQuad2dJobInput;
export type PanelSide = "left" | "right" | "bottom" | "top";
export type PanelEdgeEdit = PanelDistributedLoad | { kind: "supports"; x: boolean; y: boolean } |
  { kind: "pointSupport"; atM: number; x: boolean; y: boolean } | { kind: "pointLoad"; atM: number; x: number; y: number };
type BaseEdit = Exclude<PanelEdgeEdit, { kind: "pointLoad" }>;
export type PanelEdgeReceipt = {
  edge: PanelSide; nodes: number; lengthM: number; fixedX: number; fixedY: number; totalX: number; totalY: number;
};

export type PanelRule = { edge: PanelSide; edit: PanelEdgeEdit };
// Editor-only intent. The model serializer, not the solver request, carries it across sessions.
const editorRules = new WeakMap<object, PanelRule[]>();
const orderedCorners = new WeakSet<PanelRule[]>();
export function legacyPanelCorners(model: object) {
  const rules = editorRules.get(model);
  return !!rules && orderedCorners.has(rules);
}
type PanelConnectivity = { id: string; node_i: number; node_j: number; node_k: number; node_l?: number };
type EditableMesh = { nodes: readonly unknown[]; elements: readonly PanelConnectivity[] };

export function applyPanelModelUpdate<T extends EditableMesh>(current: T, update: T | ((previous: T) => T)): T {
  // A replacement (import, history or a new mesh) owns its declarations, even if its arrays are shared.
  if (typeof update !== "function") return update;
  const next = update(current);
  const rules = editorRules.get(current);
  if (!rules || next === current || next.nodes !== current.nodes || editorRules.has(next)) return next;
  const before = current.elements, after = next.elements;
  if (after === before || (before.length === after.length && before.every((a, i) => {
    const b = after[i];
    return a === b || (a.id === b.id && a.node_i === b.node_i && a.node_j === b.node_j &&
      a.node_k === b.node_k && a.node_l === b.node_l);
  }))) editorRules.set(next, rules);
  return next;
}

export function panelRules(model: object): PanelRule[] {
  return structuredClone(editorRules.get(model) ?? []);
}
const schema = "kyuubiki.panel-edge-conditions/v1", pointsSchema = "kyuubiki.panel-edge-conditions/v2";
const pointLoadSchema = "kyuubiki.panel-edge-conditions/v3";
const spanSchema = "kyuubiki.panel-edge-conditions/v4";
const multiSpanSchema = "kyuubiki.panel-edge-conditions/v5";
const junctionSchema = "kyuubiki.panel-edge-conditions/v6";
const maxRules = 32;
export function savedPanelEdges(model: object) {
  if (!editorRules.has(model)) return {};
  const rules = panelRules(model);
  return { panel_edge_conditions: { schema_version: !legacyPanelCorners(model) && adjacentDistributions(rules) ? junctionSchema :
    rules.some(r => r.edit.kind === "spanLoads") ? multiSpanSchema :
    rules.some(r => r.edit.kind === "spanLoad") ? spanSchema :
    rules.some(r => r.edit.kind === "pointLoad") ? pointLoadSchema :
    rules.some(r => r.edit.kind === "pointSupport") ? pointsSchema : schema, rules } };
}

function record(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function assertEdit(v: unknown): asserts v is PanelEdgeEdit {
  requireEdge(record(v), "invalid edit");
  if (v.kind === "spanLoads") {
    requireEdge(Object.keys(v).length === 2 && validPanelSpans(v.spans), "expected 1-16 finite, distinct loaded intervals");
    return;
  }
  const point = v.kind === "pointSupport" || v.kind === "pointLoad", span = v.kind === "spanLoad";
  requireEdge(Object.keys(v).length === (span ? 5 : point ? 4 : 3) && (!point || Number.isFinite(v.atM)) &&
    (!span || (typeof v.fromM === "number" && Number.isFinite(v.fromM) && typeof v.toM === "number" &&
      Number.isFinite(v.toM) && v.fromM < v.toM)) &&
    (span || v.kind === "totalLoad" || v.kind === "pointLoad" ? Number.isFinite(v.x) && Number.isFinite(v.y) :
      (v.kind === "supports" || v.kind === "pointSupport") && typeof v.x === "boolean" && typeof v.y === "boolean"), "invalid edit");
}
function ruleKey(edge: PanelSide, edit: PanelEdgeEdit) {
  return edge + ":" + (isDistributed(edit) ? "totalLoad" : edit.kind) + ("atM" in edit ? ":" + edit.atM : "");
}
function sameEdit(a: PanelEdgeEdit, b: PanelEdgeEdit) {
  if (a.kind !== b.kind) return false;
  if (a.kind === "spanLoads" && b.kind === "spanLoads") {
    return a.spans.length === b.spans.length && a.spans.every((s,i) => {
      const t = b.spans[i];
      return s.fromM === t.fromM && s.toM === t.toM && s.x === t.x && s.y === t.y;
    });
  }
  return "x" in a && "x" in b && a.x === b.x && a.y === b.y &&
    (a.kind !== "spanLoad" || (b.kind === "spanLoad" && a.fromM === b.fromM && a.toM === b.toM));
}
export function restorePanelEdges(model: PanelModel, data: unknown) {
  requireEdge(record(data) && Object.keys(data).length === 2 && (data.schema_version === schema ||
    data.schema_version === pointsSchema || data.schema_version === pointLoadSchema || data.schema_version === spanSchema ||
    data.schema_version === multiSpanSchema || data.schema_version === junctionSchema) &&
    Array.isArray(data.rules) && data.rules.length > 0 && data.rules.length <= (data.schema_version === schema ? 8 : maxRules),
    "invalid saved boundary declarations");
  const seen = new Set<string>(), rules: PanelRule[] = [];
  for (const r of data.rules) {
    requireEdge(record(r) && Object.keys(r).length === 2, "invalid saved boundary rule");
    const edge = panelSide(r.edge);
    assertEdit(r.edit);
    requireEdge(r.edit.kind !== "pointSupport" || data.schema_version !== schema, "point supports require v2 or later");
    requireEdge(r.edit.kind !== "pointLoad" || ((data.schema_version !== schema && data.schema_version !== pointsSchema) && (r.edit.x || r.edit.y)),
      "a saved point load requires v3 or later and a nonzero force");
    requireEdge(r.edit.kind !== "spanLoad" || data.schema_version === spanSchema || data.schema_version === multiSpanSchema ||
      data.schema_version === junctionSchema, "a loaded interval requires v4 or later");
    requireEdge(r.edit.kind !== "spanLoads" || data.schema_version === multiSpanSchema || data.schema_version === junctionSchema, "multiple loaded intervals require v5 or later");
    const key = ruleKey(edge, r.edit);
    requireEdge(!seen.has(key), "duplicate saved boundary declaration: " + key);
    seen.add(key);
    rules.push({ edge, edit: structuredClone(r.edit) });
  }
  const legacy = data.schema_version !== junctionSchema && adjacentDistributions(rules);
  const replay = replayPanelRules(model, rules, legacy);
  // Old files are verified using their original overwrite semantics, never silently migrated.
  requireEdge(model.nodes.every((n, i) => {
    const other = replay.nodes[i];
    return n.fix_x === other.fix_x && n.fix_y === other.fix_y && n.load_x === other.load_x && n.load_y === other.load_y;
  }), "saved boundary declaration disagrees with nodal forces or supports");
  if (legacy) orderedCorners.add(rules);
  editorRules.set(model, rules);
}

function requireEdge(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error("panel_edge: " + message);
}
function finite(value: number) {
  requireEdge(Number.isFinite(value), "nonfinite value");
  return value;
}
export function panelSide(value: unknown): PanelSide {
  requireEdge(value === "left" || value === "right" || value === "bottom" || value === "top", "invalid side");
  return value;
}

export function preparePanelEdge(model: PanelModel, edge: PanelSide) {
  panelSide(edge);
  const normal = edge === "left" || edge === "right" ? "x" : "y";
  const along = normal === "x" ? "y" : "x";
  const low = edge === "left" || edge === "bottom";
  let lo = Infinity, hi = -Infinity;
  for (const node of model.nodes) {
    const c = finite(node[normal]); finite(node[along]);
    lo = Math.min(lo, c); hi = Math.max(hi, c);
  }
  requireEdge(lo < hi, "empty or degenerate panel");
  const indices: number[] = [];
  model.nodes.forEach((n, i) => { if (n[normal] === (low ? lo : hi)) indices.push(i); });
  indices.sort((a, b) => model.nodes[a][along] - model.nodes[b][along]);
  requireEdge(indices.length >= 2, "no axis-aligned edge on this side");
  const ranks = new Map(indices.map((id, rank) => [id, rank]));
  const segments = new Uint8Array(indices.length - 1);
  // Extreme coordinates alone could select isolated vertices or bridge across a notch.
  for (const el of model.elements) {
    const ring = "node_l" in el ? [el.node_i, el.node_j, el.node_k, el.node_l] : [el.node_i, el.node_j, el.node_k];
    for (let k = 0; k < ring.length; k++) {
      const id = ring[k];
      requireEdge(Number.isInteger(id) && id >= 0 && id < model.nodes.length, "invalid element connectivity");
      const a = ranks.get(id), b = ranks.get(ring[(k + 1) % ring.length]);
      if (a === undefined || b === undefined) continue;
      const s = Math.min(a, b);
      requireEdge(Math.abs(a - b) === 1 && segments[s] === 0, "ambiguous boundary segment");
      segments[s] = 1;
    }
  }
  requireEdge(segments.every(v => v === 1), "disconnected edge");
  const pos = (k: number) => model.nodes[indices[k]][along];
  const lengthM = finite(pos(indices.length - 1) - pos(0));
  const weights = new Float64Array(indices.length);
  for (let i = 1; i < indices.length; i++) {
    const half = (pos(i) - pos(i - 1)) / lengthM / 2;
    requireEdge(Number.isFinite(half) && half > 0, "unrepresentable edge segment");
    weights[i - 1] += half; weights[i] += half;
  }
  function resultant(nodes: PlaneNodeInput[], axis: "load_x" | "load_y") {
    let sum = 0, correction = 0;
    for (const id of indices) {
      const n = finite(nodes[id][axis]), next = finite(sum + n);
      correction += Math.abs(sum) >= Math.abs(n) ? (sum - next) + n : (n - next) + sum;
      sum = next;
    }
    return finite(sum + correction);
  }
  function inspect(nodes: PlaneNodeInput[]): PanelEdgeReceipt {
    let fixedX = 0, fixedY = 0;
    for (const i of indices) {
      const n = nodes[i];
      requireEdge(typeof n.fix_x === "boolean" && typeof n.fix_y === "boolean", "invalid support flags");
      fixedX += Number(n.fix_x); fixedY += Number(n.fix_y);
    }
    return { edge, nodes: indices.length, lengthM, fixedX, fixedY, totalX: resultant(nodes, "load_x"), totalY: resultant(nodes, "load_y") };
  }
  const share = (total: number, weight: number) => {
    if (weight === 0) return 0;
    const part = total * weight;
    requireEdge(total === 0 || part !== 0, "nodal force underflow");
    return part;
  };
  let span: { from: number; to: number; weights: Float64Array } | undefined;
  function distribution(input: Exclude<PanelDistributedLoad, {kind:"spanLoads"}>) {
    if (input.kind === "totalLoad") return weights;
    if (!span || span.from !== input.fromM || span.to !== input.toM) {
      span = { from: input.fromM, to: input.toM, weights: panelSpanWeights(indices.length, pos, input.fromM, input.toM) };
    }
    return span.weights;
  }
  function forces(input: PanelDistributedLoad) {
    if (input.kind === "spanLoads") {
      const f = panelSpanForces(indices.length, pos, input.spans);
      return { at: (i: number) => ({x:f.x[i], y:f.y[i]}), x:f.x[indices.length], y:f.y[indices.length],
        scaleX:f.scaleX, scaleY:f.scaleY };
    }
    const w = distribution(input);
    return { at: (i: number) => ({x:share(input.x,w[i]), y:share(input.y,w[i])}), x:input.x, y:input.y,
      scaleX:Math.abs(input.x), scaleY:Math.abs(input.y) };
  }
  // Only internal rules have a stable identity across point-load lookups; never cache caller-owned mutable drafts.
  let cached: { rule: PanelDistributedLoad; values: ReturnType<typeof forces> } | undefined;
  function pointNode(atM: number) {
    let a = 0, b = indices.length;
    while (a < b) {
      const mid = a + Math.floor((b - a) / 2);
      if (pos(mid) < atM) a = mid + 1; else b = mid;
    }
    requireEdge(a < indices.length && pos(a) === atM, "no edge vertex at the specified coordinate (m)");
    return indices[a];
  }
  const pointReceipt = (n: PlaneNodeInput) => ({ nodeId: n.id, xM: n.x, yM: n.y, fixedX: n.fix_x, fixedY: n.fix_y,
    loadX: n.load_x, loadY: n.load_y });
  return {
    before: inspect(model.nodes),
    indices: indices as readonly number[],
    rangeM: [pos(0), pos(indices.length - 1)] as const,
    endpoints: [indices[0], indices[indices.length - 1]] as const,
    inspect, pointNode,
    shareAt(id: number, total: PanelDistributedLoad) {
      const rank = ranks.get(id);
      if (rank === undefined) return;
      if (cached?.rule !== total) cached = { rule: total, values: forces(total) };
      return cached.values.at(rank);
    },
    inspectPoint: (atM: number, nodes = model.nodes) => pointReceipt(nodes[pointNode(atM)]),
    edit(input: BaseEdit) {
      assertEdit(input);
      let nodes = model.nodes;
      const load = isDistributed(input) ? forces(input) : undefined;
      const point = input.kind === "pointSupport" ? pointNode(input.atM) : undefined;
      const patchNode = (id: number, k: number) => {
        const n = nodes[id];
        const f = load?.at(k);
        const patch = !isDistributed(input) ? { fix_x: input.x, fix_y: input.y } : { load_x: f!.x, load_y: f!.y };
        if (Object.entries(patch).every(([key, v]) => n[key as keyof PlaneNodeInput] === v)) return;
        if (nodes === model.nodes) nodes = nodes.slice();
        nodes[id] = { ...n, ...patch };
      };
      if (point !== undefined) patchNode(point, ranks.get(point)!);
      else indices.forEach(patchNode);
      const after = inspect(nodes);
      if (load) {
        for (const [expected, actual, scale] of [[load.x, after.totalX, load.scaleX], [load.y, after.totalY, load.scaleY]]) {
          requireEdge(expected === actual || (scale > 0 && Math.abs((actual - expected) / scale) <= 1e-12),
            "unrepresentable resultant");
        }
      }
      return { model: nodes === model.nodes ? model : { ...model, nodes },
        after: { ...after, ...(point === undefined ? {} : { point: pointReceipt(nodes[point]) }) } };
    },
  };
}

export function replayPanelRules(mesh: PanelModel, rules: PanelRule[], legacy = false) {
  for (const { edge, edit } of rules) if (edit.kind !== "pointLoad") mesh = preparePanelEdge(mesh, edge).edit(edit).model;
  const cache = new Map<PanelSide, ReturnType<typeof preparePanelEdge>>();
  return assemblePanelJunctions(mesh, rules, edge => {
    if (!cache.has(edge)) cache.set(edge, preparePanelEdge(mesh, edge));
    return cache.get(edge)!;
  }, legacy);
}

// A coordinate-only edit must keep the same ordered boundary vertices AND
// reproduce the stored nodal forces and restraints, even for partial loads.
export function preservePanelEdgesAfterMove(before: PanelModel, after: PanelModel) {
  if (!editorRules.has(before)) return;
  const data = savedPanelEdges(before).panel_edge_conditions;
  if (!data) return;
  for (const edge of new Set(data.rules.map(rule => rule.edge))) {
    const old = preparePanelEdge(before, edge).indices;
    const current = preparePanelEdge(after, edge).indices;
    requireEdge(old.length === current.length && old.every((id, i) => id === current[i]), "boundary vertices changed");
  }
  restorePanelEdges(after, data);
}

export function createPanelEdgeBinding(model: PanelModel) {
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
  const cache = new Map<PanelSide, ReturnType<typeof preparePanelEdge>>();
  let consumed = false, live = true;
  function prepare(edge: PanelSide) {
    requireEdge(live && !consumed, "stale observation");
    let op = cache.get(edge);
    if (!op) { op = preparePanelEdge(model, edge); cache.set(edge, op); }
    return op;
  }
  return {
    id,
    attach() { live = true; return () => { live = false; }; },
    inspect(edge: PanelSide, atM?: number) { const op = prepare(edge); return { ...op.before, rangeM: [...op.rangeM],
      ...(legacyPanelCorners(model) ? { legacyCorners: true } : {}),
      ...(atM === undefined ? {} : { point: op.inspectPoint(atM) }), edgeToken: id + ":" + edge,
      declarations: panelRules(model).filter(r => r.edge === edge).map(r => r.edit) }; },
    apply(edge: PanelSide, edgeToken: unknown, edit: PanelEdgeEdit, commit: (model: PanelModel) => void) {
      requireEdge(edgeToken === id + ":" + edge, "stale or mismatched observation");
      const op = prepare(edge);
      assertEdit(edit);
      const legacy = legacyPanelCorners(model), upgrade = legacy && isDistributed(edit);
      requireEdge(!legacy || edit.kind !== "pointLoad", "legacy shared corners: reapply a distributed load before changing point forces");
      const rules = editorRules.get(model) ?? [];
      const key = ruleKey(edge, edit);
      const old = rules.find(r => ruleKey(r.edge, r.edit) === key);
      const clearing = edit.kind === "pointLoad" && edit.x === 0 && edit.y === 0;
      requireEdge(old || clearing || rules.length < maxRules, "too many boundary declarations (maximum 32)");
      const rule = { edge, edit: structuredClone(edit) }, nextRules = [...rules.filter(r => r !== old), rule];
      const base = edit.kind === "pointLoad" ? undefined : op.edit(edit);
      let updated = base?.model ?? model;
      if (edit.kind === "pointLoad" || isDistributed(edit)) {
        // A zero contribution restores the distributed share, then drops the point declaration.
        updated = assemblePanelJunctions(updated, nextRules, prepare, false, edit.kind === "pointLoad" && !old ? rule : undefined);
      }
      const after = base && updated === base.model ? base.after : {
        ...op.inspect(updated.nodes), ...("atM" in edit ? { point: op.inspectPoint(edit.atM, updated.nodes) } : {}) };
      const intentChanged = clearing ? !!old : !old || !sameEdit(old.edit, edit);
      const changed = upgrade || intentChanged || (updated !== model && (!isDistributed(edit) || updated.nodes.some((n,i) =>
        n.load_x !== model.nodes[i].load_x || n.load_y !== model.nodes[i].load_y)));
      if (changed) {
        const next = updated === model ? { ...model } : updated;
        if (clearing) nextRules.pop();
        if (legacy && !upgrade) orderedCorners.add(nextRules);
        if (nextRules.length) editorRules.set(next, nextRules);
        consumed = true; commit(next);
      }
      return { ...after, changed };
    },
  };
}
