import { studySubmitter } from "./fem-submit.ts";
import type { ModelMaterial } from "./fem-shared.ts";
import { resolveMemberJobInput, resolvePlainMeshJobInput } from "./fem-shared.ts";

export type Truss3dNodeInput = {
  id: string;
  x: number;
  y: number;
  z: number;
  fix_x: boolean;
  fix_y: boolean;
  fix_z: boolean;
  load_x: number;
  load_y: number;
  load_z: number;
};

export type Truss3dElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  area: number;
  youngs_modulus: number;
  material_id?: string;
};

export type Truss3dJobInput = {
  nodes: Truss3dNodeInput[];
  elements: Truss3dElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type ThermalTruss3dNodeInput = {
  id: string;
  x: number;
  y: number;
  z: number;
  fix_x: boolean;
  fix_y: boolean;
  fix_z: boolean;
  load_x: number;
  load_y: number;
  load_z: number;
  temperature_delta: number;
};

export type ThermalTruss3dElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  area: number;
  youngs_modulus: number;
  thermal_expansion: number;
  material_id?: string;
};

export type ThermalTruss3dJobInput = {
  nodes: ThermalTruss3dNodeInput[];
  elements: ThermalTruss3dElementInput[];
  materials?: ModelMaterial[];
  project_id?: string;
  model_version_id?: string;
};

export type Spring3dNodeInput = {
  id: string;
  x: number;
  y: number;
  z: number;
  fix_x: boolean;
  fix_y: boolean;
  fix_z: boolean;
  load_x: number;
  load_y: number;
  load_z: number;
};

export type Spring3dElementInput = {
  id: string;
  node_i: number;
  node_j: number;
  stiffness: number;
};

export type Spring3dJobInput = {
  nodes: Spring3dNodeInput[];
  elements: Spring3dElementInput[];
  project_id?: string;
  model_version_id?: string;
};

export type Truss3dResult = {
  max_displacement: number;
  max_stress: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; z: number; ux: number; uy: number; uz: number }>;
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
  input: Truss3dJobInput;
};

export type ThermalTruss3dResult = {
  max_displacement: number;
  max_stress: number;
  max_axial_force: number;
  max_temperature_delta: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; z: number; ux: number; uy: number; uz: number; temperature_delta: number }>;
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
  input: ThermalTruss3dJobInput;
};

export type Spring3dResult = {
  max_displacement: number;
  max_force: number;
  nodes: Array<{ index: number; id: string; x: number; y: number; z: number; ux: number; uy: number; uz: number }>;
  elements: Array<{
    index: number;
    id: string;
    node_i: number;
    node_j: number;
    length: number;
    extension: number;
    force: number;
  }>;
  input: Spring3dJobInput;
};

export function resolveTruss3dJobInput(input: Truss3dJobInput): Omit<Truss3dJobInput, "materials"> {
  return resolveMemberJobInput(input);
}

export function resolveThermalTruss3dJobInput(
  input: ThermalTruss3dJobInput,
): Omit<ThermalTruss3dJobInput, "materials"> {
  return resolveMemberJobInput(input);
}

export function resolveSpring3dJobInput(input: Spring3dJobInput): Spring3dJobInput {
  return resolvePlainMeshJobInput(input);
}

export const createTruss3dJob = studySubmitter<Truss3dJobInput, Truss3dResult>("truss_3d");
export const createThermalTruss3dJob = studySubmitter<ThermalTruss3dJobInput, ThermalTruss3dResult>("thermal_truss_3d");
export const createSpring3dJob = studySubmitter<Spring3dJobInput, Spring3dResult>("spring_3d");
