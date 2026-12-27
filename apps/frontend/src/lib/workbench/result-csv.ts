import type { JobState } from "../api/fem-shared.ts";
import type { StudyKind } from "../api/study-types.ts";

type Columns = {
  nodes: readonly string[];
  elements: readonly string[];
  optionalNodes?: readonly string[];
  optionalElements?: readonly string[];
};

const point = ["index", "id", "x"];
const xy = [...point, "y"];
const u1 = [...point, "ux"];
const u2 = [...xy, "ux", "uy"];
const u3 = [...xy, "z", "ux", "uy", "uz"];
const line = ["index", "id", "node_i", "node_j", "length"];
const spring = [...line, "extension", "force"];
const truss = [...line, "strain", "stress", "axial_force"];
const temperature = ["average_temperature_delta", "thermal_strain", "mechanical_strain", "total_strain"];
const thermalMember = [...line, ...temperature, "stress", "axial_force"];
const bending = ["shear_force_i", "moment_i", "shear_force_j", "moment_j", "max_bending_stress"];
const gradient = ["temperature_gradient_y", "thermal_curvature"];
const beam = [...point, "uy", "rz", "displacement_magnitude"];
const frame = [...u2, "rz", "displacement_magnitude"];
const frameForces = [
  "axial_force_i", "shear_force_i", "moment_i", "axial_force_j", "shear_force_j", "moment_j",
  "axial_stress", "max_bending_stress", "max_combined_stress",
];
const energy = ["strain_energy"];
const density = ["strain_energy_density"];
const plane = [...u2, "displacement_magnitude"];
const stresses = [
  "gamma_xy", "stress_x", "stress_y", "tau_xy", "principal_stress_1", "principal_stress_2",
  "max_in_plane_shear", "von_mises",
];

function faces(quad: boolean) {
  const face = ["index", "id", "node_i", "node_j", "node_k", ...(quad ? ["node_l"] : []), "area"];
  return {
    structural: {
      nodes: plane, optionalNodes: ["reaction_x", "reaction_y"],
      elements: [...face, "strain_x", "strain_y", ...stresses], optionalElements: density,
    },
    thermal: {
      nodes: [...plane, "temperature_delta"],
      elements: [...face, "average_temperature_delta", "thermal_strain", "mechanical_strain_x",
        "mechanical_strain_y", "total_strain_x", "total_strain_y", ...stresses],
      optionalElements: density,
    },
    heat: {
      nodes: [...xy, "temperature", "heat_load"],
      elements: [...face, "average_temperature", "temperature_gradient_x", "temperature_gradient_y",
        "heat_flux_x", "heat_flux_y", "heat_flux_magnitude"],
      optionalElements: ["heat_flow_rate"],
    },
    electric: {
      nodes: [...xy, "potential", "charge_density"],
      elements: [...face, "average_potential", "potential_gradient_x", "potential_gradient_y",
        "electric_field_x", "electric_field_y", "electric_field_magnitude",
        "electric_flux_density_x", "electric_flux_density_y", "electric_flux_density_magnitude"],
      optionalElements: ["electric_energy_density", "stored_energy"],
    },
  };
}

const triangle = faces(false);
const quad = faces(true);

// Many solvers have identical summary fields. Use the submitted study, not
// property order or an inferred dimension, to decide what the download means.
const tables = {
  axial_bar_1d: {
    nodes: ["index", "x", "displacement"],
    elements: ["index", "x1", "x2", "strain", "stress", "axial_force"], optionalElements: density,
  },
  heat_bar_1d: {
    nodes: [...point, "temperature", "heat_load"],
    elements: [...line, "average_temperature", "temperature_gradient", "heat_flux"],
  },
  thermal_bar_1d: { nodes: [...u1, "temperature_delta"], elements: thermalMember, optionalElements: density },
  thermal_truss_2d: { nodes: [...u2, "temperature_delta"], elements: thermalMember, optionalElements: density },
  thermal_truss_3d: { nodes: [...u3, "temperature_delta"], elements: thermalMember, optionalElements: density },
  truss_2d: { nodes: u2, elements: truss, optionalElements: density },
  truss_3d: { nodes: u3, elements: truss, optionalElements: density },
  spring_1d: { nodes: u1, elements: spring, optionalElements: energy },
  spring_2d: { nodes: u2, elements: spring, optionalElements: energy },
  spring_3d: { nodes: u3, elements: spring, optionalElements: energy },
  torsion_1d: { nodes: [...point, "rz"], elements: [...line, "twist", "torque", "shear_stress"], optionalElements: energy },
  beam_1d: { nodes: beam, elements: [...line, ...bending], optionalElements: energy },
  thermal_beam_1d: { nodes: beam, elements: [...line, ...gradient, ...bending], optionalElements: energy },
  frame_2d: { nodes: frame, elements: [...line, ...frameForces], optionalElements: energy },
  thermal_frame_2d: {
    nodes: [...frame, "temperature_delta"], elements: [...line, ...temperature, ...gradient, ...frameForces],
    optionalElements: energy,
  },
  plane_triangle_2d: triangle.structural,
  plane_quad_2d: quad.structural,
  thermal_plane_triangle_2d: triangle.thermal,
  thermal_plane_quad_2d: quad.thermal,
  heat_plane_triangle_2d: triangle.heat,
  heat_plane_quad_2d: quad.heat,
  electrostatic_plane_triangle_2d: triangle.electric,
  electrostatic_plane_quad_2d: quad.electric,
} satisfies Record<StudyKind, Columns>;

function cell(value: string | number | null | undefined) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function appendRows(lines: string[], rows: unknown, required: readonly string[], optional: readonly string[] = []) {
  if (!Array.isArray(rows) || !rows.length) return false;
  const columns = [...required, ...optional.filter(key => rows.some(row => row?.[key] != null))];
  lines.push(columns.join(","));
  for (const row of rows) {
    const values: string[] = [];
    for (const key of columns) {
      const value = row?.[key];
      if (value == null && optional.includes(key)) values.push("");
      else if ((key === "id" && typeof value === "string") || Number.isFinite(value)) values.push(cell(value));
      else return false;
    }
    lines.push(values.join(","));
  }
  return true;
}

export function serializeResultCsv(studyKind: StudyKind, job: JobState | null, result: unknown) {
  if (!result || typeof result !== "object" || !("nodes" in result) || !("elements" in result)) return "";
  if (!Object.hasOwn(tables, studyKind)) return "";
  const fields: Columns = tables[studyKind];
  const lines = [
    "meta", "study_kind," + studyKind, "job_id," + cell(job?.job_id),
    "status," + cell(job?.status), "worker_id," + cell(job?.worker_id), "", "nodes",
  ];
  if (!appendRows(lines, result.nodes, fields.nodes, fields.optionalNodes)) return "";
  lines.push("", "elements");
  if (!appendRows(lines, result.elements, fields.elements, fields.optionalElements)) return "";
  return lines.join("\n");
}
