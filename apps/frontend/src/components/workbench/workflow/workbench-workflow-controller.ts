"use client";

import { createWorkflowSession } from "./workspace";
import type { WorkbenchProjectContext } from "@/lib/workbench/project-context";

import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { observeWorkflow, type WorkbenchStudyObserver } from "@/lib/workbench/study-observation";
import type { WorkbenchAlertItem } from "@/components/workbench/workbench-alert-state";
import { dismissWorkbenchAlert, upsertWorkbenchAlert } from "@/components/workbench/workbench-alert-state";
import {
  isWorkflowJobStatusContractValid,
  normalizeWorkflowRunProgress,
  resolveWorkflowRunPollDisposition,
} from "@/lib/api/job-status";
import type { JobEnvelope } from "@/lib/api/fem-shared";
import type {
  WorkflowCatalogEntry,
  WorkflowGraphDefinition,
  WorkflowGraphJobResult,
  WorkflowOperatorDescriptor,
  WorkflowOperatorModuleSummary,
} from "@/lib/api/workflow-types";
import type { WorkflowRunRecord, WorkflowSurfaceTab } from "@/components/workbench/workflow/workbench-workflow-types";
import { builtInWorkflowSampleInputArtifacts } from "@/components/workbench/workflow/workbench-workflow-sample-inputs";
import {
  buildStoredLocalWorkflowCatalogEntries,
  findStoredLocalWorkflow,
  subscribeLocalWorkflowChanges,
} from "@/components/workbench/workflow/workbench-workflow-local-storage";
import { parseWorkflowInputArtifactTexts } from "@/components/workbench/workflow/workbench-workflow-input-artifacts";
import { summarizeWorkflowRunTrace } from "@/components/workbench/workflow/workbench-workflow-run-trace-summary";
import { summarizeWorkflowResultArtifacts } from "@/components/workbench/workflow/workbench-workflow-summary-contract";
import {
  clearWorkbenchRuntimeRecoveryIssue,
  upsertWorkbenchRuntimeRecoveryIssue,
  type WorkbenchRuntimeRecoveryState,
} from "@/components/workbench/workbench-runtime-recovery";
import { normalizeWorkbenchRequestError } from "@/lib/api/request-errors";
import {
  orchestratedWorkflowBackendService,
  type WorkbenchWorkflowBackendService,
} from "@/lib/workbench/workflow-backend-service";

type WorkflowControllerLabels = {
  workflowCatalogLoaded: string;
  workflowCatalogUnsupported: string;
  workflowCatalogQueued: string;
  workflowCatalogCompleted: string;
  workflowCatalogFailed: string;
  initialFailed: string;
  pollingDetached: string;
};

type UseWorkbenchWorkflowControllerArgs = {
  projectContext: WorkbenchProjectContext;
  labels: WorkflowControllerLabels;
  jobPollTokenRef: WorkbenchStudyObserver;
  refreshJobHistory: () => Promise<void>;
  setRuntimeRecovery: Dispatch<SetStateAction<WorkbenchRuntimeRecoveryState>>;
  setJob: Dispatch<SetStateAction<JobEnvelope["job"] | null>>;
  setMessage: Dispatch<SetStateAction<string>>;
  setSystemAlerts: Dispatch<SetStateAction<WorkbenchAlertItem[]>>;
  openWorkflowRunsSurface: (workflowId: string) => void;
  workflowBackendService?: WorkbenchWorkflowBackendService;
};

export function isWorkflowGraphResult(value: unknown): value is WorkflowGraphJobResult {
  return (
    typeof value === "object" &&
    value !== null &&
    "workflow_id" in value &&
    "completed_nodes" in value &&
    "artifacts" in value
  );
}

export function summarizeWorkflowArtifacts(result: WorkflowGraphJobResult): string | null {
  return summarizeWorkflowResultArtifacts(result);
}

export function upsertWorkflowRunRecord(current: WorkflowRunRecord[], next: WorkflowRunRecord): WorkflowRunRecord[] {
  const withoutMatch = current.filter((entry) => entry.jobId !== next.jobId);
  return [next, ...withoutMatch].slice(0, 12);
}

