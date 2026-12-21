import type { Beam1dJobInput } from "../api/fem-1d.ts";
import {
  beamScenarios, designRowName, dimensionUm, percentBounds, readUncertainty, type BeamUncertainty,
} from "./beam-design-uncertainty.ts";
import { applyLoadCase, loadCases, restoreLoadCases, type LoadCase } from "./load-cases.ts";

export type BeamMaterial = { name: string; modulusGPa: number; densityKgM3: number };
export type BeamDesignPlan = {
  materials: BeamMaterial[];
  widthsMm: number[];
  thicknessesMm: number[];
  maxDisplacementMm: number;
  maxStressMPa: number;
  uncertainty?: BeamUncertainty;
};

export const maxDesignJobs = 768;
export const maxBeamDesigns = 256;
export const maxBeamMaterials = 8;
export const maxAxisValues = 32;

// Illustrative properties from the lab tutorial, not material allowables.
export function exampleBeamDesignPlan(): BeamDesignPlan {
  return {
    materials: [
      { name: "A", modulusGPa: 69, densityKgM3: 2700 },
      { name: "B", modulusGPa: 200, densityKgM3: 7800 },
    ],
    widthsMm: [12, 14, 16, 18, 20, 22, 24],
    thicknessesMm: [3, 3.25, 3.5, 3.75, 4, 4.25, 4.5, 4.75, 5],
    maxDisplacementMm: 1,
    maxStressMPa: 15,
  };
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error("beam_design:" + reason);
}
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

function dimensions(axis: unknown, reason: string) {
  check(Array.isArray(axis) && axis.length && axis.length <= maxAxisValues, reason);
  const seen = new Set<number>();
  return Array.from(axis, value => {
    check(positive(value), reason);
    const um = dimensionUm(value);
    check(um > 0 && !seen.has(um), reason);
    seen.add(um);
    return value;
  });
}

function validatePlan(input: unknown): BeamDesignPlan {
  const p = input as Partial<BeamDesignPlan> | null;
  check(p && positive(p.maxDisplacementMm) && positive(p.maxStressMPa) &&
    positive(p.maxDisplacementMm / 1e3) && positive(p.maxStressMPa * 1e6), "invalid_limits");
  check(Array.isArray(p.materials) && p.materials.length && p.materials.length <= maxBeamMaterials, "invalid_material");
  const names = new Set<string>();
  const materials = Array.from(p.materials, m => {
    check(typeof m?.name === "string" && positive(m.modulusGPa) && positive(m.modulusGPa * 1e9)
      && positive(m.densityKgM3), "invalid_material");
    const name = m.name.normalize("NFC").trim();
    check(name.length && name.length <= 48 && !/[\x00-\x1f\x7f]/.test(name)
      && !names.has(name.toLowerCase()), "invalid_material");
    names.add(name.toLowerCase());
    return { name, modulusGPa: m.modulusGPa, densityKgM3: m.densityKgM3 };
  });
  const uncertainty = readUncertainty(p.uncertainty, materials.length);
  return { materials, ...(uncertainty && { uncertainty }), widthsMm: dimensions(p.widthsMm, "invalid_widths"),
    thicknessesMm: dimensions(p.thicknessesMm, "invalid_thicknesses"),
    maxDisplacementMm: p.maxDisplacementMm, maxStressMPa: p.maxStressMPa };
}

// A single solid bar, not a sum of overlapping members or the bounding box of disconnected beams.
function spanMm(model: Beam1dJobInput) {
  const { nodes, elements } = model;
  check(nodes.length >= 2 && elements.length === nodes.length - 1, "invalid_span");
  const order = nodes.map((_, i) => i).sort((a, b) => nodes[a].x - nodes[b].x);
  const edges = new Set(elements.map(e => e.node_i + ":" + e.node_j));
  for (let k = 1; k < order.length; k++) {
    const a = order[k - 1], b = order[k];
    const length = nodes[b].x - nodes[a].x;
    check(Number.isFinite(length) && length > 1e-12 &&
      (edges.has(a + ":" + b) || edges.has(b + ":" + a)), "invalid_span");
  }
  const span = (nodes[order.at(-1)!].x - nodes[order[0]].x) * 1000;
  check(positive(span), "invalid_span");
  return span;
}

type Section = {
  material: BeamMaterial;
  widthMm: number; thicknessMm: number;
  inertiaM4: number; sectionModulusM3: number;
  massG: number;
};

export type BeamDesign = Section & {
  id: string;
  envelope?: {
    adverse: Section;
    upperWidthMm: number; upperThicknessMm: number; upperModulusGPa: number;
    maxMassG: number;
  };
};

