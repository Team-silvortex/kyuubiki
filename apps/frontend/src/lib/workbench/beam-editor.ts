import type { JobEnvelope, JobState } from "../api/fem-shared";
import type { Beam1dJobInput } from "../api/fem-1d";
import type { ModelEnvelope, ModelVersionRecord } from "../api/project-types";
import { beamMeasurements, type RectangularBeam } from "../models/beam-authoring.ts";

export type BeamRestartIO = {
  fetchModel(id: string): Promise<ModelEnvelope>;
  fetchJob(id: string): Promise<JobEnvelope>;
  openVersion(id: string, validate: (v: ModelVersionRecord) => void, scope: {
    isCurrent(): boolean; ownsFeedback(): boolean; onApplied(): void;
  }): Promise<{ ok: boolean }>;
  showResult(job: JobState, result: unknown, modelName: string): void;
};
export type BeamEditor = {
  beam?: Beam1dJobInput; job: JobState | null; result: unknown; history: readonly unknown[];
  restart?: BeamRestartIO;
};

export function beamResultReceipt(projectId: string, modelId: string, versionId: string,
  beam: RectangularBeam, { job, result }: JobEnvelope) {
  if (!job || !job.job_id || !job.worker_id || job.status !== "completed" ||
      job.project_id !== projectId || job.model_version_id !== versionId) throw Error("beam:job_version_mismatch");
  return JSON.stringify({ step: "result", status: "completed", projectId, modelId, versionId,
    beam, jobId: job.job_id, workerId: job.worker_id, ...beamMeasurements(beam, result) });
}
