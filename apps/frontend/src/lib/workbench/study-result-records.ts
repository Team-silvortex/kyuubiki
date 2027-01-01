import { matchesJobReferences, type JobState } from "../api/fem-shared.ts";
import type { StudyKind as WorkbenchStudyKind } from "../api/study-types";
import type { WorkbenchStudyResult } from "./study-run-backend-service-core";
import { invalidHistoryResult, resolveHistoryResultStudyKind } from "./history-result-kind.ts";
import { sameCaseNumber } from "./load-case-fields.ts";

type Row = Record<string, unknown>;
type Fields = { summary: string[]; node: string[]; element: string[] };

const elastic = ["max_displacement", "max_stress"];
const bending = [...elastic, "max_rotation", "max_moment"];
const shear = ["shear_force_i", "shear_force_j", "moment_i", "moment_j", "max_bending_stress"];
const frame = ["length", ...shear, "axial_force_i", "axial_force_j", "axial_stress", "max_combined_stress"];
const plane = ["area", "gamma_xy", "stress_x", "stress_y", "tau_xy", "principal_stress_1",
  "principal_stress_2", "max_in_plane_shear", "von_mises"];
const thermal = ["average_temperature_delta", "thermal_strain", "mechanical_strain", "total_strain"];
const rotation = ["uy", "rz", "displacement_magnitude"];
const curvature = ["temperature_gradient_y", "thermal_curvature"];
const heat = ["max_temperature", "max_heat_flux"];
const conduction = ["temperature", "heat_load"];

// These are the required numeric outputs of the Workbench result types, not
// the (smaller) set of fields a particular report or visualizer happens to use.
function fields(kind: WorkbenchStudyKind): Fields {
  switch (kind) {
    case "axial_bar_1d":
      return { summary: [...elastic, "tip_displacement", "reaction_force"], node: ["x", "displacement"],
        element: ["x1", "x2", "strain", "stress", "axial_force"] };
    case "heat_bar_1d":
      return { summary: heat, node: conduction, element: ["length", "average_temperature", "temperature_gradient", "heat_flux"] };
    case "heat_plane_triangle_2d": case "heat_plane_quad_2d":
      return { summary: heat, node: conduction, element: ["area", "average_temperature", "temperature_gradient_x",
        "temperature_gradient_y", "heat_flux_x", "heat_flux_y", "heat_flux_magnitude"] };
    case "electrostatic_plane_triangle_2d": case "electrostatic_plane_quad_2d":
      return { summary: ["max_potential", "max_electric_field", "max_flux_density"], node: ["potential", "charge_density"],
        element: ["area", "average_potential", "potential_gradient_x", "potential_gradient_y", "electric_field_x",
          "electric_field_y", "electric_field_magnitude", "electric_flux_density_x", "electric_flux_density_y",
          "electric_flux_density_magnitude"] };
    case "plane_triangle_2d": case "plane_quad_2d":
      return { summary: elastic, node: ["ux", "uy", "displacement_magnitude"], element: [...plane, "strain_x", "strain_y"] };
    case "thermal_plane_triangle_2d": case "thermal_plane_quad_2d":
      return { summary: [...elastic, "max_temperature_delta"], node: ["ux", "uy", "displacement_magnitude", "temperature_delta"],
        element: [...plane, "average_temperature_delta", "thermal_strain", "mechanical_strain_x", "mechanical_strain_y",
          "total_strain_x", "total_strain_y"] };
    case "spring_1d": case "spring_2d": case "spring_3d":
      return { summary: ["max_displacement", "max_force"], node: translations(kind), element: ["length", "extension", "force"] };
    case "truss_2d": case "truss_3d":
      return { summary: elastic, node: translations(kind), element: ["length", "strain", "stress", "axial_force"] };
    case "thermal_bar_1d": case "thermal_truss_2d": case "thermal_truss_3d":
      return { summary: [...elastic, "max_axial_force", "max_temperature_delta"], node: [...translations(kind), "temperature_delta"],
        element: ["length", "stress", "axial_force", ...thermal] };
    case "beam_1d":
      return { summary: bending, node: rotation, element: ["length", ...shear] };
    case "thermal_beam_1d":
      return { summary: [...bending, "max_temperature_gradient"], node: rotation, element: ["length", ...shear, ...curvature] };
    case "frame_2d":
      return { summary: bending, node: ["ux", ...rotation], element: frame };
    case "thermal_frame_2d":
      return { summary: [...bending, "max_axial_force", "max_temperature_delta", "max_temperature_gradient"],
        node: ["ux", ...rotation, "temperature_delta"], element: [...frame, ...thermal, ...curvature] };
    case "torsion_1d":
      return { summary: ["max_stress", "max_rotation", "max_torque"], node: ["rz"],
        element: ["length", "torque", "twist", "shear_stress"] };
  }
}

function translations(kind: WorkbenchStudyKind) {
  return kind.endsWith("_3d") ? ["ux", "uy", "uz"] : kind.endsWith("_2d") ? ["ux", "uy"] : ["ux"];
}

function checkNumbers(row: Row, names: string[], section: string) {
  for (const key of names) {
    if (!Number.isFinite(row[key])) invalidHistoryResult(`Missing or invalid ${section} field: ${key}.`);
  }
}

const coordinates = ["id", "x", "y", "z"];
const connectivity = ["id", "node_i", "node_j", "node_k", "node_l"];

