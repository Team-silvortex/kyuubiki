import type { PlaneNodeInput, PlaneTriangleElementInput } from "../api/fem-2d-surface";
import { legacyPanelCorners, panelRules, preparePanelEdge, replayPanelRules, type PanelModel } from "./panel-edge.ts";
import { checkPanelSupports } from "./panel-support-check.ts";
import { isDistributed } from "./panel-span-load.ts";
import type { PanelKind } from "./panel-boundary-types";

type Face = PlaneTriangleElementInput & { node_l?: number };
// Fine nodes are synthesized, not copied. Refuse fields without a transfer rule.
const nodeFields = new Set<string>(["id", "x", "y", "fix_x", "fix_y", "load_x", "load_y"] satisfies (keyof PlaneNodeInput)[]);
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error("Editor mesh: " + reason);
}
function axis(values: number[]) {
  check(values.every(Number.isFinite), "invalid coordinates.");
  return [...new Set(values)].sort((a, b) => a - b);
}
function refineAxis(values: number[], factor: number) {
  const out: number[] = [];
  for (let i = 0; i < values.length - 1; i++) {
    const start = values[i], length = values[i + 1] - start;
    check(Number.isFinite(length), "unrepresentable cell length.");
    for (let j = 0; j < factor; j++) {
      const p = j === 0 ? start : start + length * (j / factor);
      check((!out.length || p > out[out.length - 1]) && p < values[i + 1], "refinement collapses coordinates.");
      out.push(p);
    }
  }
  return [...out, values[values.length - 1]];
}

export function editorPanelFamily(model: PanelModel, kind: PanelKind, maxNodes: number) {
  check(model.nodes.length <= maxNodes && model.elements.length <= 2 * maxNodes, "mesh exceeds interactive budget.");
  const rules = panelRules(model);
  check(rules.length, "declare the loaded and supported edges first; nodal values alone do not specify edge intent.");
  for (const n of model.nodes) for (const key of Object.keys(n)) {
    check(nodeFields.has(key), "no refinement rule for node field: " + key);
  }
  check(rules.some(({ edit }) => edit.kind === "spanLoads" ? edit.spans.some(s => s.x || s.y) :
    (edit.kind === "pointLoad" || isDistributed(edit)) && (edit.x || edit.y)),
    "a nonzero declared edge load is required.");
  check(!legacyPanelCorners(model), "legacy shared corners: reapply a distributed load to use additive corners before refinement.");
  const clearNode = (n: PlaneNodeInput) => ({ ...n, load_x: 0, load_y: 0, fix_x: false, fix_y: false });
  const xs = axis(model.nodes.map(n => n.x)), ys = axis(model.nodes.map(n => n.y));
  const nx = xs.length - 1, ny = ys.length - 1, quad = kind === "plane_quad_2d";
  check(nx > 0 && ny > 0 && xs.length * ys.length === model.nodes.length &&
    model.elements.length === nx * ny * (quad ? 1 : 2), "expected a complete axis-aligned rectangular grid.");
  const xi = new Map(xs.map((v, i) => [v, i])), yi = new Map(ys.map((v, i) => [v, i]));
  const coords = model.nodes.map(n => [xi.get(n.x)!, yi.get(n.y)!]);
  check(new Set(coords.map(([x, y]) => y * xs.length + x)).size === coords.length, "duplicate grid vertex.");
  const cells = Array.from({ length: nx * ny }, () => new Map<number, Face>());
  for (const e of model.elements as Face[]) {
    const ring = e.node_l === undefined ? [e.node_i, e.node_j, e.node_k] : [e.node_i, e.node_j, e.node_k, e.node_l];
    check((ring.length === 4) === quad && ring.every(i => Number.isInteger(i) && coords[i]), "invalid element connectivity.");
    const points = ring.map(i => coords[i]);
    const x = Math.min(...points.map(p => p[0])), y = Math.min(...points.map(p => p[1]));
    const corners = points.map(([a, b]) => {
      const dx = a - x, dy = b - y;
      check(dx <= 1 && dy <= 1, "an element crosses grid lines.");
      return dy === 0 ? dx : 3 - dx;
    });
    const mask = corners.reduce((m, c) => m | (1 << c), 0);
    check(new Set(corners).size === ring.length && corners.filter((c, i) => c > corners[(i + 1) % ring.length]).length === 1,
      "degenerate, reversed or crossed element.");
    const cell = cells[y * nx + x];
    check(cell && !cell.has(mask), "duplicate or missing cell.");
    cell.set(mask, e);
  }
  check(cells.every(c => quad ? c.has(15) : c.size === 2 && ((c.has(7) && c.has(13)) || (c.has(11) && c.has(14)))),
    "incomplete or overlapping rectangular cells.");
  const base = { nodes: model.nodes, elements: model.elements, materials: model.materials };
  const coarse = replayPanelRules({ ...base, nodes: base.nodes.map(clearNode) }, rules);
  check(base.nodes.every((n, i) => {
    const c = coarse.nodes[i];
    return n.load_x === c.load_x && n.load_y === c.load_y && n.fix_x === c.fix_x && n.fix_y === c.fix_y;
  }), "declared edges do not reproduce all editor nodal forces and supports; no jobs submitted.");
  checkPanelSupports(base.nodes);

  const sides = [...new Set(rules.map(r => r.edge))];
  return { nx, ny, boundaries: (mesh: PanelModel) => sides.map(s => preparePanelEdge(mesh, s).before), mesh(factor: number): PanelModel {
    check(Number.isSafeInteger(factor) && factor > 0 && (nx * factor + 1) * (ny * factor + 1) <= maxNodes,
      "invalid or oversized refinement.");
    if (factor === 1) return base;
    const xFine = refineAxis(xs, factor), yFine = refineAxis(ys, factor);
    const stride = xFine.length;
    const nodes = yFine.flatMap((y, j) => xFine.map((x, i) => ({
      id: "n" + (j * stride + i), x, y, fix_x: false, fix_y: false, load_x: 0, load_y: 0,
    })));
    const elements: Face[] = [];
    for (let j = 0; j < yFine.length - 1; j++) for (let i = 0; i < stride - 1; i++) {
      const cell = cells[Math.floor(j / factor) * nx + Math.floor(i / factor)];
      const a = j * stride + i, b = a + 1, c = b + stride, d = a + stride;
      if (quad) {
        elements.push({ ...cell.get(15)!, id: "e" + elements.length, node_i: a, node_j: b, node_k: c, node_l: d });
      } else {
        // Keep the parent diagonal and its material interface, even for unlike neighboring triangles.
        const u = i % factor, v = j % factor;
        const add = (mask: number, node_i: number, node_j: number, node_k: number) =>
          elements.push({ ...cell.get(mask)!, id: "e" + elements.length, node_i, node_j, node_k });
        if (cell.has(7)) {
          add(u >= v ? 7 : 13, a, b, c); add(u > v ? 7 : 13, a, c, d);
        } else {
          add(u + v <= factor - 1 ? 11 : 14, a, b, d); add(u + v < factor - 1 ? 11 : 14, b, c, d);
        }
      }
    }
    return replayPanelRules({ nodes, elements, materials: base.materials }, rules);
  } };
}
