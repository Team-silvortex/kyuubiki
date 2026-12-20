"use client";

import {
  applySelectedAdminJobContext as applySelectedAdminJobContextWithDeps,
  applySelectedAdminResultContext as applySelectedAdminResultContextWithDeps,
  openSelectedAdminJobProject as openSelectedAdminJobProjectWithDeps,
  openSelectedAdminJobVersion as openSelectedAdminJobVersionWithDeps,
  openSelectedAdminResultProject as openSelectedAdminResultProjectWithDeps,
  openSelectedAdminResultVersion as openSelectedAdminResultVersionWithDeps,
} from "@/components/workbench/workbench-admin-data-controller";
import {
  deleteWorkbenchAdminResultRecord,
  exportWorkbenchAdminResultRecord,
  refreshWorkbenchResults,
  saveWorkbenchAdminResultRecord,
} from "@/components/workbench/workbench-admin-result-controller";
import { resetActiveResult } from "@/components/workbench/workbench-file-helpers";
import { cancelWorkbenchAdminJobRecord, deleteWorkbenchAdminJobRecord, saveWorkbenchAdminJobRecord } from "./workbench-admin-job-controller";
import type { JobEnvelope } from "@/lib/api/fem-shared";
import type { WorkbenchAdminRecordMutations } from "./workbench-admin-record-mutations";
import type { WorkbenchFeedback } from "./workbench-feedback";
import type { WorkbenchAdminRecordSource } from "./workbench-admin-record-source";
import { getWorkbenchAdminRecordSourceChangedLabel } from "./workbench-admin-record-source-copy";
import type { WorkbenchRuntimeRecoveryState } from "./workbench-runtime-recovery";
import {
  applyHistoryJobPayload,
  type HistoryJobResult,
} from "@/components/workbench/workbench-history-result";
import {
  importWorkbenchModelFile,
  openWorkbenchSample,
} from "@/components/workbench/workbench-sample-import-controller";
import { runWorkbenchAnalysis } from "@/components/workbench/workbench-run-controller";
import { solverVersionMismatch } from "./library/solver-version-copy";
import { isLoadStudy } from "@/lib/workbench/load-cases";
import type { WithCaseSolver } from "@/lib/workbench/load-case-series";
import { analyzeTrussModel } from "./workbench-truss-helpers";
import { analyzeWorkbenchComponentIntegrity, mergeWorkbenchDiagnostics } from "./workbench-component-integrity";
import { loadCaseResult } from "./workbench-load-case-result";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { createPanelMeshSeries, type PanelCheck } from "@/lib/models/panel-convergence";
import { panelForceBalance, type PanelForceBalance } from "@/lib/models/panel-force-balance";
import { workbenchProjectContextChangedError, type WorkbenchProjectContext } from "@/lib/workbench/project-context";
import { invalidHistoryResult } from "./workbench-history-result-kind";
import { dismissWorkbenchAlert, upsertWorkbenchAlert } from "@/components/workbench/workbench-alert-state";
import { scientific, serializeCurrentModel } from "@/lib/workbench/helpers";
import type {
  WorkbenchAdminDataBackendService,
} from "@/lib/workbench/admin-data-backend-service-core";
import type { WorkbenchStudyRunBackendService } from "@/lib/workbench/study-run-backend-service-core";
import {
  WorkbenchRunSuperseded,
  runWorkbenchTransitionOperation,
  workbenchOperationFailure,
} from "@/lib/workbench/operation-result";
import {
  generatePrattTruss,
  generateRectangularPanelMesh,
  generateRectangularQuadPanelMesh,
} from "@/lib/models";

