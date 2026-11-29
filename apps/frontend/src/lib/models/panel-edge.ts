import type { PlaneNodeInput, PlaneQuad2dJobInput, PlaneTriangle2dJobInput } from "../api/fem-2d-surface";

export type PanelModel = PlaneTriangle2dJobInput | PlaneQuad2dJobInput;
export type PanelSide = "left" | "right" | "bottom" | "top";
export type PanelEdgeEdit = { kind: "totalLoad"; x: number; y: number } | { kind: "supports"; x: boolean; y: boolean };
export type PanelEdgeReceipt = {
  edge: PanelSide; nodes: number; lengthM: number; fixedX: number; fixedY: number; totalX: number; totalY: number;
};

export type PanelRule = { edge: PanelSide; edit: PanelEdgeEdit };
// Editor-only intent. The model serializer, not the solver request, carries it across sessions.
const editorRules = new WeakMap<object, PanelRule[]>();
export function panelRules(model: object): PanelRule[] {
  return structuredClone(editorRules.get(model) ?? []);
}
const schema = "kyuubiki.panel-edge-conditions/v1";
export function savedPanelEdges(model: object) {
  return editorRules.has(model) ? { panel_edge_conditions: { schema_version: schema, rules: panelRules(model) } } : {};
}

function record(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function assertEdit(v: unknown): asserts v is PanelEdgeEdit {
  requireEdge(record(v) && Object.keys(v).length === 3 &&
    (v.kind === "totalLoad" ? Number.isFinite(v.x) && Number.isFinite(v.y) :
      v.kind === "supports" && typeof v.x === "boolean" && typeof v.y === "boolean"), "invalid edit");
}
export function restorePanelEdges(model: PanelModel, data: unknown) {
  requireEdge(record(data) && Object.keys(data).length === 2 && data.schema_version === schema &&
    Array.isArray(data.rules) && data.rules.length > 0 && data.rules.length <= 8, "invalid saved boundary declarations");
  let replay = model;
  const seen = new Set<string>(), rules: PanelRule[] = [];
  for (const r of data.rules) {
    requireEdge(record(r) && Object.keys(r).length === 2, "invalid saved boundary rule");
    const edge = panelSide(r.edge);
    assertEdit(r.edit);
    const key = edge + ":" + r.edit.kind;
    requireEdge(!seen.has(key), "duplicate saved boundary declaration: " + key);
    seen.add(key);
    rules.push({ edge, edit: { ...r.edit } });
    replay = preparePanelEdge(replay, edge).edit(r.edit).model;
  }
  // Keep independent nodal edits outside the declared fields. Shared corners follow declaration order.
  requireEdge(model.nodes.every((n, i) => {
    const other = replay.nodes[i];
    return n.fix_x === other.fix_x && n.fix_y === other.fix_y && n.load_x === other.load_x && n.load_y === other.load_y;
  }), "saved boundary declaration disagrees with nodal forces or supports");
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
    const part = total * weight;
    requireEdge(total === 0 || part !== 0, "nodal force underflow");
    return part;
  };
  return {
    before: inspect(model.nodes),
    edit(input: PanelEdgeEdit) {
      assertEdit(input);
      let nodes = model.nodes;
      indices.forEach((id, k) => {
        const n = nodes[id];
        const patch = input.kind === "supports" ? { fix_x: input.x, fix_y: input.y } :
          { load_x: share(input.x, weights[k]), load_y: share(input.y, weights[k]) };
        if (Object.entries(patch).every(([key, v]) => n[key as keyof PlaneNodeInput] === v)) return;
        if (nodes === model.nodes) nodes = nodes.slice();
        nodes[id] = { ...n, ...patch };
      });
      const after = inspect(nodes);
      if (input.kind === "totalLoad") {
        for (const [expected, actual] of [[input.x, after.totalX], [input.y, after.totalY]]) {
          requireEdge(expected === actual || (expected !== 0 && Math.abs((actual - expected) / expected) <= 1e-12),
            "unrepresentable resultant");
        }
      }
      return { model: nodes === model.nodes ? model : { ...model, nodes }, after };
    },
  };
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
    inspect(edge: PanelSide) { return { ...prepare(edge).before, edgeToken: id + ":" + edge,
      declarations: panelRules(model).filter(r => r.edge === edge).map(r => r.edit) }; },
    apply(edge: PanelSide, edgeToken: unknown, edit: PanelEdgeEdit, commit: (model: PanelModel) => void) {
      requireEdge(edgeToken === id + ":" + edge, "stale or mismatched observation");
      const result = prepare(edge).edit(edit);
      const rules = editorRules.get(model) ?? [];
      const old = rules.find(r => r.edge === edge && r.edit.kind === edit.kind);
      const changed = result.model !== model || !old || old.edit.x !== edit.x || old.edit.y !== edit.y;
      if (changed) {
        const next = result.model === model ? { ...model } : result.model;
        editorRules.set(next, [...rules.filter(r => r !== old), { edge, edit: { ...edit } }]);
        consumed = true; commit(next);
      }
      return { ...result.after, changed };
    },
  };
}