// WebKit and V8 can disagree by one ULP on h ** 3. Each valid dimension
// is >= 1 µm, so its binary64 metre value has at most 72 fractional bits
// (52 + 20). Cube that integer exactly, round once, then undo the scaling.
function cubedThickness(h: number) {
  const fixed = BigInt(h * 2 ** 72);
  return Number(fixed * fixed * fixed) * 2 ** -216;
}

function section(material: BeamMaterial, bUm: number, hUm: number, lengthMm: number): Section {
  // Multiply integer micrometres first so equal-area sections have identical mass.
  const areaUm2 = bUm * hUm;
  check(bUm > 0 && hUm > 0 && Number.isSafeInteger(areaUm2), "invalid_range");
  const massG = areaUm2 * material.densityKgM3 * lengthMm / 1e12;
  const b = bUm / 1e3 / 1e3, h = hUm / 1e3 / 1e3;
  const inertiaM4 = b * cubedThickness(h) / 12, sectionModulusM3 = b * (h * h) / 6;
  check(positive(massG) && positive(inertiaM4) && positive(sectionModulusM3) && positive(material.modulusGPa * 1e9) &&
    positive(material.modulusGPa * 1e9 * inertiaM4), "invalid_range");
  return { material, widthMm: bUm / 1000, thicknessMm: hUm / 1000, inertiaM4, sectionModulusM3, massG };
}

export function planBeamDesigns(model: Beam1dJobInput, input: unknown) {
  const cases = loadCases(model);
  check(cases.length && !cases.some(c => c.missing), "incomplete");
  const spec = validatePlan(input);
  const count = spec.materials.length * spec.widthsMm.length * spec.thicknessesMm.length;
  const bounds = spec.uncertainty;
  const jobs = count * cases.length * (bounds ? 2 : 1);
  check(count <= maxBeamDesigns && jobs <= maxDesignJobs, "too_many");
  const lengthMm = spanMm(model);
  const scenarios = beamScenarios(model, cases, bounds);
  const designs: BeamDesign[] = [];
  for (const [i, material] of spec.materials.entries()) {
    const E = percentBounds(material.modulusGPa, bounds?.modulusPct[i] ?? 0);
    for (const width of spec.widthsMm) for (const thickness of spec.thicknessesMm) {
      const b = dimensionUm(width), h = dimensionUm(thickness);
      const design: BeamDesign = { id: "D" + (designs.length + 1), ...section(material, b, h, lengthMm) };
      if (bounds) {
        const db = dimensionUm(bounds.widthMm), dh = dimensionUm(bounds.thicknessMm);
        const adverse = section({ ...material, modulusGPa: E.low }, b - db, h - dh, lengthMm);
        const upper = section({ ...material, modulusGPa: E.high }, b + db, h + dh, lengthMm);
        design.envelope = { adverse, upperWidthMm: upper.widthMm, upperThicknessMm: upper.thicknessMm,
          upperModulusGPa: E.high, maxMassG: upper.massG };
      }
      designs.push(design);
    }
  }
  return { spec, designs, lengthMm, cases, scenarios, jobs };
}

export type BeamGrid = ReturnType<typeof planBeamDesigns>;

function withSection(base: Beam1dJobInput, d: Section): Beam1dJobInput {
  // No editor material binding, saved version or old section assignment may override this trial.
  return { nodes: base.nodes, elements: base.elements.map(({ id, node_i, node_j, distributed_load_y }) => ({
    id, node_i, node_j, distributed_load_y, youngs_modulus: d.material.modulusGPa * 1e9,
    moment_of_inertia: d.inertiaM4, section_modulus: d.sectionModulusM3,
  })) };
}

export function designProjection(model: Beam1dJobInput, grid: BeamGrid) {
  const { scenarios, designs } = grid;
  const entries = designs.flatMap(d => scenarios.map(s => ({
    ...s.entry, name: designRowName(d.id, s, !!d.envelope),
  })));
  return {
    entries,
    inputAt(index: number) {
      const { kind, entry } = scenarios[index % scenarios.length];
      const design = designs[Math.floor(index / scenarios.length)];
      const base = applyLoadCase("beam_1d", model, entry);
      return withSection(base, kind === "adverse" ? design.envelope!.adverse : design);
    },
  };
}

// Reopen on a tested boundary state. The editor can have unsaved loads outside this sweep.
export function designModel(model: Beam1dJobInput, design: Section, cases: readonly LoadCase[]) {
  check(cases.length, "incomplete");
  const copy = withSection(applyLoadCase("beam_1d", model, cases[0]), design);
  restoreLoadCases("beam_1d", copy, { schema_version: 1, entries: cases });
  return copy;
}
