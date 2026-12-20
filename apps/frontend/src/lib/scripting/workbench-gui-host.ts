import { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation.ts";
import { WORKBENCH_SCRIPT_ACTIONS } from "./workbench-script-runtime-catalog.ts";
import { createLeselangPanelControls } from "./leselang-panel-check.ts";
import { createLeselangEdgeControls } from "./leselang-panel-edge.ts";
import { createSelectionSetControls } from "./leselang-selection-set.ts";
import { createLoadCaseControls, type LoadCaseGrant } from "./leselang-load-cases.ts";
import type { PanelSide, PanelEdgeEdit } from "../models/panel-edge";
import { createSolidFaceControls, type SolidEdit } from "./leselang-solid-face.ts";
import type { SolidSide } from "../models/solid-face-case";
import { createSolidCheckControls,createSolidStudyObservation, type SolidCheckGrant } from "./leselang-solid-check.ts";

declare global {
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
  invokeAction: (id: string, payload: Record<string, unknown>, source: "script", note: string) => Promise<unknown>;
}) {
  const installation = installGuiAutomation({
    surface: "workbench",
    actions: WORKBENCH_SCRIPT_ACTIONS,
    state: input.getSnapshot,
    dispatch: (id, payload) => input.invokeAction(id, payload, "script", "GUI automation"),
  });
  const controls = (profile: "reference" | "editor" | "refine") => createLeselangPanelControls(installation.host, profile);
  window.__kyuubikiPanelLeseControls = controls;
  const edgeControls = (side: PanelSide, edit?: PanelEdgeEdit) => createLeselangEdgeControls(installation.host, side, edit);
  window.__kyuubikiPanelEdgeLeseControls = edgeControls;
  const setControls = (name: string) => createSelectionSetControls(installation.host, name);
  window.__kyuubikiSelectionSetLeseControls = setControls;
  const caseControls = (grant: LoadCaseGrant) => createLoadCaseControls(installation.host, grant);
  window.__kyuubikiLoadCaseLeseControls = caseControls;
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