type PrimaryActionsControllerDeps = {
  projectContext: WorkbenchProjectContext;
  t: any;
  setMessage: (value: string) => void;
  recordHistory: (label: string) => void;
  setAxialForm: (value: any) => void;
  setParametric: (value: any) => void;
  setPanelParametric: (value: any) => void;
  startTransition: (callback: () => void) => void;
  adminDataBackendService: WorkbenchAdminDataBackendService;
  adminRecordMutations: WorkbenchAdminRecordMutations;
  cancelJob: (jobId: string) => Promise<JobEnvelope>;
  feedback: WorkbenchFeedback;
  language: string;
  adminJobRecordSource: WorkbenchAdminRecordSource | null;
  adminJobDraftSource: WorkbenchAdminRecordSource | null;
  adminResultRecordSource: WorkbenchAdminRecordSource | null;
  adminResultDraftSource: WorkbenchAdminRecordSource | null;
  resultRefreshSeqRef: { current: number };
  setResultReadPending: (value: boolean) => void;
  setRuntimeRecovery: (value: WorkbenchRuntimeRecoveryState | ((current: WorkbenchRuntimeRecoveryState) => WorkbenchRuntimeRecoveryState)) => void;
  setResultRecords: (value: any[] | ((current: any[]) => any[])) => void;
  setSelectedAdminResultJobId: (value: any) => void;
  directMeshEndpointsText: string;
  directMeshSelectionMode: any;
  frontendRuntimeMode: any;
  jobPollTokenRef: { current: number };
  selectedProjectId: string | null;
  selectedVersionId: string | null;
  setDirectMeshExecution: (value: any) => void;
  setJob: (value: any) => void;
  setResult: (value: any) => void;
  setSystemAlerts: (value: any) => void;
  studyKind: any;
  axialForm: any;
  beamModel: any;
  frameModel: any;
  heatBarModel: any;
  heatPlaneModel: any;
  planeModel: any;
  springModel: any;
  spring2dModel: any;
  spring3dModel: any;
  thermalBarModel: any;
  thermalBeamModel: any;
  thermalFrameModel: any;
  thermalTrussModel: any;
  thermalTruss3dModel: any;
  torsionModel: any;
  trussModel: any;
  truss3dModel: any;
  trussDiagnostics: any;
  refreshJobHistory: () => Promise<void>;
  removeConfirmedJobRecord: (jobId: string) => void;
  setSidebarSection: (value: any) => void;
  setWorkflowPanelTab: (value: any) => void;
  setSelectedWorkflowId: (value: any) => void;
  setWorkflowRuns: (value: any) => void;
  openWorkspaceStudy: (tab?: any) => void;
  setStudyKind: (value: any) => void;
  setHeatBarModel: (value: any) => void;
  setHeatPlaneModel: (value: any) => void;
  setThermalBarModel: (value: any) => void;
  setThermalBeamModel: (value: any) => void;
  setThermalFrameModel: (value: any) => void;
  setThermalTrussModel: (value: any) => void;
  setThermalTruss3dModel: (value: any) => void;
  setSpringModel: (value: any) => void;
  setSpring2dModel: (value: any) => void;
  setSpring3dModel: (value: any) => void;
  setTrussModel: (value: any) => void;
  setTruss3dModel: (value: any) => void;
  setPlaneModel: (value: any) => void;
  setFrameModel: (value: any) => void;
  setBeamModel: (value: any) => void;
  setTorsionModel: (value: any) => void;
  setPlaneResultField: (value: any) => void;
  setLoadedModelName: (value: string) => void;
  setSelectedModelId: (value: string | null) => void;
  setSelectedVersionId: (value: string | null) => void;
  setModelVersions: (value: any[]) => void;
  setActiveMaterial: (value: string) => void;
  setSelectedNode: (value: number | null) => void;
  setSelectedElement: (value: number | null) => void;
  setMemberDraftNodes: (value: number[]) => void;
  activeMaterial: string;
  round: (value: number, digits?: number) => number;
  parametric: any;
  panelParametric: any;
  loadedModelName: string;
  selectedAdminJobId: string | null;
  adminJobMessage: string;
  adminJobProjectId: string;
  adminJobModelVersionId: string;
  adminJobCaseId: string;
  adminResultDraft: string;
  selectedAdminResultJobId: string | null;
  downloadTextFile: (name: string, contents: string) => void;
  adminDataEffects: any;
  runBackendService?: WorkbenchStudyRunBackendService;
};

// Shared across renders and all entry points for the same Workbench observer, not across workspaces.
type StudyObserver = PrimaryActionsControllerDeps["jobPollTokenRef"];
type RunLease = { observation: number };
const activeStudyRuns = new WeakMap<StudyObserver, RunLease>();

function runInFlight(owner: StudyObserver) {
  const active = activeStudyRuns.get(owner);
  return active?.observation === owner.current;
}