function checkedRows<T extends Row[]>(rows: T, count: number, source: Row[] | undefined,
  section: "node" | "element", names: string[]): T {
  if (!Array.isArray(rows) || rows.length !== count) invalidHistoryResult(`Wrong ${section} count.`);
  const keys = section === "node" ? coordinates : connectivity;
  let ordered: Row[] | undefined;
  for (let i = 0; i < count; i++) {
    const row = rows[i];
    const index = row?.index;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= count) {
      invalidHistoryResult(`Invalid ${section} index.`);
    }
    // The wire order is not authoritative. Only allocate a new array if the
    // rows are permuted; the original archive and its mesh stay immutable.
    if (!ordered && index !== i) {
      ordered = new Array<Row>(count);
      for (let j = 0; j < i; j++) ordered[j] = rows[j];
    }
    if (ordered) {
      if (ordered[index]) invalidHistoryResult(`Duplicate ${section} index.`);
      ordered[index] = row;
    }
    if (source) {
      const expected = source[index];
      for (const key of keys) {
        if (row[key] !== expected[key]) invalidHistoryResult(`Mismatched ${section} ${index}: ${key}.`);
      }
    }
    checkNumbers(row, names, section);
  }
  return (ordered ?? rows) as T;
}

type AxialStudy = Extract<WorkbenchStudyResult, { elements: { stress: number; axial_force: number }[] }>;

// These identities hold for unloaded and compressive members too. Use the
// reported mechanical strain, not total strain, for thermally loaded members.
function checkAxialRecords(kind: WorkbenchStudyKind, result: AxialStudy) {
  const { input, nodes, elements } = result;
  const thermal = kind.startsWith("thermal_");
  const spatial = kind.endsWith("_3d");
  let displacement = 0, stress = 0, force = 0;
  for (const node of nodes) {
    const u = kind === "axial_bar_1d" && "displacement" in node ? Math.abs(node.displacement)
      : !("ux" in node) ? NaN : kind === "thermal_bar_1d" ? Math.abs(node.ux)
      : Math.hypot(node.ux, "uy" in node ? node.uy : NaN, spatial && "uz" in node ? node.uz : 0);
    displacement = Math.max(displacement, u);
  }
  for (const member of elements) {
    const source = "nodes" in input ? input.elements[member.index] : input;
    const strain = thermal && "mechanical_strain" in member ? member.mechanical_strain
      : "strain" in member ? member.strain : NaN;
    if (!Number.isFinite(source.area) || source.area <= 0 || source.youngs_modulus <= 0 ||
      !sameCaseNumber(member.stress, strain * source.youngs_modulus) ||
      !sameCaseNumber(member.axial_force, member.stress * source.area)) {
      invalidHistoryResult(`Inconsistent axial response at element ${member.index}.`);
    }
    stress = Math.max(stress, Math.abs(member.stress));
    force = Math.max(force, Math.abs(member.axial_force));
  }
  if (!sameCaseNumber(result.max_displacement, displacement) || !sameCaseNumber(result.max_stress, stress) ||
    (thermal && "max_axial_force" in result && !sameCaseNumber(result.max_axial_force, force))) {
    invalidHistoryResult("Peak response does not match the returned fields.");
  }
  if (kind === "axial_bar_1d" && "tip_displacement" in result) {
    const { nodes, elements, input } = result;
    if (!sameCaseNumber(result.tip_displacement, nodes[nodes.length - 1].displacement) ||
      !sameCaseNumber(result.reaction_force, -input.tip_force)) invalidHistoryResult("Invalid axial boundary values.");
    for (const node of nodes) {
      if (!sameCaseNumber(node.x, input.length * (node.index / input.elements))) invalidHistoryResult("Invalid axial grid.");
    }
    for (const member of elements) {
      if (member.x1 !== nodes[member.index].x || member.x2 !== nodes[member.index + 1].x) {
        invalidHistoryResult("Axial element does not match its nodes.");
      }
    }
  }
}

// Both manual history and automatic readback must pass before the editor
// detaches a model or the harness authorizes another trial.
export function checkedStudyResult(job: JobState, result: WorkbenchStudyResult) {
  if (job.status !== "completed" || job.has_result === false) invalidHistoryResult("Unexpected study result for this job.");
  const kind = resolveHistoryResultStudyKind(result);
  const input = result.input;
  if (!matchesJobReferences(job, input)) invalidHistoryResult("The solved input belongs to another job or model.");
  const required = fields(kind);
  checkNumbers(result, required.summary, "summary");
  const mesh = "nodes" in input ? input : undefined;
  const count = typeof input.elements === "number" ? input.elements : input.elements.length;
  const nodes = checkedRows(result.nodes, mesh?.nodes.length ?? count + 1, mesh?.nodes, "node", required.node);
  const elements = checkedRows(result.elements, count, mesh?.elements, "element", required.element);
  const ordered = nodes === result.nodes && elements === result.elements ? result : { ...result, nodes, elements } as WorkbenchStudyResult;
  if (kind === "axial_bar_1d" || kind === "thermal_bar_1d" || kind === "truss_2d" || kind === "truss_3d" ||
      kind === "thermal_truss_2d" || kind === "thermal_truss_3d") checkAxialRecords(kind, ordered as AxialStudy);
  return { kind, result: ordered };
}
