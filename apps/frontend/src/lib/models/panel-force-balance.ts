import type { PlaneNodeInput } from "../api/fem-2d-surface";

type Pair = [number, number];
type Support = { atM: Pair; reactionN: [number | null, number | null] };
export type PanelForceBalance = { originM: Pair; appliedN: Pair; reactionN: Pair; residualN: Pair;
  appliedMomentNm: number; reactionMomentNm: number; residualMomentNm: number; supportCount: number; supports: Support[] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
function checked(n: number): number {
  if (!Number.isFinite(n)) throw new Error("Panel force balance is not representable.");
  return n;
}
function sum() {
  let s = 0, c = 0;
  return { add(v: number) {
    const t = checked(s + v);
    c = checked(c + (Math.abs(s) >= Math.abs(v) ? (s - t) + v : (v - t) + s));
    s = t;
  }, value: () => checked(s + c) };
}

// Absence everywhere means a legacy solver. Once present, reactions must cover exactly the fixed DOFs.
export function panelForceBalance(nodes: readonly PlaneNodeInput[], results: readonly unknown[], input: unknown): PanelForceBalance | null {
  if (!results.some(n => record(n) && ("reaction_x" in n || "reaction_y" in n))) return null;
  if (!nodes.length || nodes.length !== results.length || !record(input) || !Array.isArray(input.nodes) ||
    input.nodes.length !== nodes.length) throw new Error("Panel reaction mesh mismatch.");
  const applied = [sum(), sum()], reaction = [sum(), sum()], residual = [sum(), sum()], moment = sum();
  const appliedMoment = sum(), reactionMoment = sum();
  function addMoment(lever: number, force: number, group: ReturnType<typeof sum>) {
    if (force === 0) return;
    const term = checked(lever * force);
    if (term === 0 && lever !== 0) throw new Error("Panel force moment underflow.");
    group.add(term); moment.add(term);
  }
  const originM: Pair = [nodes[0].x, nodes[0].y], supports: Support[] = [];
  let supportCount = 0;
  for (const [i, n] of nodes.entries()) {
    const r = results[i], echo: unknown = input.nodes[i];
    if (!record(r) || !record(echo) || r.index !== i || r.id !== n.id || r.x !== n.x || r.y !== n.y ||
      !(["id","x","y","fix_x","fix_y","load_x","load_y"] as const).every(k => echo[k] === n[k])) {
      throw new Error("Panel reaction mesh mismatch.");
    }
    const axis = (key: string, fixed: boolean): number | null => {
      const v = r[key];
      if (fixed && typeof v === "number" && Number.isFinite(v)) return v;
      if (!fixed && !(key in r)) return null;
      throw new Error("Incomplete or invalid panel support reaction: " + n.id + " " + key);
    };
    const rx = axis("reaction_x", n.fix_x), ry = axis("reaction_y", n.fix_y);
    if (rx !== null || ry !== null) {
      supportCount++;
      if (supports.length < 8) supports.push({ atM: [n.x, n.y], reactionN: [rx, ry] });
    }
    const loads = [n.load_x, n.load_y], reactions = [rx ?? 0, ry ?? 0];
    for (let k = 0; k < 2; k++) {
      applied[k].add(loads[k]); reaction[k].add(reactions[k]);
      residual[k].add(loads[k]); residual[k].add(reactions[k]);
      const lever = k === 1 ? n.x - originM[0] : originM[1] - n.y;
      addMoment(lever, loads[k], appliedMoment);
      addMoment(lever, reactions[k], reactionMoment);
    }
  }
  return { originM, appliedN: [applied[0].value(), applied[1].value()], reactionN: [reaction[0].value(), reaction[1].value()],
    residualN: [residual[0].value(), residual[1].value()], appliedMomentNm: appliedMoment.value(),
    reactionMomentNm: reactionMoment.value(), residualMomentNm: moment.value(), supportCount, supports };
}
