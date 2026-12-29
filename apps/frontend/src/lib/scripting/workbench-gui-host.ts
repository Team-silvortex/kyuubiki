import { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation.ts";
import { WORKBENCH_SCRIPT_ACTIONS } from "./workbench-script-runtime-catalog.ts";
import { createLeselangPanelControls } from "./leselang-panel-check.ts";
import { createLeselangEdgeControls } from "./leselang-panel-edge.ts";
import { createSelectionSetControls } from "./leselang-selection-set.ts";
import type { CaseSeries } from "../workbench/load-case-series";
import { loadSweepVisit, type SweepGrant } from "./leselang-load-sweep.ts";
import { workflowParameterHost } from "./workflow-parameter-port.ts";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import type { caseReopenVisit, CaseWorkspace, ReopenGrant } from "./leselang-case-reopen";
import type { caseApplyVisit, ApplyGrant } from "./leselang-case-apply";
import { createLoadCaseControls, type LoadCaseGrant } from "./leselang-load-cases.ts";
import { projectionVisits, type ProjectionWorkspace } from "./leselang-projection.ts";
import { fieldEntries } from "./leselang-field-entry.ts";
import { spatialVisit, type SpatialEditor, type SpatialGrant } from "./leselang-spatial.ts";
import type { OpenStudyExchange } from "../workbench/study-exchange";
import type { studyExchangeVisit, StudyExchangeGrant } from "./leselang-study-exchange";
import type { createLocalFieldVisit } from "./lese-field-visit";
import type { FieldScope } from "./leselang-field-study";
import type { StandBrief } from "../../../../desktop-shared/src/stand-mission";
import type { StandEditor, standStudy } from "./leselang-stand";
import type { PanelSide, PanelEdgeEdit } from "../models/panel-edge";
import { createSolidFaceControls, type SolidEdit } from "./leselang-solid-face.ts";
import type { SolidSide } from "../models/solid-face-case";
import { createSolidCheckControls,createSolidStudyObservation, type SolidCheckGrant } from "./leselang-solid-check.ts";
import type { BeamEditor } from "../workbench/beam-editor";
import type { createBeamAuthoring, resumeBeamAuthoring } from "./leselang-beam-authoring";

declare global {
  interface Window { __kyuubikiStudyLeseVisit?: (grant: StudyExchangeGrant) => Promise<ReturnType<typeof studyExchangeVisit>> }
  interface Window { __kyuubikiBeginStandLese?: (grant:StandBrief)=>Promise<ReturnType<typeof standStudy>> }
  interface Window { __kyuubikiLoadSweepLeseVisit?: (grant: SweepGrant) => ReturnType<typeof loadSweepVisit> }
  interface Window { __kyuubikiReopenCasesLeseVisit?: (grant: ReopenGrant) => Promise<ReturnType<typeof caseReopenVisit>> }
  interface Window { __kyuubikiApplyCaseLeseVisit?: (grant: ApplyGrant) => Promise<ReturnType<typeof caseApplyVisit>> }
  interface Window { __kyuubikiSpatialLeseVisit?: (grant:SpatialGrant)=>ReturnType<typeof spatialVisit> }
  interface Window { __kyuubikiBeginFieldLese?: (grant: FieldScope) => Promise<ReturnType<typeof createLocalFieldVisit>> }
  interface Window { __kyuubikiFieldLeseEntry?: ReturnType<typeof fieldEntries> }
  interface Window { __kyuubikiProjectionLeseVisit?: ReturnType<typeof projectionVisits> }
  interface Window { __kyuubikiBeginBeamLese?: () => Promise<ReturnType<typeof createBeamAuthoring>> }
  interface Window { __kyuubikiResumeBeamLese?: (source: string, approvedDigest: string) => ReturnType<typeof resumeBeamAuthoring> }
  interface Window { __kyuubikiLoadCaseLeseControls?: (grant: LoadCaseGrant) => ReturnType<typeof createLoadCaseControls> }
  interface Window { __kyuubikiSelectionSetLeseControls?: (name: string) => ReturnType<typeof createSelectionSetControls> }
  interface Window { __kyuubikiProjectLeseObservation?: () => { active_project: { read: () => { role: string; title: string; value: string; enabled: boolean; editable: boolean; clicks: number } } } }
  interface Window { __kyuubikiSolidStudyLeseReport?: (id:string)=>ReturnType<typeof createSolidStudyObservation> }
  interface Window { __kyuubikiSolidCheckLeseControls?: (grant:SolidCheckGrant)=>ReturnType<typeof createSolidCheckControls> }
  interface Window { __kyuubikiSolidFaceLeseControls?: (side:SolidSide,edit?:SolidEdit)=>ReturnType<typeof createSolidFaceControls> }
  interface Window { __kyuubikiPanelLeseControls?: (profile: "reference" | "editor" | "refine") => ReturnType<typeof createLeselangPanelControls> }
  interface Window { __kyuubikiPanelEdgeLeseControls?: (side: PanelSide, edit?: PanelEdgeEdit) => ReturnType<typeof createLeselangEdgeControls> }
}

export function installWorkbenchGuiHost(input: {
  getSnapshot: () => unknown;
  getProjectContext?: () => WorkbenchProjectContext;
  getBeamEditor?: () => BeamEditor;
  getProjectionWorkspace?: () => ProjectionWorkspace;
  getCases?: () => CaseSeries | null;
  getCaseWorkspace?: () => CaseWorkspace;
  getSpatialEditor?: () => SpatialEditor;
  openStudyExchange?: OpenStudyExchange;
  getStandEditor?: () => StandEditor;
  revealTools?: () => void;
  invokeAction: (id: string, payload: Record<string, unknown>, source: "script", note: string) => Promise<unknown>;
}) {
  let active = true;
  const current = (): boolean => active && window.__kyuubikiGui === installation.host;
  const installation = installGuiAutomation({
    surface: "workbench",
    actions: WORKBENCH_SCRIPT_ACTIONS,
    state: input.getSnapshot,
    async dispatch(id, payload) {
      const response = await input.invokeAction(id, payload, "script", "GUI automation");
      // A reselected tool needs an explicit reveal, but a late navigation
      // must not reopen the sidebar of a replacement workspace.
      if (current() && (id === "nav/setSidebarSection" || id === "nav/setTabs")) input.revealTools?.();
      return response;
    },
  });
  const controls = (profile: "reference" | "editor" | "refine") => createLeselangPanelControls(installation.host, profile);
  window.__kyuubikiPanelLeseControls = controls;
  const edgeControls = (side: PanelSide, edit?: PanelEdgeEdit) => createLeselangEdgeControls(installation.host, side, edit);
  window.__kyuubikiPanelEdgeLeseControls = edgeControls;
  const setControls = (name: string) => createSelectionSetControls(installation.host, name);
  window.__kyuubikiSelectionSetLeseControls = setControls;
  const projection = input.getProjectionWorkspace && projectionVisits(installation.host, input.getProjectionWorkspace);
  const entry = input.getProjectionWorkspace && fieldEntries(installation.host, input.getProjectionWorkspace);
  if (entry) window.__kyuubikiFieldLeseEntry = entry;
  if (projection) window.__kyuubikiProjectionLeseVisit = projection;
  let foregroundController:AbortController|undefined;
  function foreground(inspection = false) {
    foregroundController?.abort();
    const controller=new AbortController();
    foregroundController=controller;
    const {signal}=controller;
    const stop=()=>controller.abort();
    const interrupt = (event: Event) => {
      // Only the live inspector's own pause control suspends a spatial visit.
      // Editing, takeover, loss of visibility and the original expiry still revoke it.
      if (inspection && event.isTrusted && event.target instanceof HTMLButtonElement &&
          event.target.matches('[data-editor-mode="live"] [data-harness-follow][data-phase="inspect"] button[data-follow-pause]') &&
          ((event instanceof MouseEvent && (event.type === "pointerdown" || event.type === "click") && event.button === 0) ||
            (event instanceof KeyboardEvent && (event.key === "Enter" || event.key === " ")))) return;
      stop();
    };
    for (const type of ["pointerdown","wheel","keydown","beforeinput","click","pagehide"])
      window.addEventListener(type,interrupt,{signal,capture:true});
    document.addEventListener("visibilitychange",stop,{signal});
    const timer=window.setTimeout(stop,180_000);
    signal.addEventListener("abort",()=>window.clearTimeout(timer),{once:true});
    return {signal,stop,valid:()=>current() && !signal.aborted && !document.hidden};
  }
  const parameters = input.getProjectContext && workflowParameterHost(window,
    input.getProjectContext, current, foreground);
  if (parameters) window.__kyuubikiWorkflowParameterLese = parameters;
  const caseControls = async (grant: LoadCaseGrant) => {
    if (!current()) throw Error("load_case:stale_model");
    if (grant?.action!=="preview" && grant?.action!=="review") return createLoadCaseControls(installation.host,grant);
    if (document.hidden) throw Error("load_case:stale_preview");
    const {stop,valid}=foreground();
    try { return await createLoadCaseControls(installation.host,grant,valid); }
    catch (error) { stop(); throw error; }
  };
  window.__kyuubikiLoadCaseLeseControls = caseControls;
  const sweep = (grant: SweepGrant) => {
    if (!current() || !input.getCases || document.hidden) throw Error("sweep:unavailable");
    const { stop, valid } = foreground();
    try {
      const visit = loadSweepVisit(installation.host, input.getCases, grant, valid);
      return { ...visit, close() { stop(); visit.close(); } };
    } catch (error) { stop(); throw error; }
  };
  if (input.getCases) window.__kyuubikiLoadSweepLeseVisit = sweep;
  const reopen = async (grant: ReopenGrant) => {
    const editor = input.getCaseWorkspace;
    if (!current() || !editor || document.hidden) throw Error("reopen:unavailable");
    const { stop, valid } = foreground();
    try {
      const [{ caseReopenVisit }, { captureWorkbenchApiAuthority }] = await Promise.all([
        import("./leselang-case-reopen"), import("../api/auth-context"),
      ]);
      if (!valid()) throw Error("reopen:unavailable");
      const owns = captureWorkbenchApiAuthority("/api/v1/projects", "/api/v1/models", "/api/v1/model-versions");
      const visit = caseReopenVisit(installation.host, editor, grant, () => valid() && owns());
      return { ...visit, close() { stop(); visit.close(); } };
    } catch (error) { stop(); throw error; }
  };
  if (input.getCaseWorkspace) window.__kyuubikiReopenCasesLeseVisit = reopen;
  const applyCase = async (grant: ApplyGrant) => {
    const editor = input.getCaseWorkspace;
    if (!current() || !editor || document.hidden) throw Error("case_apply:unavailable");
    const { stop, valid } = foreground();
    try {
      const { caseApplyVisit } = await import("./leselang-case-apply");
      if (!valid()) throw Error("case_apply:unavailable");
      const visit = caseApplyVisit(installation.host, editor, grant, valid);
      return { ...visit, close() { stop(); visit.close(); } };
    } catch (error) { stop(); throw error; }
  };
  if (input.getCaseWorkspace) window.__kyuubikiApplyCaseLeseVisit = applyCase;
  const spatial=async(grant:SpatialGrant)=>{
    if (!current() || !input.getSpatialEditor || document.hidden) throw Error("spatial:unavailable");
    const {stop,valid}=foreground(true);
    try {
      const visit=await spatialVisit(installation.host,input.getSpatialEditor,grant,valid);
      return {...visit,close(){stop();visit.close();}};
    } catch (error) {
      stop();
      throw error;
    }
  };
  if (input.getSpatialEditor) window.__kyuubikiSpatialLeseVisit=spatial;
  const exchange = async (grant: StudyExchangeGrant) => {
    const open = input.openStudyExchange;
    if (!current() || !open || document.hidden) throw Error("study:unavailable");
    const { stop, valid } = foreground();
    let session: ReturnType<OpenStudyExchange> | undefined;
    try {
      // Freeze the grant and the workspace before loading the optional VM adapter.
      const accepted = structuredClone(grant);
      session = open(valid);
      const { studyExchangeVisit } = await import("./leselang-study-exchange");
      const visit = studyExchangeVisit(session, accepted);
      return { ...visit, close() { stop(); visit.close(); } };
    } catch (error) {
      session?.close();
      stop();
      throw error;
    }
  };
  if (input.openStudyExchange) window.__kyuubikiStudyLeseVisit = exchange;
  let fieldVisit: ReturnType<typeof createLocalFieldVisit> | undefined;
  const beginField=async (grant:FieldScope)=>{
    const {createLocalFieldVisit}=await import("./lese-field-visit");
    if (!current() || !input.getProjectionWorkspace || fieldVisit && !fieldVisit.status().closed)
      throw Error("field:unavailable");
    fieldVisit=createLocalFieldVisit(installation.host,input.getProjectionWorkspace,grant);
    return fieldVisit;
  };
  if (input.getProjectionWorkspace) window.__kyuubikiBeginFieldLese=beginField;
  let standVisit:ReturnType<typeof standStudy>|undefined;
  const beginStand=async(grant:StandBrief)=>{
    const [{localStudyVisit},{standStudy}]=await Promise.all([import("./lese-field-visit"),import("./leselang-stand")]);
    const editor=input.getStandEditor;
    if (!current() || !editor || standVisit) throw Error("stand:unavailable");
    standVisit=localStudyVisit("stand",(reads,valid)=>standStudy(installation.host,editor,reads,valid,grant));
    return standVisit;
  };
  if (input.getStandEditor && window.top===window && new URLSearchParams(window.location?.search).get("study")==="stand-script")
    window.__kyuubikiBeginStandLese=beginStand;
  const beamContext = async () => {
    const [scripting, { captureWorkbenchApiAuthority }] = await Promise.all([
      import("./leselang-beam-authoring"), import("../api/auth-context"),
    ]);
    if (!current() || !input.getBeamEditor) throw Error("beam:editor_unavailable");
    const owns = captureWorkbenchApiAuthority("/api/v1/projects", "/api/v1/models", "/api/v1/model-versions",
      "/api/v1/fem", "/api/v1/jobs");
    return { scripting, editor: input.getBeamEditor, owns: () => current() && owns() };
  };
  const beginBeam = async () => {
    const { scripting, editor, owns } = await beamContext();
    return scripting.createBeamAuthoring(installation.host, editor, owns);
  };
  const resumeBeam = async (source: string, digest: string) => {
    const { scripting, editor, owns } = await beamContext();
    return scripting.resumeBeamAuthoring(installation.host, editor, owns, source, digest);
  };
  if (input.getBeamEditor) {
    window.__kyuubikiBeginBeamLese = beginBeam;
    window.__kyuubikiResumeBeamLese = resumeBeam;
  }
  const solid = (s:SolidSide,edit?:SolidEdit) => createSolidFaceControls(installation.host,s,edit);
  window.__kyuubikiSolidFaceLeseControls = solid;
  const check=(grant:SolidCheckGrant)=>createSolidCheckControls(installation.host,grant);
  window.__kyuubikiSolidCheckLeseControls=check;
  const report=(id:string)=>createSolidStudyObservation(installation.host,id);
  window.__kyuubikiSolidStudyLeseReport=report;
  const projectObservation = () => ({ active_project: { read() {
    const state = installation.host.state() as { selectedProjectId?: string | null; projectCatalogLoaded?: boolean };
    if (!state.projectCatalogLoaded) throw new Error("Project catalog is not ready.");
    return { role: "text_field", title: "Active editable project ID", value: state.selectedProjectId ?? "",
      enabled: true, editable: false, clicks: 0 };
  } } });
  window.__kyuubikiProjectLeseObservation = projectObservation;
  return { host: installation.host, dispose() {
    active = false;
    foregroundController?.abort();
    if (window.__kyuubikiWorkflowParameterLese === parameters) delete window.__kyuubikiWorkflowParameterLese;
    if (window.__kyuubikiLoadSweepLeseVisit === sweep) delete window.__kyuubikiLoadSweepLeseVisit;
    if (window.__kyuubikiReopenCasesLeseVisit === reopen) delete window.__kyuubikiReopenCasesLeseVisit;
    if (window.__kyuubikiApplyCaseLeseVisit === applyCase) delete window.__kyuubikiApplyCaseLeseVisit;
    if (window.__kyuubikiSpatialLeseVisit===spatial) delete window.__kyuubikiSpatialLeseVisit;
    if (window.__kyuubikiStudyLeseVisit===exchange) delete window.__kyuubikiStudyLeseVisit;
    fieldVisit?.close();
    standVisit?.close();
    if (window.__kyuubikiBeginStandLese===beginStand) delete window.__kyuubikiBeginStandLese;
    if (window.__kyuubikiBeginFieldLese===beginField) delete window.__kyuubikiBeginFieldLese;
    if (window.__kyuubikiFieldLeseEntry === entry) delete window.__kyuubikiFieldLeseEntry;
    if (window.__kyuubikiProjectionLeseVisit === projection) delete window.__kyuubikiProjectionLeseVisit;
    if (window.__kyuubikiBeginBeamLese === beginBeam) delete window.__kyuubikiBeginBeamLese;
    if (window.__kyuubikiResumeBeamLese === resumeBeam) delete window.__kyuubikiResumeBeamLese;
    if (window.__kyuubikiLoadCaseLeseControls === caseControls) delete window.__kyuubikiLoadCaseLeseControls;
    if (window.__kyuubikiSelectionSetLeseControls === setControls) delete window.__kyuubikiSelectionSetLeseControls;
    if (window.__kyuubikiProjectLeseObservation === projectObservation) delete window.__kyuubikiProjectLeseObservation;
    if (window.__kyuubikiSolidStudyLeseReport===report) delete window.__kyuubikiSolidStudyLeseReport;
    if (window.__kyuubikiSolidCheckLeseControls===check) delete window.__kyuubikiSolidCheckLeseControls;
    if (window.__kyuubikiSolidFaceLeseControls === solid) delete window.__kyuubikiSolidFaceLeseControls;
    if (window.__kyuubikiPanelLeseControls === controls) delete window.__kyuubikiPanelLeseControls;
    if (window.__kyuubikiPanelEdgeLeseControls === edgeControls) delete window.__kyuubikiPanelEdgeLeseControls;
    installation.dispose();
  } };
}
