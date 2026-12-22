import type { PanelModel, PanelRule, PanelSide } from "./panel-boundary-types";
import { isDistributed, type PanelDistributedLoad } from "./panel-span-load.ts";

// Assembly only needs edge contributions, never the editor's mutation API.
type JunctionEdge = {
  readonly endpoints: readonly [number, number];
  pointNode(atM: number): number;
  shareAt(id: number, load: PanelDistributedLoad): { x: number; y: number } | undefined;
};

export function adjacentDistributions(rules: PanelRule[]) {
  let vertical = false, horizontal = false;
  for (const { edge, edit } of rules) if (isDistributed(edit)) {
    if (edge === "left" || edge === "right") vertical = true; else horizontal = true;
  }
  return vertical && horizontal;
}

function combine(a: number, b: number) {
  const v = a + b;
  if (!Number.isFinite(v)) throw new Error("panel_edge: nonfinite value at shared or point-loaded vertex");
  if (a && b && (v === a || v === b)) throw new Error("panel_edge: nodal force contribution lost to rounding");
  return v;
}

// Single-edge interiors are already assigned. Only junctions and concentrated loads
// need rebuilding, from declarations rather than the previous combined nodal value.
export function assemblePanelJunctions(model: PanelModel, rules: PanelRule[], getEdge: (s: PanelSide) => JunctionEdge,
  legacy: boolean, newPoint?: PanelRule) {
  if (!rules.some(r => r.edit.kind === "pointLoad") && (legacy || !adjacentDistributions(rules))) return model;
  const loads: { op: JunctionEdge; edit: PanelDistributedLoad }[] = [];
  const ends = new Set<number>(), targets = new Set<number>();
  const points = new Map<number, { x: number; y: number; checkPrevious: boolean }>();
  for (const rule of rules) {
    const { edge, edit } = rule;
    if (isDistributed(edit)) {
      const op = getEdge(edge);
      loads.push({op,edit});
      if (!legacy) for (const id of op.endpoints) {
        if (ends.has(id)) targets.add(id);
        ends.add(id);
      }
    } else if (edit.kind === "pointLoad") {
      const id = getEdge(edge).pointNode(edit.atM);
      if (points.has(id)) throw new Error("panel_edge: a shared corner may have only one point load");
      points.set(id, {x:edit.x, y:edit.y, checkPrevious:rule === newPoint});
      targets.add(id);
    }
  }
  let nodes = model.nodes;
  for (const id of targets) {
    let x = 0, y = 0;
    for (const {op,edit} of loads) {
      const f = op.shareAt(id,edit);
      if (!f) continue;
      x = legacy ? f.x : combine(x,f.x);
      y = legacy ? f.y : combine(y,f.y);
    }
    const p = points.get(id), n = nodes[id];
    if (p?.checkPrevious && (n.load_x !== x || n.load_y !== y)) {
      throw new Error("panel_edge: vertex already has an undeclared nodal force; clear it before declaring a point load");
    }
    if (p) { x = combine(x,p.x); y = combine(y,p.y); }
    if (n.load_x === x && n.load_y === y) continue;
    if (nodes === model.nodes) nodes = nodes.slice();
    nodes[id] = {...n,load_x:x,load_y:y};
  }
  return nodes === model.nodes ? model : {...model,nodes};
}
