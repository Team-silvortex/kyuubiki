"use client";

import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction, type TransitionStartFunction } from "react";
import type { JobEnvelope, JobState } from "@/lib/api/fem-shared";
import { readWorkbenchJobHistory } from "@/lib/workbench/job-history-backend-service-core";
import { normalizeWorkbenchRequestError } from "@/lib/api/request-errors";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { workbenchDurableDirectRunService, type DurableDirectRunService } from "@/lib/workbench/durable-direct-run";
import { workbenchAdminRecordSources } from "./workbench-admin-record-source";
import { readWorkbenchCancellationReceipt } from "./workbench-job-cancellation-receipt";
import type { WorkbenchFeedback } from "./workbench-feedback";
import {
  clearWorkbenchRuntimeRecoveryIssue, upsertWorkbenchRuntimeRecoveryIssue,
  type WorkbenchRuntimeRecoveryState,
} from "./workbench-runtime-recovery";
import {
  workbenchJobHistoryBackendService,
} from "@/lib/workbench/job-history-backend-service";
import type {
  WorkbenchJobHistoryBackendService,
} from "@/lib/workbench/job-history-backend-service-core";
import {
  runWorkbenchTransitionOperation,
  workbenchOperationFailure,
  type WorkbenchOperationResult,
} from "@/lib/workbench/operation-result";

type JobHistoryControllerLabels = {
  jobCancelled: string;
  initialFailed: string;
  requestTimedOut: string;
};

type UseWorkbenchJobHistoryControllerArgs = {
  feedback: WorkbenchFeedback;
  labels: JobHistoryControllerLabels;
  historyScopeLabel: string;
  job: JobEnvelope["job"] | null;
  jobHistoryBackendService?: WorkbenchJobHistoryBackendService;
  jobIsActive: boolean;
  jobPollTokenRef: MutableRefObject<number>;
  setJob: Dispatch<SetStateAction<JobEnvelope["job"] | null>>;
  setMessage: Dispatch<SetStateAction<string>>;
  setResult: (value: null) => void;
  setRuntimeRecovery: Dispatch<SetStateAction<WorkbenchRuntimeRecoveryState>>;
  startTransition: TransitionStartFunction;
};

type CancelWorkbenchJobArgs = {
  feedback?: WorkbenchFeedback;
  directExecution?: JobState["direct_execution"];
  durableDirectService?: DurableDirectRunService;
  jobId: string;
  jobHistoryBackendService: WorkbenchJobHistoryBackendService;
  jobPollTokenRef: MutableRefObject<number>;
  labels: JobHistoryControllerLabels;
  refreshJobHistory: () => Promise<void>;
  setJob: Dispatch<SetStateAction<JobEnvelope["job"] | null>>;
  setMessage: Dispatch<SetStateAction<string>>;
  setResult: (value: null) => void;
};

export type WorkbenchCancellationResult = WorkbenchOperationResult<{ jobId: string; contextChanged?: boolean }>;

export function removeConfirmedWorkbenchJobRecord(jobId: string, deps: {
  jobHistoryRefreshSeqRef: { current: number };
  setJobHistory: Dispatch<SetStateAction<JobState[]>>;
  setSelectedAdminJobId: Dispatch<SetStateAction<string | null>>;
}) {
  // Reads started before confirmation cannot resurrect a deleted record.
  deps.jobHistoryRefreshSeqRef.current += 1;
  deps.setJobHistory((current) => workbenchAdminRecordSources.filter(current, (entry) => entry.job_id !== jobId));
  deps.setSelectedAdminJobId((current) => current === jobId ? null : current);
}

export { readWorkbenchJobHistory };
export async function cancelWorkbenchJob({
  feedback,
  directExecution,
  durableDirectService = workbenchDurableDirectRunService,
  jobId,
  jobHistoryBackendService,
  jobPollTokenRef,
  labels,
  refreshJobHistory,
  setJob,
  setMessage,
  setResult,
}: CancelWorkbenchJobArgs): Promise<WorkbenchCancellationResult> {
  let observation = jobPollTokenRef.current;
  const ownsFeedback = feedback?.begin() ?? (() => true);
  try {
    if (directExecution || jobId.startsWith("direct-durable-")) {
      if (!directExecution || jobId !== `direct-durable-${directExecution.execution_id}`) throw new Error("Direct execution cancellation requires its original handle.");
      const receipt = await durableDirectService.cancel(directExecution);
      if (observation === jobPollTokenRef.current && ownsFeedback()) setMessage(`direct:cancel_${receipt.status}: ${directExecution.execution_id}. Inspect again to confirm the terminal outcome.`);
      // A registered request is not a terminal receipt: keep observing, do not clear the result or advance the poll token.
      return { ok: true, jobId, ...(observation !== jobPollTokenRef.current ? { contextChanged: true } : {}) };
    }
    const cancelledJob = readWorkbenchCancellationReceipt(await jobHistoryBackendService.cancelJob(jobId), jobId);
    if (observation === jobPollTokenRef.current) {
      observation = ++jobPollTokenRef.current;
      setJob(cancelledJob);
      setResult(null);
      if (ownsFeedback()) setMessage(labels.jobCancelled);
    }
  } catch (error) {
    const message = error instanceof Error
      ? error.message.startsWith("request timed out:")
        ? labels.requestTimedOut
        : error.message
      : labels.initialFailed;
    // A terminal receipt can arrive without changing the polling epoch. Its feedback wins.
    if (observation === jobPollTokenRef.current && ownsFeedback()) setMessage(message);
    return workbenchOperationFailure(new Error(message), labels.initialFailed);
  }
  // A read failure cannot turn a confirmed backend write into a failed cancellation.
  try { await refreshJobHistory(); } catch { /* The refresh controller owns recovery feedback. */ }
  return { ok: true, jobId, ...(observation !== jobPollTokenRef.current ? { contextChanged: true } : {}) };
}

