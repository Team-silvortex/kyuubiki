import type { StudyKind } from "@/lib/api/study-types";
import type { buildWorkbenchActiveResultState } from "./workbench-active-result-state";

type ForceRow = {
  axial_force_i?: number;
  axial_force_j?: number;
  shear_force_i?: number;
  shear_force_j?: number;
};

type MaxForces = { max_axial_force?: number; max_shear_force?: number };
const forceCache = new WeakMap<readonly ForceRow[], MaxForces>();

// Result arrays are immutable. Read both ends of every member once, not the
// current visible slice, and don't keep retired results alive.
function memberForces(elements: readonly ForceRow[]): MaxForces {
  const cached = forceCache.get(elements);
  if (cached) return cached;
  let axial = 0, shear = 0;
  for (const row of elements) {
    axial = Math.max(axial, Math.abs(row.axial_force_i ?? NaN), Math.abs(row.axial_force_j ?? NaN));
    shear = Math.max(shear, Math.abs(row.shear_force_i ?? NaN), Math.abs(row.shear_force_j ?? NaN));
  }
  const value = {
    max_axial_force: elements.length && Number.isFinite(axial) ? axial : undefined,
    max_shear_force: elements.length && Number.isFinite(shear) ? shear : undefined,
  };
  forceCache.set(elements, value);
  return value;
}

const fields = {
  tip_displacement: ["tipDisp", "m"],
  reaction_force: ["reaction", "N"],
  max_displacement: ["displacementMagnitude", "m", "max"],
  max_stress: ["maxStress", "Pa"],
  max_force: ["maxAxialForce", "N"],
  max_axial_force: ["maxAxialForce", "N"],
  max_shear_force: ["maxShearForce", "N"],
  max_torque: ["maxTorque", "N·m"],
  max_moment: ["maxMoment", "N·m"],
  max_rotation: ["maxRotation", "rad"],
  max_temperature: ["maxTemperature", ""],
  max_heat_flux: ["maxHeatFlux", "W/m²"],
  max_temperature_delta: ["temperatureDelta", "K", "max"],
  max_temperature_gradient: ["temperatureGradientY", "K/m", "max"],
  max_potential: ["potential", "V", "max"],
  max_electric_field: ["electricFieldMagnitude", "V/m", "max"],
  max_flux_density: ["electricFluxDensityMagnitude", "C/m²", "max"],
} as const satisfies Record<string, readonly [string, string, "max"?]>;

type Field = keyof typeof fields;
type ActiveResults = ReturnType<typeof buildWorkbenchActiveResultState>;
type RawResult = Partial<Record<Field, number>> & { elements?: readonly ForceRow[] };

const solid = ["max_displacement", "max_stress"] as const;
const heat = ["max_temperature", "max_heat_flux"] as const;
const electric = ["max_potential", "max_electric_field", "max_flux_density"] as const;
const spring = ["max_displacement", "max_force"] as const;
const thermal = [...solid, "max_axial_force", "max_temperature_delta"] as const;
const beam = [...solid, "max_shear_force", "max_moment", "max_rotation"] as const;
const frame = [...beam, "max_axial_force"] as const;

// Keep the guarded result source next to the fields. A new study kind cannot
// accidentally inherit the labels or the result of a mechanical study.
const summaries = {
  axial_bar_1d: ["axialResult", ["tip_displacement", "max_stress", "reaction_force"]],
  heat_bar_1d: ["heatBarResult", heat],
  heat_plane_quad_2d: ["heatPlaneQuadResult", heat],
  heat_plane_triangle_2d: ["heatPlaneTriangleResult", heat],
  electrostatic_plane_quad_2d: ["electrostaticPlaneQuadResult", electric],
  electrostatic_plane_triangle_2d: ["electrostaticPlaneTriangleResult", electric],
  thermal_bar_1d: ["thermalBarResult", thermal],
  thermal_truss_2d: ["thermalTrussResult", thermal],
  thermal_truss_3d: ["thermalTruss3dResult", thermal],
  truss_2d: ["trussResult", solid],
  truss_3d: ["truss3dResult", solid],
  plane_quad_2d: ["planeResult", solid],
  plane_triangle_2d: ["planeResult", solid],
  thermal_plane_quad_2d: ["planeResult", [...solid, "max_temperature_delta"]],
  thermal_plane_triangle_2d: ["planeResult", [...solid, "max_temperature_delta"]],
  spring_1d: ["springResult", spring],
  spring_2d: ["spring2dResult", spring],
  spring_3d: ["spring3dResult", spring],
  beam_1d: ["beamResult", beam],
  thermal_beam_1d: ["thermalBeamResult", [...beam, "max_temperature_gradient"]],
  frame_2d: ["frameResult", frame],
  thermal_frame_2d: ["thermalFrameResult", [...frame, "max_temperature_delta", "max_temperature_gradient"]],
  torsion_1d: ["torsionResult", ["max_rotation", "max_stress", "max_torque"]],
} as const satisfies Record<StudyKind, readonly [keyof ActiveResults, readonly Field[]]>;

export function resultMetrics(kind: StudyKind | undefined, results: Partial<Pick<ActiveResults, typeof summaries[StudyKind][0]>>) {
  if (!kind || !Object.hasOwn(summaries, kind)) return [];
  const [source, keys] = summaries[kind];
  const result: RawResult | null | undefined = results[source];
  const forces = result?.elements && keys.some(key => key === "max_shear_force")
    ? memberForces(result.elements) : undefined;
  return keys.map(field => {
    const [label, unit, peak] = fields[field];
    const raw = result?.[field] ?? (field === "max_shear_force" || field === "max_axial_force" ? forces?.[field] : undefined);
    return { field, label, unit, peak, value: Number.isFinite(raw) ? raw : undefined };
  });
}

export type ResultMetrics = ReturnType<typeof resultMetrics>;
