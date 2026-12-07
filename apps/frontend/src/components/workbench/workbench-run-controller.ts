import type { MutableRefObject } from "react";
import { observeWorkbenchDurableRun } from "./workbench-durable-run-observer";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import type { WorkbenchAlertItem } from "@/components/workbench/workbench-alert-strip";
import { dismissWorkbenchAlert, upsertWorkbenchAlert } from "@/components/workbench/workbench-alert-state";
import {
  isWorkflowRunFailureStatus,
  isWorkflowRunTerminalStatus,
  type DirectMeshSelectionMode,
  type FrontendRuntimeMode,
  type JobEnvelope,
  type JobState,
  type Torsion1dJobInput,
  type Truss2dJobInput,
  type Truss3dJobInput,
} from "@/lib/api";
import type {
  AxialFormState,
  DirectMeshExecutionState,
  TrussDiagnostics,
} from "@/components/workbench/workbench-defaults";
import { formatJobMessage } from "@/components/workbench/workbench-result-helpers";
import type {
  BeamStudyJobInput,
  FrameStudyJobInput,
  HeatBarStudyJobInput,
  HeatPlaneStudyJobInput,
  PlaneStudyJobInput,
  StudyKind,
  ThermalBarStudyJobInput,
  ThermalBeamStudyJobInput,
  ThermalFrameStudyJobInput,
  ThermalTruss2dStudyJobInput,
  ThermalTruss3dStudyJobInput,
  SpringStudyJobInput,
  Spring2dStudyJobInput,
  Spring3dStudyJobInput,
} from "@/components/workbench/workbench-types";
import type { WorkbenchCopy } from "@/components/workbench/workbench-copy";
import {
  workbenchStudyRunBackendService,
} from "@/lib/workbench/study-run-backend-service";
import type {
  WorkbenchStudyResult,
  WorkbenchStudyRunBackendService,
} from "@/lib/workbench/study-run-backend-service-core";
import {
  workbenchOperationFailure,
  type WorkbenchOperationResult,
} from "@/lib/workbench/operation-result";

export type WorkbenchRunOperationResult = WorkbenchOperationResult<{
  backend: "direct_mesh" | "orchestrated";
  completion: "detached" | "terminal";
  jobId: string;
  status: JobState["status"];
}>;

type WorkbenchPollOutcome =
  | { state: "detached"; job: JobState }
  | { state: "superseded" }
  | { state: "terminal"; hasResult: boolean; job: JobState };

type WorkbenchRunLabels = Pick<
  WorkbenchCopy,
  | "precheckPrefix"
  | "dispatching"
  | "directMeshEndpointsHelp"
  | "directMeshCompleted"
  | "requestTimedOut"
  | "initialFailed"
  | "pollingDetached"
>;

type RunWorkbenchAnalysisArgs = {
  isCurrent?: () => boolean;
  axialForm: AxialFormState;
  beamModel: BeamStudyJobInput;
  directMeshEndpointsText: string;
  directMeshSelectionMode: DirectMeshSelectionMode;
  frontendRuntimeMode: FrontendRuntimeMode;
  frameModel: FrameStudyJobInput;
  heatBarModel: HeatBarStudyJobInput;
  heatPlaneModel: HeatPlaneStudyJobInput;
  jobPollTokenRef: MutableRefObject<number>;
  copy: WorkbenchCopy;
  labels: WorkbenchRunLabels;
  planeModel: PlaneStudyJobInput;
  refreshJobHistory: () => Promise<void>;
  runBackendService?: WorkbenchStudyRunBackendService;
  selectedProjectId: string | null;
  selectedVersionId: string | null;
  setDirectMeshExecution: (value: DirectMeshExecutionState | null) => void;
  setJob: (value: JobEnvelope["job"] | null) => void;
  setMessage: (value: string) => void;
  setSystemAlerts: (value: WorkbenchAlertItem[] | ((current: WorkbenchAlertItem[]) => WorkbenchAlertItem[])) => void;
  setResult: (value: WorkbenchStudyResult | null) => void;
  spring2dModel: Spring2dStudyJobInput;
  spring3dModel: Spring3dStudyJobInput;
  springModel: SpringStudyJobInput;
  studyKind: StudyKind;
  thermalBarModel: ThermalBarStudyJobInput;
  thermalBeamModel: ThermalBeamStudyJobInput;
  thermalFrameModel: ThermalFrameStudyJobInput;
  thermalTruss3dModel: ThermalTruss3dStudyJobInput;
  thermalTrussModel: ThermalTruss2dStudyJobInput;
  torsionModel: Torsion1dJobInput;
  truss3dModel: Truss3dJobInput;
  trussDiagnostics: TrussDiagnostics | null;
  trussModel: Truss2dJobInput;
};

