import type { Beam1dJobInput } from "../api/fem-1d.ts";
import { exampleBeamDesignPlan, type BeamDesignPlan } from "./beam-design-plan.ts";
import { loadCases } from "./load-cases.ts";

// Mirrors the public SDK's robust-plan experiment. The provider supplies points,
// never a job, script, material, destination, convergence claim or acceptance rule.
export const pilotJobLimit = 2 * 4 * 4 * 3 * 2;

function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).length !== keys.length || !keys.every(k => Object.hasOwn(value, k))) {
    throw new Error("beam_design:invalid_proposal");
  }
}

export function beamPilotPlan(value: unknown): BeamDesignPlan {
  const names = ["a", "b", "inside", "control"];
  exact(value, names);
  const points = new Set<string>(), widths = new Set<number>(), thicknesses = new Set<number>();
  for (const name of names) {
    const p = value[name];
    exact(p, ["width_um", "thickness_um"]);
    const { width_um: b, thickness_um: h } = p;
    const pad = name === "inside" ? 25 : 0;
    if (typeof b !== "number" || !Number.isInteger(b) || b < 12000 + pad || b > 24000 - pad ||
        typeof h !== "number" || !Number.isInteger(h) || h < 3000 + pad || h > 5000 - pad) {
      throw new Error("beam_design:invalid_proposal");
    }
    points.add(b + ":" + h);
    widths.add(b);
    thicknesses.add(h);
  }
  if (points.size !== names.length) throw new Error("beam_design:invalid_proposal");
  const mm = (values: Set<number>) => Array.from(values).sort((a, b) => a - b).map(n => n / 1000);
  return { ...exampleBeamDesignPlan(), widthsMm: mm(widths), thicknessesMm: mm(thicknesses),
    uncertainty: { widthMm: 0.025, thicknessMm: 0.025, modulusPct: [3, 5], loadPct: 10 } };
}

// This opt-in run is for the unedited three-load teaching sample only.
export function isPilotSample(model: Beam1dJobInput) {
  const cases = loadCases(model);
  return model.nodes.length === 3 && model.elements.length === 2 && cases.length === 3 &&
    model.nodes.every((n, i) => n.id === ["clamp", "mid", "tip"][i] && n.x === i / 10 &&
      n.load_y === (i === 2 ? -1 : 0) && n.fix_y === (i === 0) && n.fix_rz === (i === 0) && n.moment_z === 0) &&
    model.elements.every((e, i) => e.node_i === i && e.node_j === i + 1 && e.distributed_load_y === 0 &&
      e.youngs_modulus === 69e9 && e.moment_of_inertia === 1.0666666666666667e-10 &&
      e.section_modulus === 5.3333333333333334e-8) &&
    cases.every((entry, i) => entry.missing === 0 && !entry.member_loads?.length &&
      entry.conditions.length === 2 && entry.conditions.some(n => n.id === "clamp" &&
        n.fix_y && n.fix_rz && n.load_y === 0 && n.moment_z === 0) &&
      entry.conditions.some(n => n.id === "tip" && !n.fix_y && !n.fix_rz && n.load_y === -(i + 1) && n.moment_z === 0));
}
