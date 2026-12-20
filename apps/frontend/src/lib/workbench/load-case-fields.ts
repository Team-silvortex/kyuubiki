import type { LoadCaseModel, LoadStudy } from "./load-cases.ts";

export type CaseField = "deformation" | "stress";
export type CaseFields = {
  displacement: Float64Array;
  stress: Float64Array;
  spatial?: { strain: Float64Array; force: Float64Array };
};

export type CaseDifference = {
  displacement: number; node: string | null; stress: number; member: string | null;
};

// Both buffers are validated against the same model before entering the series.
// Retain just the extrema: rendered deltas are read directly from the two buffers.
export function measureCaseDifference(model: LoadCaseModel, a: CaseFields, b: CaseFields): CaseDifference {
  const stride = a.spatial ? 3 : 2;
  const count = model.elements.length;
  if (!count || !model.nodes.length || !!a.spatial !== !!b.spatial ||
      [a, b].some(f => f.displacement.length !== model.nodes.length * stride || f.stress.length !== count ||
        (f.spatial && (f.spatial.force.length !== count || f.spatial.strain.length !== count)))) {
    throw new Error("load_case:field_mismatch");
  }
  let displacement = 0, stress = 0;
  let node: string | null = null, member: string | null = null;
  for (let i = 0; i < model.nodes.length; i++) {
    const j = i * stride;
    const magnitude = Math.hypot(b.displacement[j] - a.displacement[j],
      b.displacement[j + 1] - a.displacement[j + 1],
      stride === 3 ? b.displacement[j + 2] - a.displacement[j + 2] : 0);
    if (!Number.isFinite(magnitude)) throw new Error("load_case:delta_out_of_range");
    if (magnitude > displacement) { displacement = magnitude; node = model.nodes[i].id; }
  }
  for (let i = 0; i < count; i++) {
    const delta = b.stress[i] - a.stress[i];
    if (!Number.isFinite(delta) || (a.spatial && b.spatial &&
      (!Number.isFinite(b.spatial.force[i] - a.spatial.force[i]) ||
       !Number.isFinite(b.spatial.strain[i] - a.spatial.strain[i])))) throw new Error("load_case:delta_out_of_range");
    if (Math.abs(delta) > Math.abs(stress)) { stress = delta; member = model.elements[i].id; }
  }
  return { displacement, node, stress, member };
}

type FieldResult = {
  max_displacement: number;
  max_stress: number;
  nodes: { index: number; x: number; y: number; z?: number; ux: number; uy: number; uz?: number }[];
  elements: { index: number; node_i: number; node_j: number; stress: number; max_combined_stress: number;
    max_bending_stress: number; strain: number; axial_force: number }[];
};

// Allow JSON round trips, but do not mask a sign change or a coordinate near zero.
export function sameCaseNumber(a: number, b: number) {
  return Number.isFinite(a) && Number.isFinite(b) &&
    Math.abs(a - b) <= 4 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
}

// The job echo is checked separately. Do not plot incomplete windows, reordered
// members or fields whose extrema disagree with the accepted summary.
export function packCaseFields(kind: LoadStudy, model: LoadCaseModel, value: unknown, budget: number): CaseFields | null {
  const result = value as FieldResult;
  const beam = kind === "beam_1d";
  const spatial = kind === "truss_3d";
  const stride = spatial ? 3 : 2;
  const n = model.nodes.length, m = model.elements.length;
  const bytes = (n * stride + m * (spatial ? 3 : 1)) * Float64Array.BYTES_PER_ELEMENT;
  if (!n || !m || bytes > budget || !Array.isArray(result?.nodes) || !Array.isArray(result.elements) ||
    result.nodes.length !== n || result.elements.length !== m) return null;
  const displacement = new Float64Array(n * stride);
  const stress = new Float64Array(m);
  const extra = spatial ? { strain: new Float64Array(m), force: new Float64Array(m) } : undefined;
  let uMax = 0, stressMax = 0;
  for (let i = 0; i < n; i++) {
    const node = result.nodes[i], source = model.nodes[i];
    if (node?.index !== i) return null;
    // A beam has transverse displacement only. Embed it in XY solely for the shared viewport.
    const ux = beam ? 0 : node.ux, uz = spatial ? node.uz ?? NaN : 0;
    if (!sameCaseNumber(node.x, source.x) ||
      (!beam && (!("y" in source) || !sameCaseNumber(node.y, source.y))) ||
      (spatial && (!("z" in source) || !sameCaseNumber(node.z ?? NaN, source.z ?? NaN))) ||
      !Number.isFinite(ux) || !Number.isFinite(node.uy) || !Number.isFinite(uz)) return null;
    displacement[stride * i] = ux;
    displacement[stride * i + 1] = node.uy;
    if (spatial) displacement[stride * i + 2] = uz;
    uMax = Math.max(uMax, Math.hypot(ux, node.uy, uz));
  }
  for (let i = 0; i < m; i++) {
    const member = result.elements[i], source = model.elements[i];
    if (member?.index !== i) return null;
    const sigma = beam ? member.max_bending_stress : kind === "frame_2d" ? member.max_combined_stress : member.stress;
    if (member.node_i !== source.node_i || member.node_j !== source.node_j ||
      !Number.isFinite(sigma) || ((beam || kind === "frame_2d") && sigma < 0)) return null;
    stress[i] = sigma;
    stressMax = Math.max(stressMax, Math.abs(sigma));
    if (extra) {
      if (!Number.isFinite(member.strain) || !Number.isFinite(member.axial_force)) return null;
      extra.strain[i] = member.strain;
      extra.force[i] = member.axial_force;
    }
  }
  const matches = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) &&
    Math.abs(a - b) <= 1e-9 * Math.max(a, b);
  if (!matches(uMax, result.max_displacement) || !matches(stressMax, result.max_stress)) return null;
  return { displacement, stress, spatial: extra };
}
