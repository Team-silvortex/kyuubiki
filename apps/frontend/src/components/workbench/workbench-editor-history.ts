import {
  buildWorkbenchSnapshot, canRetainWorkbenchSnapshotBinding, pushHistoryEntry,
  restoreWorkbenchSnapshot, stepHistory, type WorkbenchSnapshot,
} from "@/lib/workbench/history";
import type { WorkbenchCopy } from "./workbench-copy";
import type { WorkbenchWorkspaceState } from "./workbench-workspace-state";

export function createWorkbenchEditorHistory(
  workspace: WorkbenchWorkspaceState, labels: Pick<WorkbenchCopy, "undoApplied" | "redoApplied">,
) {
  // Only editable state crosses this boundary. No credentials, runtimes or live solver handles.
  const buildSnapshot = (): WorkbenchSnapshot =>
    buildWorkbenchSnapshot({
      savedModelContext: { projectId: workspace.selectedProjectId, modelId: workspace.selectedModelId },
      studyKind: workspace.studyKind,
      axialForm: workspace.axialForm,
      heatBarModel: workspace.heatBarModel,
      heatPlaneModel: workspace.heatPlaneModel,
      thermalBarModel: workspace.thermalBarModel,
      thermalBeamModel: workspace.thermalBeamModel,
      thermalFrameModel: workspace.thermalFrameModel,
      thermalTrussModel: workspace.thermalTrussModel,
      trussModel: workspace.trussModel,
      thermalTruss3dModel: workspace.thermalTruss3dModel,
      truss3dModel: workspace.truss3dModel,
      planeModel: workspace.planeModel,
      frameModel: workspace.frameModel,
      beamModel: workspace.beamModel,
      torsionModel: workspace.torsionModel,
      springModel: workspace.springModel,
      spring2dModel: workspace.spring2dModel,
      spring3dModel: workspace.spring3dModel,
      parametric: workspace.parametric,
      panelParametric: workspace.panelParametric,
      activeMaterial: workspace.activeMaterial,
      loadedModelName: workspace.loadedModelName,
      sidebarSection: workspace.sidebarSection,
      selectedNode: workspace.selectedNode,
      selectedElement: workspace.selectedElement,
      selectedTruss3dNodes: workspace.selectedTruss3dNodes,
      memberDraftNodes: workspace.memberDraftNodes,
    });

  const restoreSnapshot = (snapshot: WorkbenchSnapshot) => {
    // A snapshot restores working content, never authority to write a different saved model.
    const selection = workspace.projectContext.current();
    workspace.projectContext.begin();
    if (!canRetainWorkbenchSnapshotBinding(snapshot, { ...selection, studyKind: workspace.studyKind })) {
      workspace.projectContext.update({ projectId: selection.projectId, modelId: null, versionId: null });
      workspace.setSelectedModelId(null);
      workspace.setSelectedVersionId(null);
      workspace.setModelVersions([]);
    }
    restoreWorkbenchSnapshot(snapshot, workspace, workspace.resetActiveResult);
  };

  const recordHistory = (label: string) => {
    const snapshot = buildSnapshot();
    workspace.setUndoStack(current => pushHistoryEntry(current, label, snapshot));
    workspace.setRedoStack([]);
  };

  const handleUndo = () => {
    const currentSnapshot = buildSnapshot();
    const { entry, nextSource, nextTarget } = stepHistory(workspace.undoStack, workspace.redoStack, currentSnapshot);
    if (!entry) return;
    workspace.setUndoStack(nextSource);
    workspace.setRedoStack(nextTarget);
    restoreSnapshot(entry.snapshot);
    workspace.setMessage(labels.undoApplied);
  };

  const handleRedo = () => {
    const currentSnapshot = buildSnapshot();
    const { entry, nextSource, nextTarget } = stepHistory(workspace.redoStack, workspace.undoStack, currentSnapshot);
    if (!entry) return;
    workspace.setRedoStack(nextSource);
    workspace.setUndoStack(nextTarget);
    restoreSnapshot(entry.snapshot);
    workspace.setMessage(labels.redoApplied);
  };

  return { buildSnapshot, restoreSnapshot, recordHistory, handleUndo, handleRedo };
}

export type WorkbenchEditorHistory = ReturnType<typeof createWorkbenchEditorHistory>;
