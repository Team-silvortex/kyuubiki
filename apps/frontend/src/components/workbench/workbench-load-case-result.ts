import { resolveBeam1dJobInput, type Beam1dJobInput } from "@/lib/api/fem-1d";
import { resolveFrame2dJobInput, resolveTruss2dJobInput } from "@/lib/api/fem-2d-line";
import { resolveTruss3dJobInput, type Truss3dJobInput } from "@/lib/api/fem-3d";
import type { Frame2dJobInput } from "@/lib/api/fem-2d-line";
import type { BatchModel } from "@/lib/workbench/model-batch-selection";
import type { LoadCaseModel, LoadStudy } from "@/lib/workbench/load-cases";
import { packCaseFields, sameCaseNumber } from "@/lib/workbench/load-case-fields";
import { resolveHistoryResultStudyKind } from "./workbench-history-result-kind";

function equals(a: unknown, b: unknown) {
  return a === b || (typeof a === "number" && typeof b === "number" && sameCaseNumber(a, b));
}

function matches(expected: readonly { id: string }[], input: Record<string, unknown>[], results: { id: string }[]) {
  return input.length === expected.length && results.length === expected.length &&
    expected.every((item, i) => item.id === results[i]?.id &&
      Object.entries(item).every(([key, value]) => equals(value, input[i]?.[key])));
}

// Topology alone cannot distinguish two runs of the same model. Check the echoed
// restraints, forces and resolved physical properties before attributing peaks.
export function loadCaseResult(kind: LoadStudy, model: LoadCaseModel, jobId: string, value: unknown) {
  if (resolveHistoryResultStudyKind(value) !== kind) throw new Error("load_case:wrong_study");
  const result = value as { max_displacement: number; max_stress: number;
    nodes: { id: string }[]; elements: { id: string }[];
    input: { nodes: Record<string, unknown>[]; elements: Record<string, unknown>[] } };
  const expected = kind === "beam_1d" ? resolveBeam1dJobInput(model as Beam1dJobInput) :
    kind === "frame_2d" ? resolveFrame2dJobInput(model as Frame2dJobInput) :
    kind === "truss_3d" ? resolveTruss3dJobInput(model as Truss3dJobInput) : resolveTruss2dJobInput(model as BatchModel);
  if (!matches(expected.nodes, result.input.nodes, result.nodes) ||
      !matches(expected.elements, result.input.elements, result.elements)) {
    throw new Error("load_case:result_mismatch:" + jobId);
  }
  return { jobId, displacement: result.max_displacement, stress: result.max_stress,
    readFields: (budget: number) => packCaseFields(kind, model, result, budget) };
}
