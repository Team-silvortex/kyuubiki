import { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation.ts";
import { WORKBENCH_SCRIPT_ACTIONS } from "./workbench-script-runtime-catalog.ts";
import { createLeselangPanelControls } from "./leselang-panel-check.ts";
import { createLeselangEdgeControls } from "./leselang-panel-edge.ts";
import type { PanelSide, PanelEdgeEdit } from "../models/panel-edge";
import { createSolidFaceControls } from "./leselang-solid-face.ts";
import type { SolidSide, FaceVector } from "../models/solid-face-case";

declare global {
  interface Window { __kyuubikiSolidFaceLeseControls?: (side:SolidSide,edit?:FaceVector|null)=>ReturnType<typeof createSolidFaceControls> }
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
  const solid = (s:SolidSide,f?:FaceVector|null) => createSolidFaceControls(installation.host,s,f);
  window.__kyuubikiSolidFaceLeseControls = solid;
  return { host: installation.host, dispose() {
    if (window.__kyuubikiSolidFaceLeseControls === solid) delete window.__kyuubikiSolidFaceLeseControls;
    if (window.__kyuubikiPanelLeseControls === controls) delete window.__kyuubikiPanelLeseControls;
    if (window.__kyuubikiPanelEdgeLeseControls === edgeControls) delete window.__kyuubikiPanelEdgeLeseControls;
    installation.dispose();
  } };
}
