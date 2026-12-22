import { runWorkbenchAnalysis, type RunWorkbenchAnalysisArgs } from "./workbench-run-controller";
import type { WorkbenchProjectContext } from "@/lib/workbench/project-context";
import type { WorkbenchStudyObserver } from "@/lib/workbench/study-observation";
import { WorkbenchRunSuperseded, runWorkbenchTransitionOperation, workbenchOperationFailure } from "@/lib/workbench/operation-result";
import { dismissWorkbenchAlert, upsertWorkbenchAlert } from "./workbench-alert-state";
import { solverVersionMismatch } from "./library/solver-version-copy";
import { isLoadStudy, type LoadStudy, type LoadCaseModel } from "@/lib/workbench/load-cases";
import type { WithCaseSolver } from "@/lib/workbench/load-case-series";
import { analyzeTrussModel } from "./workbench-truss-helpers";
import { analyzeModelIntegrity, mergeWorkbenchDiagnostics } from "./workbench-component-integrity";
import { loadCaseResult } from "@/lib/workbench/load-case-result";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { isStructuralPanel } from "@/lib/models/panel-input-kind";
import type { PanelModel } from "@/lib/models/panel-boundary-types";
import { createPanelMeshSeries, type PanelCheck } from "@/lib/models/panel-convergence";
import { panelForceBalance, type PanelForceBalance } from "@/lib/models/panel-force-balance";

export type StudyActionDeps = Omit<RunWorkbenchAnalysisArgs, "copy" | "labels" | "isCurrent"> & {
  t: RunWorkbenchAnalysisArgs["copy"];
  language: string;
  projectContext: WorkbenchProjectContext;
  jobPollTokenRef: WorkbenchStudyObserver;
  startTransition: (callback: () => void) => void;
};

// A projected load case has no study tag. Check its mechanical degrees of freedom
// before replacing one input slot; never fall back to the current editor model.
function caseInputs(kind: LoadStudy, model: LoadCaseModel) {
  const node = model.nodes[0], member = model.elements[0];
  if (node && member) {
    if (kind === "beam_1d" && !("y" in node) && "fix_rz" in node && "moment_of_inertia" in member) {
      return { beamModel: model as StudyActionDeps["beamModel"] };
    }
    if ("y" in node && "area" in member) {
      if (kind === "truss_2d" && !("z" in node) && !("fix_rz" in node)) {
        return { trussModel: model as StudyActionDeps["trussModel"] };
      }
      if (kind === "truss_3d" && "z" in node && "fix_z" in node) {
        return { truss3dModel: model as StudyActionDeps["truss3dModel"] };
      }
      if (kind === "frame_2d" && "fix_rz" in node && "moment_of_inertia" in member) {
        return { frameModel: model as StudyActionDeps["frameModel"] };
      }
    }
  }
  throw new Error("load_case:wrong_model");
}

function structuralPanel(plane: StudyActionDeps["planeModel"]): PanelModel {
  if (!isStructuralPanel(plane)) throw new Error("Expected a structural panel.");
  return plane;
}

function captureStudyScope(deps: StudyActionDeps) {
  const ownsBinding = deps.projectContext.captureBinding();
  const ownsTarget = deps.frontendRuntimeMode === "direct_mesh_gui"
    ? captureWorkbenchApiAuthority("/api/direct-mesh/tasks", "/api/direct-mesh/tasks/inspect")
    : captureWorkbenchApiAuthority("/api/v1/fem", "/api/v1/jobs");
  return () => {
    try { return ownsBinding() && ownsTarget(); }
    catch { return false; }
  };
}

export function createWorkbenchStudyActions(deps: StudyActionDeps, refreshResults: () => Promise<void>) {
  const withCaseSolver: WithCaseSolver = async (current, run) => {
    const kind = deps.studyKind;
    if (!isLoadStudy(kind)) throw new Error("load_case:unsupported_study");
    const bound = captureStudyScope(deps);
    const lease = deps.jobPollTokenRef.acquire(() => current() && bound(), "batch");
    if (!lease) throw new Error("WORKBENCH_RUN_IN_FLIGHT");
    const { isCurrent } = lease;
    const noop = () => {};
    try {
      await run(async model => {
        if (!isCurrent()) throw new Error("load_case:stale_model");
        const args = { ...deps, ...caseInputs(kind, model), studyKind: kind };
        const trussDiagnostics = mergeWorkbenchDiagnostics(
          kind === "truss_2d" ? analyzeTrussModel(args.trussModel, deps.t, null) : null,
          analyzeModelIntegrity(model, deps.t),
        );
        let solved: unknown;
        let workerId: string | undefined;
        const outcome = await runWorkbenchAnalysis({
          ...args, copy: deps.t, labels: deps.t, isCurrent, trussDiagnostics,
          selectedVersionId: null,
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
      lease.release();
    }
  };

  const checkPanelConvergence: PanelCheck = (parameters, signal) => {
    const kind = deps.studyKind;
    if (kind !== "plane_triangle_2d" && kind !== "plane_quad_2d") throw new Error("Expected a structural panel.");
    const bound = captureStudyScope(deps);
    const isCurrent = () => !signal.aborted && bound();
    const noop = () => {};
    return createPanelMeshSeries({ kind, ...(parameters ? { parameters } : { editor: structuralPanel(deps.planeModel) }), isCurrent, solve: async (planeModel) => {
      let displacement: number = NaN;
      let forceBalance: PanelForceBalance | null = null;
      const outcome = await runWorkbenchAnalysis({
        ...deps, planeModel, copy: deps.t, labels: deps.t, isCurrent,
        selectedProjectId: null, selectedVersionId: null, trussDiagnostics: null,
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

  const submitAndObserve = (isCurrent: () => boolean) =>
    runWorkbenchTransitionOperation(deps.startTransition, async () => {
      if (!isCurrent()) return workbenchOperationFailure(new WorkbenchRunSuperseded(), deps.t.initialFailed);
      try {
        dismissWorkbenchAlert(deps.setSystemAlerts, "run-analysis-error");
        const outcome = await runWorkbenchAnalysis({ ...deps, copy: deps.t, labels: deps.t, isCurrent });
        if (isCurrent() && outcome.ok && outcome.backend === "orchestrated" && outcome.completion === "terminal") {
          await refreshResults();
        }
        return isCurrent() ? outcome : workbenchOperationFailure(new WorkbenchRunSuperseded(), deps.t.initialFailed);
      } catch (error) {
        if (!isCurrent()) return workbenchOperationFailure(new WorkbenchRunSuperseded(error), deps.t.initialFailed);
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
    const lease = deps.jobPollTokenRef.acquire(captureStudyScope(deps), "display");
    if (!lease) return workbenchOperationFailure(new Error("WORKBENCH_RUN_IN_FLIGHT"), deps.t.initialFailed);
    try { return await submitAndObserve(lease.isCurrent); }
    finally { lease.release(); }
  };

  return {
    runAnalysis, withCaseSolver, checkPanelConvergence,
    panelCheckScope: JSON.stringify([deps.selectedProjectId, deps.selectedVersionId, deps.frontendRuntimeMode,
      deps.directMeshEndpointsText, deps.directMeshSelectionMode, deps.projectContext.current().modelId]),
  };
}