export function useWorkbenchWorkflowController({
  projectContext,
  labels,
  jobPollTokenRef,
  refreshJobHistory,
  setRuntimeRecovery,
  setJob,
  setMessage,
  setSystemAlerts,
  openWorkflowRunsSurface,
  workflowBackendService = orchestratedWorkflowBackendService,
}: UseWorkbenchWorkflowControllerArgs) {
  const newSession = () => createWorkflowSession(() => {
    const project = projectContext.captureBinding(), target = jobPollTokenRef.captureBinding();
    return () => project() && target();
  });
  const [workflowSession, setWorkflowSession] = useState(newSession);
  const { journal: workflowJournal } = workflowSession;
  const [workflowCatalog, setWorkflowCatalog] = useState<WorkflowCatalogEntry[]>([]);
  useEffect(() => subscribeLocalWorkflowChanges((entries) => {
    const changed = new Map(entries.map((entry) => [entry.id, entry]));
    setWorkflowCatalog((items) => items.map((item) => item.local ? changed.get(item.id) ?? item : item));
  }), []);
  const [workflowOperatorDescriptors, setWorkflowOperatorDescriptors] = useState<WorkflowOperatorDescriptor[]>([]);
  const [workflowOperatorModules, setWorkflowOperatorModules] = useState<WorkflowOperatorModuleSummary[]>([]);
  const [workflowCatalogBusy, setWorkflowCatalogBusy] = useState(false);
  const [workflowPanelTab, setWorkflowPanelTab] = useState<WorkflowSurfaceTab>("overview");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRunRecord[]>([]);

  const refreshWorkflowCatalog = useCallback(async () => {
    setWorkflowCatalogBusy(true);

    try {
      const [payload, operatorPayload] = await Promise.all([
        workflowBackendService.fetchCatalog(),
        workflowBackendService.fetchOperators().catch(() => ({
          modules: [] as WorkflowOperatorModuleSummary[],
          operators: [] as WorkflowOperatorDescriptor[],
        })),
      ]);
      const localEntries = buildStoredLocalWorkflowCatalogEntries();
      setWorkflowOperatorDescriptors(operatorPayload.operators ?? []);
      setWorkflowOperatorModules(operatorPayload.modules ?? []);
      setWorkflowCatalog([...localEntries, ...payload.workflows]);
      setSelectedWorkflowId((current) =>
        current && [...localEntries, ...payload.workflows].some((entry) => entry.id === current)
          ? current
          : [...localEntries, ...payload.workflows][0]?.id ?? null,
      );
      dismissWorkbenchAlert(setSystemAlerts, "workflow-catalog-error");
      setRuntimeRecovery((current) => clearWorkbenchRuntimeRecoveryIssue(current, "workflow_catalog"));
      setMessage(labels.workflowCatalogLoaded);
    } catch (error) {
      const message = error instanceof Error ? error.message : labels.initialFailed;
      upsertWorkbenchAlert(setSystemAlerts, {
        id: "workflow-catalog-error",
        message,
        tone: "error",
      });
      setRuntimeRecovery((current) =>
        upsertWorkbenchRuntimeRecoveryIssue({
          channel: "workflow_catalog",
          current,
          error: normalizeWorkbenchRequestError(error, "Workflow catalog"),
          scopeLabel: "Workflow catalog",
        }),
      );
      setMessage(message);
    } finally {
      setWorkflowCatalogBusy(false);
    }
  }, [labels.initialFailed, labels.workflowCatalogLoaded, setMessage, setSystemAlerts, workflowBackendService]);

  const runWorkflowJob = useCallback(async (params: {
    sourceWorkflowId: string;
    displayWorkflowId: string;
    graph?: WorkflowGraphDefinition;
    inputArtifacts?: Record<string, unknown>;
    onSubmitted?: (jobId: string) => void;
  }) => {
    const observation = observeWorkflow(jobPollTokenRef, workflowJournal.capture(), !!params.onSubmitted);
    if (!observation.tracking()) return;
    const inputArtifacts =
      params.inputArtifacts ?? builtInWorkflowSampleInputArtifacts(params.sourceWorkflowId);
    if (!inputArtifacts) {
      upsertWorkbenchAlert(setSystemAlerts, {
        id: "workflow-run-error",
        message: labels.workflowCatalogUnsupported,
        tone: "warning",
      });
      setMessage(labels.workflowCatalogUnsupported);
      return;
    }

    setWorkflowCatalogBusy(true);

    try {
      dismissWorkbenchAlert(setSystemAlerts, "workflow-run-error");
      const payload = await workflowBackendService.submitWorkflow({
        graph: params.graph,
        inputArtifacts,
        workflowId: params.sourceWorkflowId,
      });
      if (!observation.tracking()) return;
      const activeJobId = payload.job.job_id;
      if (typeof activeJobId !== "string" || !activeJobId.trim()) throw Error(labels.workflowCatalogFailed);
      const initialStatusContractValid = isWorkflowJobStatusContractValid({
        status: payload.job.status,
        progress: payload.job.progress,
        statusDetail: payload.job.status_detail,
      });
      if (params.onSubmitted) params.onSubmitted(activeJobId);
      else if (observation.claimDisplay()) {
        setWorkflowPanelTab("runs");
        openWorkflowRunsSurface(params.displayWorkflowId);
        setJob(payload.job);
      }
      setWorkflowRuns((current) =>
        upsertWorkflowRunRecord(current, {
          jobId: activeJobId,
          workflowId: params.displayWorkflowId,
          status: payload.job.status,
          statusDetail: payload.job.status_detail ?? null,
          progress: normalizeWorkflowRunProgress(payload.job.progress),
          pollingState: initialStatusContractValid ? "attached" : "detached",
          currentNode: payload.job.message ?? null,
          updatedAt: payload.job.updated_at ?? null,
        }),
      );
      await refreshJobHistory();
      if (!observation.tracking()) return;
      if (!initialStatusContractValid) {
        if (!observation.ownsFeedback()) return;
        upsertWorkbenchAlert(setSystemAlerts, {
          id: "workflow-run-error",
          message: `${labels.workflowCatalogFailed}: ${String(payload.job.status)}`,
          tone: "error",
        });
        setMessage(labels.workflowCatalogFailed);
        return;
      }
      if (observation.ownsFeedback()) setMessage(`${labels.workflowCatalogQueued}: ${params.displayWorkflowId}`);

      for (let attempt = 0; attempt < 80; attempt += 1) {
        if (!observation.tracking()) return;

        const next = await workflowBackendService.fetchJob<WorkflowGraphJobResult>(payload.job.job_id);
        if (!observation.tracking()) return;
        if (next.job.job_id !== activeJobId ||
            (params.onSubmitted && next.result && next.result.workflow_id !== params.graph?.id)) {
          setWorkflowRuns(current => current.map(run => run.jobId === activeJobId
            ? { ...run, pollingState: "detached" } : run));
          throw Error(labels.pollingDetached);
        }
        const workflowResult = next.result && isWorkflowGraphResult(next.result) ? next.result : null;
        const statusContractValid = isWorkflowJobStatusContractValid({
          status: next.job.status,
          progress: next.job.progress,
          statusDetail: next.job.status_detail,
        });
        const pollDisposition = statusContractValid
          ? resolveWorkflowRunPollDisposition(next.job.status, next.job.status_detail, Boolean(workflowResult))
          : "invalid";

        if (!params.onSubmitted) setJob(next.job);
        setWorkflowRuns((current) =>
          upsertWorkflowRunRecord(current, {
            jobId: next.job.job_id,
            workflowId: params.displayWorkflowId,
            status: next.job.status,
            statusDetail: next.job.status_detail ?? null,
            progress: normalizeWorkflowRunProgress(next.job.progress),
            pollingState: statusContractValid ? "attached" : "detached",
            currentNode:
              workflowResult?.current_node ??
              next.job.message ??
              null,
            summary: workflowResult ? summarizeWorkflowArtifacts(workflowResult) : null,
            skippedNodes: workflowResult?.skipped_nodes ?? [],
            branchDecisions: workflowResult?.branch_decisions ?? [],
            nodeRuns: workflowResult?.node_runs ?? [],
            artifactLineage: workflowResult?.artifact_lineage ?? [],
            result: workflowResult ?? undefined,
            traceSummary: workflowResult ? summarizeWorkflowRunTrace(workflowResult) : undefined,
            updatedAt: next.job.updated_at ?? null,
          }),
        );

        if (pollDisposition === "invalid") {
          await refreshJobHistory();
          if (!observation.ownsFeedback()) return;
          upsertWorkbenchAlert(setSystemAlerts, {
            id: "workflow-run-error",
            message: `${labels.workflowCatalogFailed}: ${String(next.job.status)}`,
            tone: "error",
          });
          setMessage(labels.workflowCatalogFailed);
          return;
        }

        if (pollDisposition === "completed" && workflowResult) {
          await refreshJobHistory();
          if (!observation.ownsFeedback()) return;
          const summary = summarizeWorkflowArtifacts(workflowResult);
          dismissWorkbenchAlert(setSystemAlerts, "workflow-run-error");
          setMessage(
            summary
              ? `${labels.workflowCatalogCompleted}: ${workflowResult.workflow_id} (${summary})`
              : `${labels.workflowCatalogCompleted}: ${workflowResult.workflow_id}`,
          );
          return;
        }

        if (pollDisposition === "failure") {
          await refreshJobHistory();
          if (!observation.ownsFeedback()) return;
          upsertWorkbenchAlert(setSystemAlerts, {
            id: "workflow-run-error",
            message: labels.workflowCatalogFailed,
            tone: "error",
          });
          setMessage(labels.workflowCatalogFailed);
          return;
        }

        await new Promise((resolve) => window.setTimeout(resolve, 350));
      }

      if (!observation.tracking()) return;
      setWorkflowRuns((current) =>
        current.map((entry) =>
          entry.jobId === activeJobId
            ? {
                ...entry,
                pollingState: "detached",
                updatedAt: new Date().toISOString(),
              }
            : entry,
        ),
      );
      await refreshJobHistory();
      if (observation.ownsFeedback()) setMessage(labels.pollingDetached);
    } catch (error) {
      if (!observation.ownsFeedback()) return;
      const message = error instanceof Error ? error.message : labels.initialFailed;
      upsertWorkbenchAlert(setSystemAlerts, {
        id: "workflow-run-error",
        message,
        tone: "error",
      });
      setMessage(message);
    } finally {
      setWorkflowCatalogBusy(false);
    }
  }, [
    jobPollTokenRef,
    workflowJournal,
    labels.initialFailed,
    labels.pollingDetached,
    labels.workflowCatalogCompleted,
    labels.workflowCatalogFailed,
    labels.workflowCatalogQueued,
    labels.workflowCatalogUnsupported,
    openWorkflowRunsSurface,
    refreshJobHistory,
    setJob,
    setMessage,
    setSystemAlerts,
    workflowBackendService,
  ]);

  const runWorkflowCatalogEntry = useCallback(
    async (workflowId: string) => {
      const localWorkflow = findStoredLocalWorkflow(workflowId);
      if (localWorkflow) {
        const parsedInputs = parseWorkflowInputArtifactTexts(localWorkflow.inputArtifactTexts ?? {});
        if (parsedInputs.invalidKeys.length > 0) {
          upsertWorkbenchAlert(setSystemAlerts, {
            id: "workflow-run-error",
            message: labels.workflowCatalogUnsupported,
            tone: "warning",
          });
          setMessage(labels.workflowCatalogUnsupported);
          return;
        }
        return runWorkflowJob({
          sourceWorkflowId: localWorkflow.sourceWorkflowId,
          displayWorkflowId: localWorkflow.id,
          graph: localWorkflow.graph,
          inputArtifacts:
            Object.keys(parsedInputs.inputArtifacts).length > 0
              ? parsedInputs.inputArtifacts
              : builtInWorkflowSampleInputArtifacts(localWorkflow.sourceWorkflowId) ?? undefined,
        });
      }
      return runWorkflowJob({ sourceWorkflowId: workflowId, displayWorkflowId: workflowId });
    },
    [labels.workflowCatalogUnsupported, runWorkflowJob, setMessage, setSystemAlerts],
  );

  const runWorkflowDraft = useCallback(
    async (
      workflowId: string,
      graph: WorkflowGraphDefinition,
      inputArtifacts: Record<string, unknown>,
      onSubmitted?: (jobId: string) => void,
    ) =>
      runWorkflowJob({
        sourceWorkflowId: workflowId,
        displayWorkflowId: graph.id || workflowId,
        graph,
        inputArtifacts,
        onSubmitted,
      }),
    [runWorkflowJob],
  );

  const selectedWorkflow = useMemo(
    () => workflowCatalog.find((entry) => entry.id === selectedWorkflowId) ?? workflowCatalog[0] ?? null,
    [selectedWorkflowId, workflowCatalog],
  );
  useEffect(() => {
    if (workflowSession.retire(selectedWorkflow)) setWorkflowSession(newSession());
  });
  const latestWorkflowRun = workflowRuns[0] ?? null;
  const latestWorkflowSummary = latestWorkflowRun?.summary ?? null;

  return {
    workflowCatalog,
    workflowOperatorDescriptors,
    workflowOperatorModules,
    workflowSession,
    workflowCatalogBusy,
    workflowPanelTab,
    setWorkflowPanelTab,
    selectedWorkflowId,
    setSelectedWorkflowId,
    workflowRuns,
    setWorkflowRuns,
    selectedWorkflow,
    latestWorkflowSummary,
    refreshWorkflowCatalog,
    runWorkflowCatalogEntry,
    runWorkflowDraft,
  };
}