export type HistoryReadState = "reading" | "ready" | "failed";

export function useWorkbenchJobHistoryController({
  feedback,
  labels,
  historyScopeLabel,
  job,
  jobHistoryBackendService = workbenchJobHistoryBackendService,
  jobIsActive,
  jobPollTokenRef,
  setJob,
  setMessage,
  setResult,
  setRuntimeRecovery,
  startTransition,
}: UseWorkbenchJobHistoryControllerArgs) {
  const [jobHistory, setJobHistory] = useState<JobState[]>([]);
  const [historyRead, setHistoryRead] = useState<HistoryReadState>("reading");
  const [selectedAdminJobId, setSelectedAdminJobId] = useState<string | null>(null);
  const jobHistoryRefreshSeqRef = useRef(0);
  const pendingCancellations = useRef(new Map<string, Promise<WorkbenchCancellationResult>>());

  const removeConfirmedJobRecord = useCallback((jobId: string) => {
    removeConfirmedWorkbenchJobRecord(jobId, { jobHistoryRefreshSeqRef, setJobHistory, setSelectedAdminJobId });
    setHistoryRead(state => state === "reading" ? "failed" : state);
  }, []);

  const refreshJobHistory = useCallback(async () => {
    const refreshSeq = ++jobHistoryRefreshSeqRef.current;
    setHistoryRead("reading");
    const ownsAuthority = captureWorkbenchApiAuthority("/api/v1/jobs");
    const canPublish = () => {
      if (refreshSeq !== jobHistoryRefreshSeqRef.current) return false;
      if (ownsAuthority()) return true;
      // No newer request owns the panel. Drop the old reply but allow a fresh read.
      setHistoryRead("failed");
      return false;
    };

    try {
      const payload = await jobHistoryBackendService.fetchHistory();
      if (!canPublish()) return;
      const jobs = readWorkbenchJobHistory(payload);
      workbenchAdminRecordSources.mark(jobs);
      setJobHistory(jobs);
      setHistoryRead("ready");
      setSelectedAdminJobId((current) =>
        current && jobs.some((entry) => entry.job_id === current) ? current : jobs[0]?.job_id ?? null,
      );
      setRuntimeRecovery((current) => clearWorkbenchRuntimeRecoveryIssue(current, "job_history"));
    } catch (error) {
      if (!canPublish()) return;
      setHistoryRead("failed");
      setRuntimeRecovery((current) => upsertWorkbenchRuntimeRecoveryIssue({
        current, channel: "job_history", scopeLabel: historyScopeLabel,
        error: normalizeWorkbenchRequestError(error, "/api/v1/jobs"),
      }));
    }
  }, [jobHistoryBackendService, historyScopeLabel, setRuntimeRecovery]);

  const cancelCurrentJob = useCallback((): Promise<WorkbenchCancellationResult> => {
    // The receipt remains in flight through refresh, even after the job becomes terminal.
    const pending = job?.job_id ? pendingCancellations.current.get(job.job_id) : undefined;
    if (pending) return pending;
    if (!job?.job_id || !jobIsActive) {
      return Promise.resolve(workbenchOperationFailure(
        new Error("No active job is available to cancel."),
        labels.initialFailed,
      ));
    }
    const jobId = job.job_id;

    const operation = runWorkbenchTransitionOperation(startTransition, () => cancelWorkbenchJob({
      feedback,
      jobId,
      directExecution: job?.direct_execution,
      jobHistoryBackendService,
      jobPollTokenRef,
      labels,
      refreshJobHistory,
      setJob,
      setMessage,
      setResult,
    }));
    pendingCancellations.current.set(jobId, operation);
    const release = () => { pendingCancellations.current.delete(jobId); };
    void operation.then(release, release);
    return operation;
  }, [
    feedback,
    job,
    jobHistoryBackendService,
    jobIsActive,
    jobPollTokenRef,
    labels.initialFailed,
    labels.jobCancelled,
    labels.requestTimedOut,
    refreshJobHistory,
    setJob,
    setMessage,
    setResult,
    startTransition,
  ]);

  return {
    jobHistory,
    historyRead,
    setJobHistory,
    fetchJobHistory: jobHistoryBackendService.fetchHistory,
    selectedAdminJobId,
    setSelectedAdminJobId,
    refreshJobHistory,
    removeConfirmedJobRecord,
    cancelCurrentJob,
  };
}
