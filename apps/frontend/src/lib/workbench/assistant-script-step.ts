import type { AssistantWorkspaceChange, WorkbenchAssistantSession } from "./assistant-session";

const observations = new Set([
  "selection/listSets", "selection/inspectSet", "selection/query3d", "state/inspectModelBatch",
  "state/listLoadCases", "state/loadCaseReport", "state/beamDesignReport",
  "model/listPendingSaves", "model/checkPendingSave", "model/inspectSolidMeshes",
  "model/inspectSolidFace", "model/inspectPanelEdge", "directExecution/list", "directExecution/pending",
]);

// These are expected editor changes, not permissions to run the command. A macro
// has no effects of its own: each child gets its own scope through the invoker.
function changesFor(action: string, payload?: Record<string, unknown>): readonly AssistantWorkspaceChange[] {
  switch (action) {
    case "job/run":
    case "job/cancel":
      return ["result", "records"];
    case "runtime/refreshAll":
      return ["records"];
    case "data/selectRecord":
      return ["records", "view"];
    case "settings/patch":
      return ["target", "view"];
    case "project/create":
    case "project/select":
    case "project/deleteSelected":
    case "model/deleteSelected":
    case "model/deleteSelectedVersion":
      return ["binding", "metadata", "result"];
    case "model/save":
    case "model/saveAs": {
      // The receipt can rebind the version and clear its display, never move the operator's view.
      const effects: AssistantWorkspaceChange[] = ["binding", "result"];
      if (typeof payload?.name === "string") effects.push("metadata");
      if (typeof payload?.material === "string") effects.push("material");
      return effects;
    }
    case "model/openRecoveredSave":
    case "data/openLinkedContext":
    case "state/projectElectrostaticToHeat":
    case "state/projectHeatToThermo":
      return ["inputs", "material", "metadata", "view", "binding", "result"];
    case "model/setWorkspaceMeta":
      return ["material", "metadata"];
    case "nav/setStudyKind":
    case "model/generateTruss":
    case "model/generatePanel":
    case "model/refinePanelMesh":
    case "model/applyPanelEdge":
    case "state/setParametric":
    case "state/setPanelParametric":
    case "state/replaceTruss2dModel":
    case "state/replaceTruss3dModel":
    case "state/replacePlaneModel":
    case "state/replaceFrameModel":
    case "state/replaceBeamModel":
    case "state/applyModelBatch":
    case "state/applyLoadCase":
    case "selection/saveSet":
    case "selection/renameSet":
    case "selection/deleteSet":
    case "history/undo":
    case "history/redo":
      return ["inputs", "material", "metadata", "view", "result"];
    case "project/updateSelected":
      return ["metadata"];
    case "nav/setSidebarSection":
    case "nav/setTabs":
    case "selection/set":
    case "selection/set3d":
    case "selection/recallSet":
    case "viewport/setUiState":
    case "data/setFilters":
      return ["view"];
    default:
      return [];
  }
}

export function beginWorkbenchScriptStep(
  session: Pick<WorkbenchAssistantSession, "takeOver" | "expectChanges">,
  action: string, payload?: Record<string, unknown>, signal?: AbortSignal,
) {
  if (signal) return session.expectChanges(signal, changesFor(action, payload));
  if (!observations.has(action)) session.takeOver();
}
