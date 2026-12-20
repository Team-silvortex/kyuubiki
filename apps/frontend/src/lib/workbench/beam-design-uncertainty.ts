import type { Beam1dJobInput } from "../api/fem-1d.ts";
import { applyLoadCase, type LoadCase } from "./load-cases.ts";

// Independent symmetric bounds. Absolute dimensions use mm, not percentages.
// modulusPct follows materials in order; a missing band must never become zero.
export type BeamUncertainty = {
  widthMm: number; thicknessMm: number; modulusPct: number[]; loadPct: number;
};

function validate(ok: unknown, problem = "invalid_uncertainty"): asserts ok {
  if (!ok) throw new Error("beam_design:" + problem);
}

export function dimensionUm(value: number) {
  const um = Math.round(value * 1000);
  return Number.isSafeInteger(um) && um / 1000 === value ? um : NaN;
}

function percent(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 100;
}

export function readUncertainty(raw: unknown, materialCount: number): BeamUncertainty | undefined {
  if (raw === undefined) return undefined;
  const p = raw as BeamUncertainty;
  validate(p && typeof p === "object" && !Array.isArray(p) &&
    Object.keys(p).every(k => ["widthMm", "thicknessMm", "loadPct", "modulusPct"].includes(k)));
  validate(typeof p.widthMm === "number" && dimensionUm(p.widthMm) >= 0 &&
    typeof p.thicknessMm === "number" && dimensionUm(p.thicknessMm) >= 0);
  validate(percent(p.loadPct) && Array.isArray(p.modulusPct) && p.modulusPct.length === materialCount);
  const modulusPct = Array.from(p.modulusPct);
  validate(modulusPct.every(percent));
  if (!p.widthMm && !p.thicknessMm && !p.loadPct && !modulusPct.some(Boolean)) return undefined;
  return { widthMm: p.widthMm, thicknessMm: p.thicknessMm, loadPct: p.loadPct, modulusPct };
}

export function percentBounds(value: number, pct: number) {
  const delta = value * (pct / 100);
  const low = value - delta, high = value + delta;
  validate(low > 0 && Number.isFinite(high) && (!pct || (low < value && value < high)), "invalid_range");
  return { low, high };
}

export type BeamScenario = {
  kind: "nominal" | "adverse";
  entry: LoadCase;
  tipForceN?: number;
};

// For a prismatic, end-loaded cantilever, |u| grows as |F|/(E b h^3)
// and |sigma| as |F|/(b h^2). Do not extrapolate this to other loads.
export function beamScenarios(model: Beam1dJobInput, cases: readonly LoadCase[], bounds?: BeamUncertainty) {
  const nominal: BeamScenario[] = cases.map(entry => ({ kind: "nominal", entry }));
  if (!bounds) return nominal;
  const first = model.nodes.reduce((a, b) => b.x < a.x ? b : a);
  const last = model.nodes.reduce((a, b) => b.x > a.x ? b : a);
  const adverse = nominal.map((scenario): BeamScenario => {
    const { entry } = scenario;
    const beam = applyLoadCase("beam_1d", model, entry);
    const fixed = beam.nodes.filter(n => n.fix_y || n.fix_rz);
    const loads = beam.nodes.filter(n => n.load_y !== 0);
    validate(fixed.length === 1 && fixed[0].fix_y && fixed[0].fix_rz && loads.length === 1 &&
      ((fixed[0].id === first.id && loads[0].id === last.id) ||
       (fixed[0].id === last.id && loads[0].id === first.id)) &&
      beam.nodes.every(n => n.moment_z === 0) && beam.elements.every(e => e.distributed_load_y === 0),
    "tip_load_required");
    const force = loads[0].load_y;
    scenario.tipForceN = force;
    const tipForceN = Math.sign(force) * percentBounds(Math.abs(force), bounds.loadPct).high;
    const conditions = entry.conditions.map(row => row.id === loads[0].id ? { ...row, load_y: tipForceN } : row);
    return { kind: "adverse", tipForceN, entry: { ...entry, conditions } };
  });
  return [...nominal, ...adverse];
}

export function designRowName(id: string, scenario: BeamScenario, robust: boolean) {
  const prefix = robust ? (scenario.kind === "adverse" ? "W · " : "N · ") : "";
  return id + " · " + prefix + scenario.entry.name;
}