export function createWorkbenchPrimaryActionsController(deps: PrimaryActionsControllerDeps) {
  const withCaseSolver: WithCaseSolver = async (current, run) => {
    const kind = deps.studyKind;
    if (!isLoadStudy(kind)) throw new Error("load_case:unsupported_study");
    const owner = deps.jobPollTokenRef;
    if (runInFlight(owner)) throw new Error("WORKBENCH_RUN_IN_FLIGHT");
    const ownsProject = deps.projectContext.capture();
    const ownsTarget = captureWorkbenchApiAuthority("/api/v1/fem", "/api/v1/jobs", "/api/direct-mesh/tasks", "/api/direct-mesh/tasks/inspect");
    const observation = owner.current;
    const isCurrent = () => current() && observation === owner.current && ownsProject() && ownsTarget();
    const noop = () => {};
    const lease = { observation };
    activeStudyRuns.set(owner, lease);
    try {
      await run(async model => {
        if (!isCurrent()) throw new Error("load_case:stale_model");
        const args = { ...deps, studyKind: kind, thermalPlaneModel: deps.planeModel,
          beamModel: kind === "beam_1d" ? model : deps.beamModel,
          trussModel: kind === "truss_2d" ? model : deps.trussModel,
          truss3dModel: kind === "truss_3d" ? model : deps.truss3dModel,
          frameModel: kind === "frame_2d" ? model : deps.frameModel };
        const trussDiagnostics = mergeWorkbenchDiagnostics(
          kind === "truss_2d" ? analyzeTrussModel(args.trussModel, deps.t, null) : null,
          analyzeWorkbenchComponentIntegrity(args, deps.t),
        );
        let solved: unknown;
        let workerId: string | undefined;
        const outcome = await runWorkbenchAnalysis({
          ...args, copy: deps.t, labels: deps.t, isCurrent, trussDiagnostics,
          selectedVersionId: null, jobPollTokenRef: { current: 0 },
          setMessage: noop, setJob: job => { workerId = job?.worker_id ?? undefined; },
          setSystemAlerts: noop, setDirectMeshExecution: noop,
          refreshJobHistory: async () => {}, setResult: value => { solved = value; },
        });
        if (!outcome.ok) throw outcome.error;
        if (!isCurrent()) throw new Error("load_case:stale_model");
        if (outcome.completion !== "terminal" || outcome.status !== "completed") {
          throw new Error(`load_case:unconfirmed:${outcome.jobId}:${outcome.status}`);
        }
        return { ...loadCaseResult(kind, model, outcome.jobId, solved), workerId };
      });
    } finally {
      if (activeStudyRuns.get(owner) === lease) activeStudyRuns.delete(owner);
    }
  };

  const checkPanelConvergence: PanelCheck = (parameters, signal) => {
    const kind = deps.studyKind;
    if (kind !== "plane_triangle_2d" && kind !== "plane_quad_2d") throw new Error("Expected a structural panel.");
    const ownsProject = deps.projectContext.capture();
    const ownsTarget = captureWorkbenchApiAuthority("/api/v1/fem", "/api/v1/jobs", "/api/direct-mesh/tasks", "/api/direct-mesh/tasks/inspect");
    const isCurrent = () => !signal.aborted && ownsProject() && ownsTarget();
    const noop = () => {};
    return createPanelMeshSeries({ kind, ...(parameters ? { parameters } : { editor: deps.planeModel }), isCurrent, solve: async (planeModel) => {
      let displacement: number = NaN;
      let forceBalance: PanelForceBalance | null = null;
      const outcome = await runWorkbenchAnalysis({
        ...deps, planeModel, copy: deps.t, labels: deps.t, isCurrent,
        selectedProjectId: null, selectedVersionId: null, trussDiagnostics: null, jobPollTokenRef: { current: 0 },
        setMessage: noop, setJob: noop, setSystemAlerts: noop, setDirectMeshExecution: noop,
        refreshJobHistory: async () => {},
        setResult: result => {
          displacement = result && "max_displacement" in result && "nodes" in result && "elements" in result &&
            result.nodes.length === planeModel.nodes.length && result.elements.length === planeModel.elements.length
            ? result.max_displacement : NaN;
          if (!parameters && Number.isFinite(displacement) && result && "nodes" in result && "input" in result) {
            forceBalance = panelForceBalance(planeModel.nodes, result.nodes, result.input);
          }
        },
      });
      if (!outcome.ok) throw outcome.error;
      if (outcome.completion !== "terminal" || outcome.status !== "completed") {
        throw new Error(`No completed result for ${outcome.jobId} (${outcome.status}); inspect the job before retrying.`);
      }
      return { displacement, jobId: outcome.jobId, forceBalance };
    } });
  };
  async function refreshResults() {
    await refreshWorkbenchResults({
      resultRefreshSeqRef: deps.resultRefreshSeqRef,
      setResultReadPending: deps.setResultReadPending,
      setRuntimeRecovery: deps.setRuntimeRecovery,
      resultScopeLabel: deps.t.results,
      adminDataBackendService: deps.adminDataBackendService,
      setResultRecords: deps.setResultRecords,
      setSelectedAdminResultJobId: deps.setSelectedAdminResultJobId,
    });
  }

  const submitAndObserve = (lease: RunLease) =>
    runWorkbenchTransitionOperation(deps.startTransition, async () => {
      if (lease.observation !== deps.jobPollTokenRef.current) {
        return workbenchOperationFailure(new WorkbenchRunSuperseded(), deps.t.initialFailed);
      }
      const runToken = ++lease.observation;
      try {
        dismissWorkbenchAlert(deps.setSystemAlerts, "run-analysis-error");
        const outcome = await runWorkbenchAnalysis({
          axialForm: deps.axialForm,
          beamModel: deps.beamModel,
          copy: deps.t,
          directMeshEndpointsText: deps.directMeshEndpointsText,
          directMeshSelectionMode: deps.directMeshSelectionMode,
          frontendRuntimeMode: deps.frontendRuntimeMode,
          frameModel: deps.frameModel,
          heatBarModel: deps.heatBarModel,
          heatPlaneModel: deps.heatPlaneModel,
          jobPollTokenRef: deps.jobPollTokenRef,
          labels: {
            precheckPrefix: deps.t.precheckPrefix,
            dispatching: deps.t.dispatching,
            directMeshEndpointsHelp: deps.t.directMeshEndpointsHelp,
            directMeshCompleted: deps.t.directMeshCompleted,
            requestTimedOut: deps.t.requestTimedOut,
            initialFailed: deps.t.initialFailed,
            pollingDetached: deps.t.pollingDetached,
          },
          planeModel: deps.planeModel,
          refreshJobHistory: deps.refreshJobHistory,
          runBackendService: deps.runBackendService,
          selectedProjectId: deps.selectedProjectId,
          selectedVersionId: deps.selectedVersionId,
          setDirectMeshExecution: deps.setDirectMeshExecution,
          setJob: deps.setJob,
          setMessage: deps.setMessage,
          setSystemAlerts: deps.setSystemAlerts,
          setResult: deps.setResult,
          spring2dModel: deps.spring2dModel,
          spring3dModel: deps.spring3dModel,
          springModel: deps.springModel,
          studyKind: deps.studyKind,
          thermalBarModel: deps.thermalBarModel,
          thermalBeamModel: deps.thermalBeamModel,
          thermalFrameModel: deps.thermalFrameModel,
          thermalTruss3dModel: deps.thermalTruss3dModel,
          thermalTrussModel: deps.thermalTrussModel,
          torsionModel: deps.torsionModel,
          truss3dModel: deps.truss3dModel,
          trussDiagnostics: deps.trussDiagnostics,
          trussModel: deps.trussModel,
        });
        if (outcome.ok && outcome.backend === "orchestrated" && outcome.completion === "terminal") {
          await refreshResults();
        }
        if (runToken !== deps.jobPollTokenRef.current) {
          throw new Error("Job observation was superseded during result refresh.");
        }
        return outcome;
      } catch (error) {
        if (runToken !== deps.jobPollTokenRef.current) {
          return workbenchOperationFailure(new WorkbenchRunSuperseded(error), deps.t.initialFailed);
        }
        let message = error instanceof Error ? error.message : deps.t.initialFailed;
        if (message.startsWith("request timed out:")) message = deps.t.requestTimedOut;
        if (message === ":model_version_input_mismatch") message = solverVersionMismatch(deps.language);
        upsertWorkbenchAlert(deps.setSystemAlerts, {
          id: "run-analysis-error",
          message,
          tone: error instanceof Error && error.message.startsWith("request timed out:") ? "warning" : "error",
        });
        deps.setMessage(message);
        return workbenchOperationFailure(new Error(message), deps.t.initialFailed);
      }
    });

  const runAnalysis = async () => {
    const owner = deps.jobPollTokenRef;
    if (runInFlight(owner)) {
      return workbenchOperationFailure(new Error("WORKBENCH_RUN_IN_FLIGHT"), deps.t.initialFailed);
    }
    const lease = { observation: owner.current };
    activeStudyRuns.set(owner, lease);
    try { return await submitAndObserve(lease); }
    finally {
      // Editing invalidates the old observation, not the replacement run's lock.
      if (activeStudyRuns.get(owner) === lease) activeStudyRuns.delete(owner);
    }
  };

  const openHistoryJob = (jobId: string) => {
    let observation = deps.jobPollTokenRef.current;
    const ownsProject = deps.projectContext.begin();
    const isCurrent = () => observation === deps.jobPollTokenRef.current && ownsProject();
    return runWorkbenchTransitionOperation(deps.startTransition, async () => {
      try {
        dismissWorkbenchAlert(deps.setSystemAlerts, "history-open-error");
        const payload = await deps.adminDataBackendService.fetchJob<HistoryJobResult>(jobId);
        if (!isCurrent()) return workbenchOperationFailure(workbenchProjectContextChangedError(), deps.t.initialFailed);
        if (payload.job?.job_id !== jobId) invalidHistoryResult("The response belongs to a different job.");
        applyHistoryJobPayload(payload, {
          // A failed archive read must leave the current submission/polling alive.
          commitObservation: () => { observation = ++deps.jobPollTokenRef.current; },
          detachSavedModel: () => {
            const selection = deps.projectContext.current();
            deps.projectContext.update({ projectId: selection.projectId, modelId: null, versionId: null });
            deps.setSelectedModelId(null);
            deps.setSelectedVersionId(null);
            deps.setModelVersions([]);
            deps.setSelectedNode(null);
            deps.setSelectedElement(null);
            deps.setMemberDraftNodes([]);
            deps.setLoadedModelName(`history-${jobId}`);
          },
          activeMaterial: deps.activeMaterial,
          copy: {
            historyAction: deps.t.historyAction,
            historyLoaded: deps.t.historyLoaded,
            workflowCatalogCompleted: deps.t.workflowCatalogCompleted,
          },
          setJob: deps.setJob,
          setResult: deps.setResult,
          setSidebarSection: deps.setSidebarSection,
          setWorkflowPanelTab: deps.setWorkflowPanelTab,
          setSelectedWorkflowId: deps.setSelectedWorkflowId,
          setWorkflowRuns: deps.setWorkflowRuns,
          setMessage: deps.setMessage,
          recordHistory: deps.recordHistory,
          openWorkspaceStudy: deps.openWorkspaceStudy,
          setStudyKind: deps.setStudyKind,
          setAxialForm: deps.setAxialForm,
          setThermalBarModel: deps.setThermalBarModel,
          setHeatBarModel: deps.setHeatBarModel,
          setHeatPlaneModel: deps.setHeatPlaneModel,
          setPlaneResultField: deps.setPlaneResultField,
          setThermalBeamModel: deps.setThermalBeamModel,
          setThermalTrussModel: deps.setThermalTrussModel,
          setThermalTruss3dModel: deps.setThermalTruss3dModel,
          setSpringModel: deps.setSpringModel,
          setSpring2dModel: deps.setSpring2dModel,
          setSpring3dModel: deps.setSpring3dModel,
          setBeamModel: deps.setBeamModel,
          setTorsionModel: deps.setTorsionModel,
          setTrussModel: deps.setTrussModel,
          setTruss3dModel: deps.setTruss3dModel,
          setFrameModel: deps.setFrameModel,
          setThermalFrameModel: deps.setThermalFrameModel,
          setPlaneModel: deps.setPlaneModel,
        });
        return { ok: true as const, jobId };
      } catch (error) {
        if (!isCurrent()) return workbenchOperationFailure(error, deps.t.initialFailed);
        const message = error instanceof Error ? error.message : deps.t.initialFailed;
        upsertWorkbenchAlert(deps.setSystemAlerts, {
          id: "history-open-error",
          message,
          tone: "error",
        });
        deps.setMessage(message);
        return workbenchOperationFailure(error, deps.t.initialFailed);
      }
    });
  };

  const importModel = async (file: File | undefined) => {
    await importWorkbenchModelFile({
      file,
      labels: {
        importAction: deps.t.importAction,
        importedModel: deps.t.importedModel,
        importFailed: deps.t.importFailed,
      },
      recordHistory: deps.recordHistory,
      applyImportedModel: {
        setLoadedModelName: deps.setLoadedModelName,
        setSelectedModelId: deps.setSelectedModelId,
        setSelectedVersionId: deps.setSelectedVersionId,
        setModelVersions: deps.setModelVersions,
        setStudyKind: deps.setStudyKind,
        setAxialForm: deps.setAxialForm,
        setHeatBarModel: deps.setHeatBarModel,
        setHeatPlaneModel: deps.setHeatPlaneModel,
        setThermalBarModel: deps.setThermalBarModel,
        setThermalBeamModel: deps.setThermalBeamModel,
        setThermalFrameModel: deps.setThermalFrameModel,
        setThermalTrussModel: deps.setThermalTrussModel,
        setThermalTruss3dModel: deps.setThermalTruss3dModel,
        setSpringModel: deps.setSpringModel,
        setSpring2dModel: deps.setSpring2dModel,
        setSpring3dModel: deps.setSpring3dModel,
        setTrussModel: deps.setTrussModel,
        setTruss3dModel: deps.setTruss3dModel,
        setPlaneModel: deps.setPlaneModel,
        setFrameModel: deps.setFrameModel,
        setBeamModel: deps.setBeamModel,
        setTorsionModel: deps.setTorsionModel,
        setPlaneResultField: deps.setPlaneResultField,
        setParametric: deps.setParametric,
        setActiveMaterial: deps.setActiveMaterial,
      },
      setMessage: deps.setMessage,
    });
  };

  const openSample = (href: string) => {
    deps.startTransition(() => {
      void openWorkbenchSample({
        href,
        labels: {
          sampleAction: deps.t.sampleAction,
          importedModel: deps.t.importedModel,
          importFailed: deps.t.importFailed,
          requestTimedOut: deps.t.requestTimedOut,
        },
        recordHistory: deps.recordHistory,
        applyImportedModel: {
          setLoadedModelName: deps.setLoadedModelName,
          setSelectedModelId: deps.setSelectedModelId,
          setSelectedVersionId: deps.setSelectedVersionId,
          setModelVersions: deps.setModelVersions,
          setStudyKind: deps.setStudyKind,
          setAxialForm: deps.setAxialForm,
          setHeatBarModel: deps.setHeatBarModel,
          setHeatPlaneModel: deps.setHeatPlaneModel,
          setThermalBarModel: deps.setThermalBarModel,
          setThermalBeamModel: deps.setThermalBeamModel,
          setThermalFrameModel: deps.setThermalFrameModel,
          setThermalTrussModel: deps.setThermalTrussModel,
          setThermalTruss3dModel: deps.setThermalTruss3dModel,
          setSpringModel: deps.setSpringModel,
          setSpring2dModel: deps.setSpring2dModel,
          setSpring3dModel: deps.setSpring3dModel,
          setTrussModel: deps.setTrussModel,
          setTruss3dModel: deps.setTruss3dModel,
          setPlaneModel: deps.setPlaneModel,
          setFrameModel: deps.setFrameModel,
          setBeamModel: deps.setBeamModel,
          setTorsionModel: deps.setTorsionModel,
          setPlaneResultField: deps.setPlaneResultField,
          setParametric: deps.setParametric,
          setActiveMaterial: deps.setActiveMaterial,
        },
        setMessage: deps.setMessage,
      });
    });
  };

  const handleAxialFieldChange = (key: string, value: number | string) => {
    deps.recordHistory(deps.t.editAxialField);
    deps.setAxialForm((current: any) => ({ ...current, [key]: value }));
  };

  const handleParametricChange = (key: string, value: number) => {
    deps.recordHistory(deps.t.editParametric);
    deps.setParametric((current: any) => ({ ...current, [key]: value }));
  };

  const handlePanelParametricChange = (key: string, value: number) => {
    deps.recordHistory(deps.t.editParametric);
    deps.setPanelParametric((current: any) => ({ ...current, [key]: value }));
  };

  const generateModel = () => {
    const nextModel = generatePrattTruss(deps.parametric, deps.activeMaterial);
    deps.recordHistory(deps.t.generateAction);
    deps.setStudyKind("truss_2d");
    deps.setTrussModel(nextModel);
    if (nextModel.materials?.[0]?.name === "Custom") deps.setActiveMaterial("custom");
    deps.setSelectedNode(null);
    deps.setSelectedElement(null);
    deps.setSelectedModelId(null);
    deps.setSelectedVersionId(null);
    deps.setModelVersions([]);
    deps.setMemberDraftNodes([]);
    deps.setLoadedModelName("parametric-pratt-truss");
    deps.setMessage(deps.t.generatedModel);
    deps.setSidebarSection("model");
    resetActiveResult(deps.setResult, deps.setJob);
  };

  const generatePanelModel = () => {
    const nextModel = deps.studyKind === "plane_quad_2d"
      ? generateRectangularQuadPanelMesh(deps.panelParametric, deps.activeMaterial)
      : generateRectangularPanelMesh(deps.panelParametric, deps.activeMaterial);
    deps.recordHistory(deps.t.generateAction);
    deps.setStudyKind(deps.studyKind === "plane_quad_2d" ? "plane_quad_2d" : "plane_triangle_2d");
    deps.setPlaneModel(nextModel);
    if (nextModel.materials?.[0]?.name === "Custom") deps.setActiveMaterial("custom");
    deps.setSelectedNode(null);
    deps.setSelectedElement(null);
    deps.setSelectedModelId(null);
    deps.setSelectedVersionId(null);
    deps.setModelVersions([]);
    deps.setMemberDraftNodes([]);
    deps.setLoadedModelName("parametric-panel-mesh");
    deps.setMessage(deps.t.panelGenerated);
    deps.setSidebarSection("model");
    resetActiveResult(deps.setResult, deps.setJob);
  };

  const downloadModel = () => {
    const contents = JSON.stringify(
      serializeCurrentModel(
        deps.studyKind,
        deps.loadedModelName,
        deps.activeMaterial,
        deps.axialForm,
        deps.heatBarModel,
        deps.heatPlaneModel,
        deps.thermalBarModel,
        deps.thermalBeamModel,
        deps.thermalFrameModel,
        deps.thermalTrussModel,
        deps.trussModel,
        deps.thermalTruss3dModel,
        deps.truss3dModel,
        deps.planeModel,
        deps.frameModel,
        deps.beamModel,
        deps.torsionModel,
        deps.springModel,
        deps.spring2dModel,
        deps.spring3dModel,
        deps.parametric,
        deps.round,
      ),
      null,
      2,
    );

    deps.downloadTextFile(`${deps.loadedModelName || "kyuubiki-model"}.json`, contents);
    deps.setMessage(deps.t.modelDownloaded);
  };

  const mutateAdminRecord = (jobId: string | null, action: (ownsFeedback: () => boolean) => Promise<void>) => {
    if (!jobId) return;
    // Publish the reservation urgently; transition updates can wait for the async action.
    let ownsFeedback = () => false;
    const operation = deps.adminRecordMutations.run(jobId, () => action(ownsFeedback), () => { ownsFeedback = deps.feedback.begin(); });
    deps.startTransition(async () => {
      await operation;
    });
  };

  const sourceChanged = getWorkbenchAdminRecordSourceChangedLabel(deps.language);
  const cancelSelectedAdminJob = () => mutateAdminRecord(deps.selectedAdminJobId,
    (ownsFeedback) => cancelWorkbenchAdminJobRecord({ ...deps, ownsFeedback, recordSource: deps.adminJobRecordSource,
      labels: { jobCancelled: deps.t.jobCancelled, initialFailed: deps.t.initialFailed,
        requestTimedOut: deps.t.requestTimedOut, sourceChanged } }));
  const adminJobLabels = { jobSaved: deps.t.jobSaved, jobDeleted: deps.t.jobDeleted, initialFailed: deps.t.initialFailed, sourceChanged };
  const saveAdminJobRecord = () => mutateAdminRecord(deps.selectedAdminJobId,
    (ownsFeedback) => saveWorkbenchAdminJobRecord({ ...deps, ownsFeedback, recordSource: deps.adminJobRecordSource,
      draftSource: deps.adminJobDraftSource, labels: adminJobLabels }));

  const deleteAdminJobRecord = () => mutateAdminRecord(deps.selectedAdminJobId,
    (ownsFeedback) => deleteWorkbenchAdminJobRecord({ ...deps, ownsFeedback, refreshResults, recordSource: deps.adminJobRecordSource,
      draftSource: deps.adminJobDraftSource, labels: adminJobLabels }));

  const adminResultLabels = {
    sourceChanged,
    resultSaved: deps.t.resultSaved,
    resultDeleted: deps.t.resultDeleted,
    resultJsonDownloaded: deps.t.resultJsonDownloaded,
    invalidJson: deps.t.invalidJson,
    initialFailed: deps.t.initialFailed,
  };

  const saveAdminResultRecord = () => {
    if (!deps.selectedAdminResultJobId) return;
    mutateAdminRecord(deps.selectedAdminResultJobId, (ownsFeedback) =>
      saveWorkbenchAdminResultRecord({
        ownsFeedback,
        feedback: deps.feedback,
        recordSource: deps.adminResultRecordSource,
        draftSource: deps.adminResultDraftSource,
        setResultReadPending: deps.setResultReadPending,
        setRuntimeRecovery: deps.setRuntimeRecovery,
        resultScopeLabel: deps.t.results,
        resultRefreshSeqRef: deps.resultRefreshSeqRef,
        adminDataBackendService: deps.adminDataBackendService,
        setResultRecords: deps.setResultRecords as any,
        setSelectedAdminResultJobId: deps.setSelectedAdminResultJobId,
        selectedAdminResultJobId: deps.selectedAdminResultJobId,
        adminResultDraft: deps.adminResultDraft,
        downloadTextFile: deps.downloadTextFile,
        setMessage: deps.setMessage,
        labels: adminResultLabels,
      }));
  };

  const deleteAdminResultRecord = () => {
    if (!deps.selectedAdminResultJobId) return;
    mutateAdminRecord(deps.selectedAdminResultJobId, (ownsFeedback) =>
      deleteWorkbenchAdminResultRecord({
        ownsFeedback,
        feedback: deps.feedback,
        recordSource: deps.adminResultRecordSource,
        draftSource: deps.adminResultDraftSource,
        setResultReadPending: deps.setResultReadPending,
        setRuntimeRecovery: deps.setRuntimeRecovery,
        resultScopeLabel: deps.t.results,
        resultRefreshSeqRef: deps.resultRefreshSeqRef,
        adminDataBackendService: deps.adminDataBackendService,
        setResultRecords: deps.setResultRecords as any,
        setSelectedAdminResultJobId: deps.setSelectedAdminResultJobId,
        selectedAdminResultJobId: deps.selectedAdminResultJobId,
        adminResultDraft: deps.adminResultDraft,
        downloadTextFile: deps.downloadTextFile,
        setMessage: deps.setMessage,
        labels: adminResultLabels,
      }));
  };

  const exportAdminResultRecord = () => {
    exportWorkbenchAdminResultRecord({
      feedback: deps.feedback,
      recordSource: deps.adminResultRecordSource,
      draftSource: deps.adminResultDraftSource,
      setResultReadPending: deps.setResultReadPending,
      setRuntimeRecovery: deps.setRuntimeRecovery,
      resultScopeLabel: deps.t.results,
      resultRefreshSeqRef: deps.resultRefreshSeqRef,
      adminDataBackendService: deps.adminDataBackendService,
      setResultRecords: deps.setResultRecords as any,
      setSelectedAdminResultJobId: deps.setSelectedAdminResultJobId,
      selectedAdminResultJobId: deps.selectedAdminResultJobId,
      adminResultDraft: deps.adminResultDraft,
      downloadTextFile: deps.downloadTextFile,
      setMessage: deps.setMessage,
      labels: adminResultLabels,
    });
  };

  const openSelectedAdminJobVersion = () => {
    openSelectedAdminJobVersionWithDeps(deps.adminDataEffects);
  };

  const openSelectedAdminResultVersion = () => {
    openSelectedAdminResultVersionWithDeps(deps.adminDataEffects);
  };

  const openSelectedAdminJobProject = () => {
    openSelectedAdminJobProjectWithDeps(deps.adminDataEffects);
  };

  const openSelectedAdminResultProject = () => {
    openSelectedAdminResultProjectWithDeps(deps.adminDataEffects);
  };

  const applySelectedAdminJobContext = () => {
    applySelectedAdminJobContextWithDeps(deps.adminDataEffects);
  };

  const applySelectedAdminResultContext = () => {
    applySelectedAdminResultContextWithDeps(deps.adminDataEffects);
  };

  return {
    refreshResults,
    withCaseSolver,
    checkPanelConvergence,
    panelCheckScope: JSON.stringify([deps.selectedProjectId, deps.selectedVersionId, deps.frontendRuntimeMode,
      deps.directMeshEndpointsText, deps.directMeshSelectionMode, deps.projectContext.current().modelId]),
    runAnalysis,
    openHistoryJob,
    importModel,
    openSample,
    handleAxialFieldChange,
    handleParametricChange,
    handlePanelParametricChange,
    generateModel,
    generatePanelModel,
    downloadModel,
    saveAdminJobRecord,
    cancelSelectedAdminJob,
    deleteAdminJobRecord,
    saveAdminResultRecord,
    deleteAdminResultRecord,
    exportAdminResultRecord,
    openSelectedAdminJobVersion,
    openSelectedAdminResultVersion,
    openSelectedAdminJobProject,
    openSelectedAdminResultProject,
    applySelectedAdminJobContext,
    applySelectedAdminResultContext,
  };
}
