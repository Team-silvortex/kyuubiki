// Dimensions in mm. The solver consumes SI properties about the local bending axis.
export type SectionProfile =
  | { shape: "rectangle"; width: number; height: number; rotated: boolean }
  | { shape: "round"; diameter: number }
  | { shape: "tube"; diameter: number; wall: number }
  | { shape: "i"; width: number; height: number; web: number; flange: number; rotated: boolean };

export type SectionProperties = {
  area: number;
  moment_of_inertia: number;
  section_modulus: number;
  section_depth: number;
};

export type MemberFamily = "truss" | "frame" | "thermalFrame" | "beam" | "thermalBeam";
export const sectionFields = {
  truss: ["area"],
  frame: ["area", "moment_of_inertia", "section_modulus"],
  thermalFrame: ["area", "moment_of_inertia", "section_modulus", "section_depth"],
  beam: ["moment_of_inertia", "section_modulus"],
  thermalBeam: ["moment_of_inertia", "section_modulus", "section_depth"],
} as const satisfies Record<MemberFamily, readonly (keyof SectionProperties)[]>;

function positive(...values: number[]) {
  return values.every(value => Number.isFinite(value) && value > 0);
}

export function calculateSection(profile: SectionProfile): SectionProperties | null {
  let area: number, inertia: number, depth: number;
  if (profile.shape === "round" || profile.shape === "tube") {
    const d = profile.diameter / 1000;
    if (!positive(d)) return null;
    depth = d;
    if (profile.shape === "round") {
      area = Math.PI * d * d / 4;
      inertia = area * d * d / 16;
    } else {
      const t = profile.wall / 1000;
      const inner = d - 2 * t;
      if (!positive(t, inner) || 2 * profile.wall >= profile.diameter) return null;
      // Avoid subtracting nearly equal fourth powers for thin walls.
      area = Math.PI * t * (d - t);
      inertia = area * (d * d + inner * inner) / 16;
    }
  } else {
    const b = profile.width / 1000, h = profile.height / 1000;
    if (!positive(b, h) || typeof profile.rotated !== "boolean") return null;
    depth = profile.rotated ? b : h;
    if (profile.shape === "rectangle") {
      area = b * h;
      inertia = area * depth * depth / 12;
    } else if (profile.shape === "i") {
      const web = profile.web / 1000, flange = profile.flange / 1000;
      const clear = h - 2 * flange;
      if (!positive(web, flange, clear) || web >= b || 2 * profile.flange >= profile.height) return null;
      // Two identical rectangular flanges plus the clear web; no fillets.
      const flanges = 2 * b * flange, stem = web * clear;
      area = flanges + stem;
      inertia = profile.rotated
        ? (flanges * b * b + stem * web * web) / 12
        : stem * clear * clear / 12 + flanges * (flange * flange / 12 + ((h - flange) / 2) ** 2);
    } else return null;
  }
  const modulus = inertia / (depth / 2);
  return positive(area, inertia, modulus, depth)
    ? { area, moment_of_inertia: inertia, section_modulus: modulus, section_depth: depth }
    : null;
}

export type SectionMesh = { elements: Array<{ id: string } & Partial<SectionProperties>> };

// Only expose properties supported by this study. Reject stale indices and
// incompatible members before returning any change, including for a single bar.
export function applySectionProfile<T extends SectionMesh>(
  model: T, indices: readonly number[], family: MemberFamily, profile: SectionProfile,
): T {
  const properties = calculateSection(profile);
  if (!properties || !indices.length) return model;
  const fields = sectionFields[family];
  let elements = model.elements;
  for (const index of indices) {
    const element = model.elements[index];
    if (!Number.isSafeInteger(index) || !element || !fields.every(key => typeof element[key] === "number")) return model;
    if (fields.every(key => element[key] === properties[key])) continue;
    if (elements === model.elements) elements = elements.slice();
    const edited = { ...element };
    for (const key of fields) edited[key] = properties[key];
    elements[index] = edited;
  }
  return elements === model.elements ? model : { ...model, elements };
}
