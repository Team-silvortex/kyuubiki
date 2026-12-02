export type PanelSpan = { fromM: number; toM: number; x: number; y: number };
export const MAX_PANEL_SPANS = 16;
export type PanelDistributedLoad = { kind: "totalLoad"; x: number; y: number } |
  ({ kind: "spanLoad" } & PanelSpan) | { kind: "spanLoads"; spans: PanelSpan[] };

export function isDistributed(edit: { kind: string }): edit is PanelDistributedLoad {
  return edit.kind === "totalLoad" || edit.kind === "spanLoad" || edit.kind === "spanLoads";
}

export function validPanelSpans(value: unknown): value is PanelSpan[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PANEL_SPANS) return false;
  const seen = new Set<string>();
  for (const s of value) {
    if (!s || typeof s !== "object" || Object.keys(s).length !== 4 ||
      ![s.fromM,s.toM,s.x,s.y].every(Number.isFinite) || s.fromM >= s.toM) return false;
    const key = s.fromM + ":" + s.toM;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

// Integrate each linear edge shape function only over the loaded part of its segment.
// This preserves the line load's resultant and first moment without snapping its endpoints.
export function panelSpanWeights(count: number, pos: (i: number) => number, from: number, to: number) {
  if (!(from >= pos(0) && to <= pos(count - 1) && from < to && Number.isFinite(to - from))) {
    throw new Error("panel_edge: expected an increasing loaded interval inside the edge (m)");
  }
  const weights = new Float64Array(count);
  for (let i = 1; i < count; i++) {
    const a = pos(i-1), b = pos(i), l = Math.max(a, from), r = Math.min(b, to);
    if (l >= r) continue;
    const fraction = (r-l) / (to-from), length = b-a;
    const left = fraction * (((b-l)/length + (b-r)/length) / 2);
    const right = fraction * (((l-a)/length + (r-a)/length) / 2);
    if (!(left > 0 && right > 0)) throw new Error("panel_edge: loaded interval weights are unrepresentable");
    weights[i-1] += left;
    weights[i] += right;
  }
  return weights;
}

// Last slot is the expected resultant. Compensation also matters for a pure couple (zero net force).
function accumulator(count: number) {
  const sum = new Float64Array(count + 1), correction = new Float64Array(count + 1);
  return { add(i: number, v: number) {
    const a = sum[i], next = a + v;
    correction[i] += Math.abs(a) >= Math.abs(v) ? (a-next)+v : (v-next)+a;
    sum[i] = next;
  }, finish() {
    for (let i = 0; i < sum.length; i++) {
      sum[i] += correction[i];
      if (!Number.isFinite(sum[i])) throw new Error("panel_edge: unrepresentable combined interval force");
    }
    return sum;
  } };
}

export function panelSpanForces(count: number, pos: (i: number) => number, spans: PanelSpan[]) {
  const x = accumulator(count), y = accumulator(count);
  let scaleX = 0, scaleY = 0;
  for (const s of spans) {
    const w = panelSpanWeights(count, pos, s.fromM, s.toM);
    for (let i = 0; i < count; i++) {
      if (!w[i]) continue;
      const fx = w[i]*s.x, fy = w[i]*s.y;
      if ((s.x && fx === 0) || (s.y && fy === 0)) throw new Error("panel_edge: nodal force underflow");
      x.add(i,fx); y.add(i,fy);
    }
    x.add(count,s.x); y.add(count,s.y);
    scaleX = Math.max(scaleX, Math.abs(s.x)); scaleY = Math.max(scaleY, Math.abs(s.y));
  }
  return { x: x.finish(), y: y.finish(), scaleX, scaleY };
}
