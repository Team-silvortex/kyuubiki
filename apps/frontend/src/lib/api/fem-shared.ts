import type { DurableDirectRecoveryHandle } from "./study-types";
import type { JobStatusDetail, WorkflowRunStatus } from "./job-status.ts";

export type ModelMaterial = {
  id: string;
  name: string;
  youngs_modulus: number;
  poisson_ratio?: number | null;
};

export type JobState = {
  // Local direct-run observation only, never an Orchestra cancellation target.
  direct_execution?: DurableDirectRecoveryHandle;
  job_id: string;
  status: WorkflowRunStatus;
  status_detail?: JobStatusDetail | null;
  worker_id: string | null;
  model_version_id?: string | null;
  message?: string | null;
  progress: number;
  residual?: number | null;
  iteration?: number | null;
  has_result?: boolean;
  project_id?: string;
  simulation_case_id?: string;
  created_at?: string;
  updated_at?: string;
};

export type JobEnvelope<TResult = unknown> = {
  job: JobState;
  result?: TResult;
};

export type JobResultRecord<TResult = unknown> = {
  job_id: string;
  status?: string;
  worker_id?: string | null;
  result: TResult;
};

export type JobHistoryPayload = {
  jobs: JobState[];
};

export function resolveMaterialLookup(materials: ModelMaterial[] | undefined) {
  return new Map((materials ?? []).map((material) => [material.id, material]));
}

// Solver requests and post-restart comparisons must resolve linked materials
// identically. An unreferenced palette entry is not part of the physical input.
export function resolveMemberJobInput<N extends object[], E extends { material_id?: string; youngs_modulus: number }>(
  input: { nodes: N; elements: E[]; materials?: ModelMaterial[]; project_id?: string; model_version_id?: string },
) {
  const materials = resolveMaterialLookup(input.materials);
  return {
    nodes: input.nodes,
    elements: input.elements.map(({ material_id, ...element }) => ({
      ...element,
      youngs_modulus: material_id ? materials.get(material_id)?.youngs_modulus ?? element.youngs_modulus : element.youngs_modulus,
    })),
    ...(input.project_id ? { project_id: input.project_id } : {}),
    ...(input.model_version_id ? { model_version_id: input.model_version_id } : {}),
  };
}
