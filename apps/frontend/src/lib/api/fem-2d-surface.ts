import { requestJson } from "./core.ts";
import type { JobEnvelope } from "./fem-shared.ts";
import type {
  HeatPlaneTriangle2dJobInput,
  HeatPlaneQuad2dJobInput,
  ElectrostaticPlaneTriangle2dJobInput,
  ElectrostaticPlaneQuad2dJobInput,
  PlaneTriangle2dJobInput,
  ThermalPlaneTriangle2dJobInput,
  PlaneQuad2dJobInput,
  ThermalPlaneQuad2dJobInput,
} from "./fem-2d-surface-input.ts";
export * from "./fem-2d-surface-input.ts";

export type HeatPlaneTriangle2dResult = {
  max_temperature: number;
  max_heat_flux: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; temperature: number; heat_load: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    area: number;
    average_temperature: number;
    temperature_gradient_x: number;
    temperature_gradient_y: number;
    heat_flux_x: number;
    heat_flux_y: number;
    heat_flux_magnitude: number;
  }>;
  input: HeatPlaneTriangle2dJobInput;
};

export type HeatPlaneQuad2dResult = {
  max_temperature: number;
  max_heat_flux: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; temperature: number; heat_load: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    node_l: number;
    area: number;
    average_temperature: number;
    temperature_gradient_x: number;
    temperature_gradient_y: number;
    heat_flux_x: number;
    heat_flux_y: number;
    heat_flux_magnitude: number;
  }>;
  input: HeatPlaneQuad2dJobInput;
};

export type ElectrostaticPlaneTriangle2dResult = {
  max_potential: number;
  max_electric_field: number;
  max_flux_density: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; potential: number; charge_density: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    area: number;
    average_potential: number;
    potential_gradient_x: number;
    potential_gradient_y: number;
    electric_field_x: number;
    electric_field_y: number;
    electric_field_magnitude: number;
    electric_flux_density_x: number;
    electric_flux_density_y: number;
    electric_flux_density_magnitude: number;
  }>;
  input: ElectrostaticPlaneTriangle2dJobInput;
};

export type ElectrostaticPlaneQuad2dResult = {
  max_potential: number;
  max_electric_field: number;
  max_flux_density: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; potential: number; charge_density: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    node_l: number;
    area: number;
    average_potential: number;
    potential_gradient_x: number;
    potential_gradient_y: number;
    electric_field_x: number;
    electric_field_y: number;
    electric_field_magnitude: number;
    electric_flux_density_x: number;
    electric_flux_density_y: number;
    electric_flux_density_magnitude: number;
  }>;
  input: ElectrostaticPlaneQuad2dJobInput;
};

type StructuralPlaneResultNode = { index: number; id: string; x: number; y: number; ux: number; uy: number;
  displacement_magnitude: number; reaction_x?: number; reaction_y?: number };
export type PlaneTriangle2dResult = {
  max_displacement: number;
  max_stress: number;
  nodes: StructuralPlaneResultNode[];
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    area: number;
    strain_x: number;
    strain_y: number;
    gamma_xy: number;
    stress_x: number;
    stress_y: number;
    tau_xy: number;
    principal_stress_1: number;
    principal_stress_2: number;
    max_in_plane_shear: number;
    von_mises: number;
  }>;
  input: PlaneTriangle2dJobInput;
};

export type ThermalPlaneTriangle2dResult = {
  max_displacement: number;
  max_stress: number;
  max_temperature_delta: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; ux: number; uy: number; displacement_magnitude: number; temperature_delta: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    area: number;
    average_temperature_delta: number;
    thermal_strain: number;
    mechanical_strain_x: number;
    mechanical_strain_y: number;
    total_strain_x: number;
    total_strain_y: number;
    gamma_xy: number;
    stress_x: number;
    stress_y: number;
    tau_xy: number;
    principal_stress_1: number;
    principal_stress_2: number;
    max_in_plane_shear: number;
    von_mises: number;
  }>;
  input: ThermalPlaneTriangle2dJobInput;
};

