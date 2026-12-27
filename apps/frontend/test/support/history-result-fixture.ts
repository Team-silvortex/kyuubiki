import * as defaults from "../../src/components/workbench/workbench-defaults.ts";

export const historyInputs = {
  axial_bar_1d: { length: 1.2, area: 0.01, elements: 6, tip_force: 1800, youngs_modulus: 210e9 },
  heat_bar_1d: defaults.defaultHeatBar1d,
  heat_plane_triangle_2d: defaults.defaultHeatPlaneTriangle,
  heat_plane_quad_2d: defaults.defaultHeatPlaneQuad,
  electrostatic_plane_triangle_2d: defaults.defaultElectrostaticPlaneTriangle,
  electrostatic_plane_quad_2d: defaults.defaultElectrostaticPlaneQuad,
  thermal_bar_1d: defaults.defaultThermalBar1d,
  thermal_beam_1d: defaults.defaultThermalBeam1d,
  thermal_frame_2d: defaults.defaultThermalFrame2d,
  thermal_truss_2d: defaults.defaultThermalTruss2d,
  thermal_truss_3d: defaults.defaultThermalTruss3d,
  thermal_plane_triangle_2d: defaults.defaultThermalPlaneTriangle,
  thermal_plane_quad_2d: defaults.defaultThermalPlaneQuad,
  spring_1d: defaults.defaultSpring1d,
  spring_2d: defaults.defaultSpring2d,
  spring_3d: defaults.defaultSpring3d,
  beam_1d: defaults.defaultBeam1d,
  torsion_1d: defaults.defaultTorsion1d,
  truss_2d: defaults.defaultTruss,
  truss_3d: defaults.defaultTruss3d,
  plane_triangle_2d: defaults.defaultPlaneTriangle,
  plane_quad_2d: defaults.defaultPlaneQuad,
  frame_2d: defaults.defaultFrame2d,
};

// Shape fixtures exercise archive routing, not numerical accuracy.
export function historyResult(kind: keyof typeof historyInputs): any {
  const input: any = structuredClone(historyInputs[kind]);
  if (kind === "axial_bar_1d") {
    const dx = input.length / input.elements;
    const stress = input.tip_force / input.area;
    const strain = stress / input.youngs_modulus;
    const tip = strain * input.length;
    return {
      input, tip_displacement: tip, reaction_force: -input.tip_force, max_displacement: Math.abs(tip), max_stress: Math.abs(stress),
      nodes: Array.from({ length: input.elements + 1 }, (_, index) => ({ index, x: index * dx, displacement: strain * index * dx })),
      elements: Array.from({ length: input.elements }, (_, index) => ({
        index, x1: index * dx, x2: (index + 1) * dx, strain, stress, axial_force: input.tip_force,
      })),
    };
  }
  const result: any = { input,
    nodes: input.nodes.map((node: any, index: number) => ({
      ...node, index, ux: 0, uy: 0, uz: 0, rz: 0, displacement_magnitude: 0,
      temperature: 0, temperature_delta: 0, heat_load: 0, potential: 0, charge_density: 0,
    })),
    elements: input.elements.map((element: any, index: number) => ({
      ...element, index, length: 1, area: 1, extension: 0, force: 0, torque: 0, twist: 0, shear_stress: 0,
      stress: 0, axial_force: 0, strain: 0, average_temperature: 0, average_temperature_delta: 0,
      temperature_gradient: 0, temperature_gradient_x: 0, temperature_gradient_y: 0, thermal_curvature: 0,
      heat_flux: 0, heat_flux_x: 0, heat_flux_y: 0, heat_flux_magnitude: 0,
      average_potential: 0, potential_gradient_x: 0, potential_gradient_y: 0, electric_field_x: 0,
      electric_field_y: 0, electric_field_magnitude: 0, electric_flux_density_x: 0,
      electric_flux_density_y: 0, electric_flux_density_magnitude: 0,
      thermal_strain: 0, mechanical_strain: 0, total_strain: 0,
      shear_force_i: 0, shear_force_j: 0, moment_i: 0, moment_j: 0, max_bending_stress: 0,
      axial_force_i: 0, axial_force_j: 0, axial_stress: 0, max_combined_stress: 0,
      strain_x: 0, strain_y: 0, mechanical_strain_x: 0, mechanical_strain_y: 0, total_strain_x: 0, total_strain_y: 0,
      gamma_xy: 0, stress_x: 0, stress_y: 0, tau_xy: 0, principal_stress_1: 0, principal_stress_2: 0,
      max_in_plane_shear: 0, von_mises: 0,
    })),
  };
  if (kind.startsWith("heat_")) Object.assign(result, { max_temperature: 100, max_heat_flux: 1 });
  else if (kind.startsWith("electrostatic_")) Object.assign(result, { max_potential: 1, max_electric_field: 1, max_flux_density: 1 });
  else {
    result.max_displacement = 0;
    if (kind.startsWith("spring_")) result.max_force = 0;
    else result.max_stress = 0;
    if (kind.includes("beam") || kind.includes("frame")) Object.assign(result, { max_rotation: 0, max_moment: 0 });
    if (kind === "torsion_1d") Object.assign(result, { max_rotation: 0, max_torque: 0 });
    if (kind.startsWith("thermal_")) {
      if (!kind.includes("beam")) Object.assign(result, { max_temperature_delta: 0, max_axial_force: 0 });
      if (kind.includes("beam") || kind.includes("frame")) result.max_temperature_gradient = 0;
    }
  }
  return result;
}

export function historyEffects() {
  const writes: Array<[string, any]> = [];
  const names = ["setJob", "setResult", "setStudyKind", "recordHistory", "openWorkspaceStudy", "setMessage",
    "setAxialForm", "setHeatBarModel", "setHeatPlaneModel", "setPlaneResultField", "setThermalBarModel",
    "setThermalBeamModel", "setThermalFrameModel", "setThermalTrussModel", "setThermalTruss3dModel",
    "setSpringModel", "setSpring2dModel", "setSpring3dModel", "setBeamModel", "setTorsionModel",
    "setTrussModel", "setTruss3dModel", "setFrameModel", "setPlaneModel", "setSidebarSection",
    "setWorkflowPanelTab", "setSelectedWorkflowId", "setWorkflowRuns", "detachSavedModel", "commitObservation"];
  const effects: any = { activeMaterial: "210", copy: { historyAction: "history", historyLoaded: "loaded",
    workflowCatalogCompleted: "workflow complete" } };
  for (const name of names) effects[name] = (value: any) => writes.push([name, value]);
  return { effects, writes };
}
