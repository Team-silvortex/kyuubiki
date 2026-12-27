import { surfaceInputResolvers } from "./fem-2d-surface-input.ts";
import { resolveMemberJobInput, resolvePlainMeshJobInput } from "./fem-shared.ts";
import type { StudyKind } from "./study-types.ts";

export type AxialBarJobInput = {
  length: number;
  area: number;
  elements: number;
  tip_force: number;
  youngs_modulus_gpa: number;
  project_id?: string;
  model_version_id?: string;
};

type AxialBarSolverInput = Omit<AxialBarJobInput, "youngs_modulus_gpa"> & { youngs_modulus: number };

export function resolveAxialBarJobInput(input: AxialBarJobInput | AxialBarSolverInput) {
  // Durable execution snapshots an input before reservation and checks it again
  // for transport. An already normalized value is in Pa and must not be scaled.
  const fromEditor = "youngs_modulus_gpa" in input;
  if (fromEditor === ("youngs_modulus" in input)) {
    throw new Error("Expected exactly one of youngs_modulus_gpa or youngs_modulus");
  }
  const modulus = fromEditor ? input.youngs_modulus_gpa : input.youngs_modulus;
  if (!Number.isFinite(modulus) || modulus <= 0) throw new Error("Expected a positive finite youngs_modulus");
  const pascals = fromEditor ? modulus * 1e9 : modulus;
  if (!Number.isFinite(pascals)) throw new Error("youngs_modulus exceeds the supported Pa range");
  return {
    length: input.length,
    area: input.area,
    elements: input.elements,
    tip_force: input.tip_force,
    youngs_modulus: pascals,
  };
}

// Wire projection is independent of project ownership, request routing and
// editor state. A new editor kind must explicitly choose a projection.
type MeshKind = Exclude<StudyKind, "axial_bar_1d">;
const meshInputs = {
  ...surfaceInputResolvers,
  heat_bar_1d: resolvePlainMeshJobInput,
  thermal_bar_1d: resolvePlainMeshJobInput,
  spring_1d: resolvePlainMeshJobInput,
  spring_2d: resolvePlainMeshJobInput,
  spring_3d: resolvePlainMeshJobInput,
  torsion_1d: resolvePlainMeshJobInput,
  beam_1d: resolveMemberJobInput,
  thermal_beam_1d: resolveMemberJobInput,
  frame_2d: resolveMemberJobInput,
  thermal_frame_2d: resolveMemberJobInput,
  truss_2d: resolveMemberJobInput,
  thermal_truss_2d: resolveMemberJobInput,
  truss_3d: resolveMemberJobInput,
  thermal_truss_3d: resolveMemberJobInput,
} satisfies Record<MeshKind, (model: never) => object>;

export type StudyMesh<K extends MeshKind = MeshKind> = Parameters<(typeof meshInputs)[K]>[0];

export function resolveStudyMesh<K extends MeshKind>(kind: K, model: StudyMesh<NoInfer<K>>) {
  if (!Object.hasOwn(meshInputs, kind)) throw new Error("Unsupported study: " + kind);
  const resolve = meshInputs[kind] as (source: StudyMesh<K>) => ReturnType<(typeof meshInputs)[K]>;
  return resolve(model);
}