export type PlaneQuad2dResult = {
  max_displacement: number;
  max_stress: number;
  nodes: StructuralPlaneResultNode[];
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    node_l: number;
    area: number;
    strain_x: number;
    strain_y: number;
    gamma_xy: number;
    stress_x: number;
    stress_y: number;
    tau_xy: number;
    principal_stress_1: number;
    principal_stress_2: number;
    max_in_plane_shear: number;
    von_mises: number;
  }>;
  input: PlaneQuad2dJobInput;
};

export type ThermalPlaneQuad2dResult = {
  max_displacement: number;
  max_stress: number;
  max_temperature_delta: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; ux: number; uy: number; displacement_magnitude: number; temperature_delta: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    node_k: number;
    node_l: number;
    area: number;
    average_temperature_delta: number;
    thermal_strain: number;
    mechanical_strain_x: number;
    mechanical_strain_y: number;
    total_strain_x: number;
    total_strain_y: number;
    gamma_xy: number;
    stress_x: number;
    stress_y: number;
    tau_xy: number;
    principal_stress_1: number;
    principal_stress_2: number;
    max_in_plane_shear: number;
    von_mises: number;
  }>;
  input: ThermalPlaneQuad2dJobInput;
};

export function createHeatPlaneTriangle2dJob(
  input: HeatPlaneTriangle2dJobInput,
): Promise<JobEnvelope<HeatPlaneTriangle2dResult>> {
  return requestJson<JobEnvelope<HeatPlaneTriangle2dResult>>("/api/v1/fem/heat-plane-triangle-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function createHeatPlaneQuad2dJob(
  input: HeatPlaneQuad2dJobInput,
): Promise<JobEnvelope<HeatPlaneQuad2dResult>> {
  return requestJson<JobEnvelope<HeatPlaneQuad2dResult>>("/api/v1/fem/heat-plane-quad-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function createElectrostaticPlaneTriangle2dJob(
  input: ElectrostaticPlaneTriangle2dJobInput,
): Promise<JobEnvelope<ElectrostaticPlaneTriangle2dResult>> {
  return requestJson<JobEnvelope<ElectrostaticPlaneTriangle2dResult>>("/api/v1/fem/electrostatic-plane-triangle-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function createElectrostaticPlaneQuad2dJob(
  input: ElectrostaticPlaneQuad2dJobInput,
): Promise<JobEnvelope<ElectrostaticPlaneQuad2dResult>> {
  return requestJson<JobEnvelope<ElectrostaticPlaneQuad2dResult>>("/api/v1/fem/electrostatic-plane-quad-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function createPlaneTriangle2dJob(
  input: PlaneTriangle2dJobInput,
): Promise<JobEnvelope<PlaneTriangle2dResult>> {
  return requestJson<JobEnvelope<PlaneTriangle2dResult>>("/api/v1/fem/plane-triangle-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function createThermalPlaneTriangle2dJob(
  input: ThermalPlaneTriangle2dJobInput,
): Promise<JobEnvelope<ThermalPlaneTriangle2dResult>> {
  return requestJson<JobEnvelope<ThermalPlaneTriangle2dResult>>("/api/v1/fem/thermal-plane-triangle-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function createPlaneQuad2dJob(
  input: PlaneQuad2dJobInput,
): Promise<JobEnvelope<PlaneQuad2dResult>> {
  return requestJson<JobEnvelope<PlaneQuad2dResult>>("/api/v1/fem/plane-quad-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function createThermalPlaneQuad2dJob(
  input: ThermalPlaneQuad2dJobInput,
): Promise<JobEnvelope<ThermalPlaneQuad2dResult>> {
  return requestJson<JobEnvelope<ThermalPlaneQuad2dResult>>("/api/v1/fem/thermal-plane-quad-2d/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
