import type { Beam1dJobInput, Beam1dResult } from "../api/fem-1d";

export type BeamEnd = "left" | "right";
export type RectangularBeam = {
  spanMm: number; widthMm: number; depthMm: number; modulusGPa: number;
  clamp?: BeamEnd; forceN?: number;
};

export function beamEnd(text: string): BeamEnd {
  if (text !== "left" && text !== "right") throw Error("beam:invalid_end");
  return text;
}

export function beamScalar(text: string, signed = false) {
  if (!/^-?(?:0|[1-9]\d{0,6})(?:\.\d{1,9})?$/.test(text)) throw Error("beam:invalid_number");
  const value = Number(text);
  if (value === 0 || (!signed && value < 0)) throw Error("beam:invalid_magnitude");
  return value;
}

// No preset material, boundary condition, load case or previous editor mesh is inherited.
export function rectangularBeamInput(d: RectangularBeam): Beam1dJobInput {
  const E = d.modulusGPa * 1e9;
  const nodes = (["left", "mid", "right"] as const).map((id, i) => ({
    id, x: i * d.spanMm / 2000, fix_y: d.clamp === id, fix_rz: d.clamp === id,
    load_y: d.clamp && i !== 1 && d.clamp !== id ? d.forceN ?? 0 : 0, moment_z: 0,
  }));
  const elements = [0, 1].map(i => ({
    id: "span-" + i, node_i: i, node_j: i + 1, youngs_modulus: E,
    moment_of_inertia: d.widthMm * d.depthMm ** 3 / 12e12,
    section_modulus: d.widthMm * d.depthMm ** 2 / 6e9, distributed_load_y: 0,
  }));
  return { nodes, elements, materials: [{ id: "beam", name: d.modulusGPa + " GPa", youngs_modulus: E }] };
}

function near(a: number, b: number) {
  return Number.isFinite(a) && Math.abs(a - b) <= 8 * Number.EPSILON * Math.abs(b);
}

export function matchesRectangularBeam(d: RectangularBeam, input?: Beam1dJobInput): boolean {
  if (input?.nodes?.length !== 3 || input.elements?.length !== 2) return false;
  const expected = rectangularBeamInput(d);
  return expected.nodes.every((node, i) => {
    const actual = input.nodes[i];
    return actual?.id === node.id && near(actual.x, node.x) && actual.fix_y === node.fix_y &&
      actual.fix_rz === node.fix_rz && actual.load_y === node.load_y && actual.moment_z === 0;
  }) && expected.elements.every((element, i) => {
    const actual = input.elements[i];
    return actual?.id === element.id && actual.node_i === i && actual.node_j === i + 1 &&
      actual.distributed_load_y === 0 && near(actual.youngs_modulus, element.youngs_modulus) &&
      near(actual.moment_of_inertia, element.moment_of_inertia) &&
      near(actual.section_modulus, element.section_modulus);
  });
}

export function beamMeasurements(d: RectangularBeam, raw: unknown) {
  const result = raw as (Beam1dResult & { total_strain_energy: number }) | null;
  if (!d.clamp || !d.forceN || !matchesRectangularBeam(d, result?.input)) throw Error("beam:result_input_mismatch");
  const index = d.clamp === "left" ? 2 : 0;
  const tip = result?.nodes?.[index];
  if (tip?.id !== result?.input.nodes[index].id || !tip || result?.nodes.length !== 3 ||
      result.elements?.length !== 2 || !Number.isFinite(tip.uy) || !Number.isFinite(result.max_stress) ||
      !Number.isFinite(result.total_strain_energy) || result.max_stress <= 0 || result.total_strain_energy <= 0 ||
      tip.uy * d.forceN <= 0) throw Error("beam:invalid_result");
  return { tipMm: tip.uy * 1000, peakStressMPa: result.max_stress / 1e6, strainEnergyJ: result.total_strain_energy };
}

// Only for this uniform linear cantilever with an unchanged end force.
// This estimate can reject a draft, but is never a solver receipt.
export function beamDepthEstimate(d: RectangularBeam, raw: unknown, depthMm: number) {
  const { tipMm, peakStressMPa } = beamMeasurements(d, raw);
  const ratio = d.depthMm / depthMm;
  const tip = tipMm * ratio ** 3, stress = peakStressMPa * ratio ** 2;
  if (!Number.isFinite(depthMm) || depthMm <= 0 || !Number.isFinite(tip) || !Number.isFinite(stress) ||
      tip === 0 || stress <= 0) throw Error("beam:invalid_depth_estimate");
  return { depthMm, tipMm: tip, peakStressMPa: stress };
}
