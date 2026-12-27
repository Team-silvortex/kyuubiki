import { studySubmitter } from "./fem-submit.ts";
import type { ModelMaterial } from "./fem-shared.ts";
import { resolveMemberJobInput, resolvePlainMeshJobInput } from "./fem-shared.ts";

export type ThermalTruss2dNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_x: boolean;
  fix_y: boolean;
  load_x: number;
  load_y: number;
  temperature_delta: number;
};

export type ThermalTruss2dElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  area: number;
  youngs_modulus: number;
  thermal_expansion: number;
  material_id?: string;
};

export type ThermalTruss2dJobInput = {
  nodes: ThermalTruss2dNodeInput[];
  elements: ThermalTruss2dElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type TrussNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_x: boolean;
  fix_y: boolean;
  load_x: number;
  load_y: number;
};

export type TrussElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  area: number;
  youngs_modulus: number;
  material_id?: string;
};

export type Truss2dJobInput = {
  nodes: TrussNodeInput[];
  elements: TrussElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type Frame2dNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_x: boolean;
  fix_y: boolean;
  fix_rz: boolean;
  load_x: number;
  load_y: number;
  moment_z: number;
};

export type Frame2dElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  area: number;
  youngs_modulus: number;
  moment_of_inertia: number;
  section_modulus: number;
  material_id?: string;
};

export type Frame2dJobInput = {
  nodes: Frame2dNodeInput[];
  elements: Frame2dElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type ThermalFrame2dNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_x: boolean;
  fix_y: boolean;
  fix_rz: boolean;
  load_x: number;
  load_y: number;
  moment_z: number;
  temperature_delta: number;
};

export type ThermalFrame2dElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  area: number;
  youngs_modulus: number;
  moment_of_inertia: number;
  section_modulus: number;
  thermal_expansion: number;
  section_depth: number;
  temperature_gradient_y: number;
  material_id?: string;
};

export type ThermalFrame2dJobInput = {
  nodes: ThermalFrame2dNodeInput[];
  elements: ThermalFrame2dElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type Spring2dNodeInput = {
  id: string;
  x: number;
  y: number;
  fix_x: boolean;
  fix_y: boolean;
  load_x: number;
  load_y: number;
};

export type Spring2dElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  stiffness: number;
};

export type Spring2dJobInput = {
  nodes: Spring2dNodeInput[];
  elements: Spring2dElementInput[];
  project_id?: string;
  model_version_id?: string;
};

export type ThermalTruss2dResult = {
  max_displacement: number;
  max_stress: number;
  max_axial_force: number;
  max_temperature_delta: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; ux: number; uy: number; temperature_delta: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    length: number;
    average_temperature_delta: number;
    thermal_strain: number;
    mechanical_strain: number;
    total_strain: number;
    stress: number;
    axial_force: number;
  }>;
  input: ThermalTruss2dJobInput;
};

export type Truss2dResult = {
  max_displacement: number;
  max_stress: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; ux: number; uy: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    length: number;
    strain: number;
    stress: number;
    axial_force: number;
  }>;
  input: Truss2dJobInput;
};

export type Frame2dResult = {
  max_displacement: number;
  max_rotation: number;
  max_moment: number;
  max_stress: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; ux: number; uy: number; rz: number; displacement_magnitude: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    length: number;
    axial_force_i: number;
    shear_force_i: number;
    moment_i: number;
    axial_force_j: number;
    shear_force_j: number;
    moment_j: number;
    axial_stress: number;
    max_bending_stress: number;
    max_combined_stress: number;
  }>;
  input: Frame2dJobInput;
};

export type ThermalFrame2dResult = {
  max_displacement: number;
  max_rotation: number;
  max_moment: number;
  max_stress: number;
  max_axial_force: number;
  max_temperature_delta: number;
  max_temperature_gradient: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; ux: number; uy: number; rz: number; displacement_magnitude: number; temperature_delta: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    length: number;
    average_temperature_delta: number;
    thermal_strain: number;
    mechanical_strain: number;
    total_strain: number;
    temperature_gradient_y: number;
    thermal_curvature: number;
    axial_force_i: number;
    shear_force_i: number;
    moment_i: number;
    axial_force_j: number;
    shear_force_j: number;
    moment_j: number;
    axial_stress: number;
    max_bending_stress: number;
    max_combined_stress: number;
  }>;
  input: ThermalFrame2dJobInput;
};

export type Spring2dResult = {
  max_displacement: number;
  max_force: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; ux: number; uy: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    length: number;
    extension: number;
    force: number;
  }>;
  input: Spring2dJobInput;
};

export function resolveThermalTruss2dJobInput(
  input: ThermalTruss2dJobInput,
): Omit<ThermalTruss2dJobInput, "materials"> {
  return resolveMemberJobInput(input);
}

export function resolveTruss2dJobInput(input: Truss2dJobInput): Omit<Truss2dJobInput, "materials"> {
  return resolveMemberJobInput(input);
}

export function resolveFrame2dJobInput(input: Frame2dJobInput): Omit<Frame2dJobInput, "materials"> {
  return resolveMemberJobInput(input);
}

export function resolveThermalFrame2dJobInput(
  input: ThermalFrame2dJobInput,
): Omit<ThermalFrame2dJobInput, "materials"> {
  return resolveMemberJobInput(input);
}

export function resolveSpring2dJobInput(input: Spring2dJobInput): Spring2dJobInput {
  return resolvePlainMeshJobInput(input);
}

export const createThermalTruss2dJob = studySubmitter<ThermalTruss2dJobInput, ThermalTruss2dResult>("thermal_truss_2d");
export const createTruss2dJob = studySubmitter<Truss2dJobInput, Truss2dResult>("truss_2d");
export const createFrame2dJob = studySubmitter<Frame2dJobInput, Frame2dResult>("frame_2d");
export const createThermalFrame2dJob = studySubmitter<ThermalFrame2dJobInput, ThermalFrame2dResult>("thermal_frame_2d");
export const createSpring2dJob = studySubmitter<Spring2dJobInput, Spring2dResult>("spring_2d");
