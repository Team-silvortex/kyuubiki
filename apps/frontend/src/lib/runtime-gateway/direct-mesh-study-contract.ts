import { studyBinding, type StudyKind as DirectMeshStudyKind } from "../api/study-types.ts";
import { resolveAxialBarJobInput, resolveStudyMesh, type StudyMesh } from "../api/fem-study-input.ts";

export type { DirectMeshStudyKind };

export type DirectMeshSolveBody = {
  endpoints?: string[];
  selection_mode?: "first_reachable" | "healthiest";
  study_kind: DirectMeshStudyKind;
  input: Record<string, unknown>;
};

export type DirectMeshSolveRpcMethod = ReturnType<typeof studyBinding>["method"];

export function directMeshMethodForStudyKind(kind: DirectMeshStudyKind): DirectMeshSolveRpcMethod {
  return studyBinding(kind).method;
}

export function normalizeDirectMeshStudyInput(kind: DirectMeshStudyKind, input: Record<string, unknown>) {
  assertDirectMeshStudyInput(kind, input);
  if (kind === "axial_bar_1d") {
    return resolveAxialBarJobInput(input as Parameters<typeof resolveAxialBarJobInput>[0]);
  }
  return resolveStudyMesh(kind, input as StudyMesh);
}

function assertDirectMeshStudyInput(kind: DirectMeshStudyKind, input: Record<string, unknown>) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`direct mesh ${kind} input must be an object`);
  }
  if (kind === "axial_bar_1d") return;
  for (const field of ["nodes", "elements"] as const) {
    if (!Array.isArray(input[field])) {
      throw new Error(`direct mesh ${kind} input field ${field} must be an array`);
    }
  }
}
