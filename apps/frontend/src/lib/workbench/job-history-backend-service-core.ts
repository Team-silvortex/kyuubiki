"use client";

import type { JobEnvelope, JobHistoryPayload, JobState } from "@/lib/api/fem-shared";
import { isWorkflowJobStatusContractValid } from "@/lib/api/job-status";

export function readWorkbenchJobHistory(payload: unknown): JobState[] {
  const jobs = (payload as JobHistoryPayload | null)?.jobs;
  if (!Array.isArray(jobs)) throw new Error("JOB_HISTORY_INVALID: expected a job list.");
  const ids = new Set<string>();
  for (const job of jobs) {
    if (!job || typeof job.job_id !== "string" || !job.job_id.trim() || ids.has(job.job_id) ||
      !isWorkflowJobStatusContractValid({ status: job.status, progress: job.progress, statusDetail: job.status_detail })) {
      throw new Error("JOB_HISTORY_INVALID: invalid or duplicate job record.");
    }
    ids.add(job.job_id);
  }
  return jobs;
}

export type WorkbenchJobHistoryBackendTransport = {
  cancelJob(jobId: string): Promise<JobEnvelope>;
  fetchJobHistory(): Promise<JobHistoryPayload>;
};

export type WorkbenchJobHistoryBackendService = {
  cancelJob(jobId: string): Promise<JobEnvelope>;
  fetchHistory(): Promise<JobHistoryPayload>;
};

export function createJobHistoryBackendService(
  transport: WorkbenchJobHistoryBackendTransport,
): WorkbenchJobHistoryBackendService {
  return {
    cancelJob: transport.cancelJob,
    fetchHistory: transport.fetchJobHistory,
  };
}