async function pollWorkbenchJob({
  isCurrent,
  admitted,
  kind,
  jobPollTokenRef,
  refreshJobHistory,
  runBackendService,
  setJob,
  setMessage,
  setResult,
  copy,
  labels,
}: {
  isCurrent: () => boolean;
  admitted: JobState;
  kind: StudyKind;
  jobPollTokenRef: MutableRefObject<number>;
  refreshJobHistory: () => Promise<void>;
  runBackendService: WorkbenchStudyRunBackendService;
  setJob: (value: JobEnvelope["job"] | null) => void;
  setMessage: (value: string) => void;
  setResult: (value: WorkbenchStudyResult | null) => void;
  copy: WorkbenchCopy;
  labels: Pick<WorkbenchCopy, "pollingDetached">;
}): Promise<WorkbenchPollOutcome> {
  const pollToken = jobPollTokenRef.current;
  const jobId = admitted.job_id;
  let lastJob = admitted;
  let consecutiveErrors = 0;

  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!isCurrent() || pollToken !== jobPollTokenRef.current) return { state: "superseded" };

    try {
      const payload = await runBackendService.fetchJob(jobId);

      if (!isCurrent() || pollToken !== jobPollTokenRef.current) return { state: "superseded" };

      if (payload.job?.job_id !== jobId) throw new Error("Polling response belongs to a different job.");
      consecutiveErrors = 0;
      lastJob = payload.job;
      setJob(payload.job);
      setResult(payload.job.status === "completed" ? payload.result ?? null : null);

      setMessage(formatJobMessage(payload.job, `${jobId} ${payload.job.status}`, copy));

      if (isWorkflowRunTerminalStatus(payload.job.status)) {
        await refreshJobHistory();
        if (pollToken !== jobPollTokenRef.current) return { state: "superseded" };
        return { state: "terminal", hasResult: payload.result != null, job: payload.job };
      }
    } catch (error) {
      if (pollToken !== jobPollTokenRef.current) return { state: "superseded" };

      consecutiveErrors += 1;
      if (consecutiveErrors >= 3) {
        throw error;
      }

      await new Promise((resolve) => window.setTimeout(resolve, 500));
      continue;
    }

    await new Promise((resolve) => window.setTimeout(resolve, 250));
  }

  if (pollToken === jobPollTokenRef.current) {
    setMessage(labels.pollingDetached);
    await refreshJobHistory();
  }
  if (pollToken !== jobPollTokenRef.current) return { state: "superseded" };
  return { state: "detached", job: lastJob };
}

