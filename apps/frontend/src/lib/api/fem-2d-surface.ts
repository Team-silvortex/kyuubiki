import { studySubmitter } from "./fem-submit.ts";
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

export const createHeatPlaneTriangle2dJob =
  studySubmitter<HeatPlaneTriangle2dJobInput, HeatPlaneTriangle2dResult>("heat_plane_triangle_2d");
export const createHeatPlaneQuad2dJob = studySubmitter<HeatPlaneQuad2dJobInput, HeatPlaneQuad2dResult>("heat_plane_quad_2d");
export const createElectrostaticPlaneTriangle2dJob =
  studySubmitter<ElectrostaticPlaneTriangle2dJobInput, ElectrostaticPlaneTriangle2dResult>("electrostatic_plane_triangle_2d");
export const createElectrostaticPlaneQuad2dJob =
  studySubmitter<ElectrostaticPlaneQuad2dJobInput, ElectrostaticPlaneQuad2dResult>("electrostatic_plane_quad_2d");
export const createPlaneTriangle2dJob = studySubmitter<PlaneTriangle2dJobInput, PlaneTriangle2dResult>("plane_triangle_2d");
export const createThermalPlaneTriangle2dJob =
  studySubmitter<ThermalPlaneTriangle2dJobInput, ThermalPlaneTriangle2dResult>("thermal_plane_triangle_2d");
export const createPlaneQuad2dJob = studySubmitter<PlaneQuad2dJobInput, PlaneQuad2dResult>("plane_quad_2d");
export const createThermalPlaneQuad2dJob =
  studySubmitter<ThermalPlaneQuad2dJobInput, ThermalPlaneQuad2dResult>("thermal_plane_quad_2d");