export async function runWorkbenchAnalysis({
  isCurrent = () => true,
  axialForm,
  beamModel,
  directMeshEndpointsText,
  directMeshSelectionMode,
  frontendRuntimeMode,
  frameModel,
  heatBarModel,
  heatPlaneModel,
  jobPollTokenRef,
  copy,
  labels,
  planeModel,
  refreshJobHistory,
  runBackendService = workbenchStudyRunBackendService,
  selectedProjectId,
  selectedVersionId,
  setDirectMeshExecution,
  setJob,
  setMessage,
  setSystemAlerts,
  setResult,
  spring2dModel,
  spring3dModel,
  springModel,
  studyKind,
  thermalBarModel,
  thermalBeamModel,
  thermalFrameModel,
  thermalTruss3dModel,
  thermalTrussModel,
  torsionModel,
  truss3dModel,
  trussDiagnostics,
  trussModel,
}: RunWorkbenchAnalysisArgs): Promise<WorkbenchRunOperationResult> {
  if (!isCurrent()) throw new Error("Run context changed before submission.");
  const runToken = ++jobPollTokenRef.current;
  const ownsDirectAuthority = frontendRuntimeMode === "direct_mesh_gui"
    ? captureWorkbenchApiAuthority("/api/direct-mesh/tasks", "/api/direct-mesh/tasks/inspect") : () => true;
  const ownsDirectRun = () => {
    try { return isCurrent() && runToken === jobPollTokenRef.current && ownsDirectAuthority(); } catch { return false; }
  };
  const precheckErrors = trussDiagnostics?.blockingMessages ?? [];
  if (precheckErrors.length > 0) {
    const precheckMessage = `${labels.precheckPrefix}: ${precheckErrors[0]}`;
    upsertWorkbenchAlert(setSystemAlerts, {
      id: "precheck-blocking",
      message: precheckMessage,
      tone: "error",
    });
    setMessage(precheckMessage);
    setResult(null);
    setJob(null);
    setDirectMeshExecution(null);
    return workbenchOperationFailure(new Error(precheckMessage), precheckMessage);
  }

  dismissWorkbenchAlert(setSystemAlerts, "precheck-blocking");
  setMessage(frontendRuntimeMode === "direct_mesh_gui" ? `${copy.frontendModes?.direct_mesh_gui ?? "Direct mesh"} …` : labels.dispatching);
  setResult(null);
  setJob(null);
  setDirectMeshExecution(null);

  const created = await runBackendService.submitRun({
    axialForm,
    beamModel,
    directMeshEndpointsText,
    directMeshSelectionMode,
    frontendRuntimeMode,
    frameModel,
    heatBarModel,
    heatPlaneModel,
    planeModel,
    selectedProjectId,
    selectedVersionId,
    spring2dModel,
    spring3dModel,
    springModel,
    studyKind,
    thermalBarModel,
    thermalBeamModel,
    thermalFrameModel,
    thermalTruss3dModel,
    thermalTrussModel,
    torsionModel,
    truss3dModel,
    trussModel,
  }).catch((error: unknown) => {
    if (error instanceof Error && error.message === "direct-mesh-endpoints-required") {
      throw new Error(labels.directMeshEndpointsHelp);
    }
    throw error;
  });

  if (created.backend === "durable_direct") {
    if (!runBackendService.durableDirect) throw new Error("Durable execution observation is unavailable.");
    if (!ownsDirectRun()) throw new Error(`Direct execution observation was superseded: ${created.handle.execution_id}`);
    setDirectMeshExecution({ endpoint: created.handle.endpoint, strategy: "first_reachable", at: new Date().toISOString() });
    return observeWorkbenchDurableRun({ ...created, service: runBackendService.durableDirect,
      isCurrent: ownsDirectRun, setJob, setResult, setMessage });
  }
  if (!isCurrent() || runToken !== jobPollTokenRef.current) throw new Error(`Job observation was superseded: ${created.envelope.job.job_id}`);
  setJob(created.envelope.job);

  if (created.backend === "direct_mesh") {
    setDirectMeshExecution({
      endpoint: created.envelope.direct_mesh.endpoint,
      strategy: created.envelope.direct_mesh.strategy,
      at: new Date().toISOString(),
    });
    if (!isWorkflowRunTerminalStatus(created.envelope.job.status)) {
      throw new Error(`Direct-mesh run did not return a terminal status: ${created.envelope.job.status}`);
    }
    if (isWorkflowRunFailureStatus(created.envelope.job.status)) {
      throw new Error(created.envelope.job.message ?? `${created.envelope.job.job_id} ${created.envelope.job.status}`);
    }
    if (created.envelope.result == null) {
      throw new Error(`Completed job did not include a result: ${created.envelope.job.job_id}`);
    }
    setResult(created.envelope.result);
    setMessage(`${labels.directMeshCompleted}: ${created.envelope.job.worker_id ?? "direct-mesh"}`);
    return {
      ok: true,
      backend: "direct_mesh",
      completion: "terminal",
      jobId: created.envelope.job.job_id,
      status: created.envelope.job.status,
    };
  }

  setMessage(formatJobMessage(created.envelope.job, labels.dispatching, copy));
  await refreshJobHistory();
  if (runToken !== jobPollTokenRef.current) throw new Error(`Job observation was superseded: ${created.envelope.job.job_id}`);
  const outcome = await pollWorkbenchJob({
    isCurrent,
    admitted: created.envelope.job,
    kind: studyKind,
    jobPollTokenRef,
    refreshJobHistory,
    runBackendService,
    setJob,
    setMessage,
    setResult,
    copy,
    labels,
  });
  if (outcome.state === "superseded") {
    throw new Error(`Job observation was superseded: ${created.envelope.job.job_id}`);
  }
  if (outcome.state === "terminal" && isWorkflowRunFailureStatus(outcome.job.status)) {
    throw new Error(outcome.job.message ?? `${outcome.job.job_id} ${outcome.job.status}`);
  }
  if (outcome.state === "terminal" && outcome.job.status === "completed" && !outcome.hasResult) {
    throw new Error(`Completed job did not include a result: ${outcome.job.job_id}`);
  }
  return {
    ok: true,
    backend: "orchestrated",
    completion: outcome.state,
    jobId: created.envelope.job.job_id,
    status: outcome.job.status,
  };
}
