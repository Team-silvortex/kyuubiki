"use client";

import { createWorkbenchFrameLikeEditController } from "@/components/workbench/workbench-frame-like-edit-controller";
import { createWorkbenchMaterialEditController } from "@/components/workbench/workbench-material-edit-controller";
import { createWorkbenchStructureEditController } from "@/components/workbench/workbench-structure-edit-controller";
import { createWorkbenchTrussGestureController } from "@/components/workbench/workbench-truss-gesture-controller";
import { findNearestConnectableNode, round } from "@/components/workbench/workbench-truss-helpers";
import type { TrussSuggestion } from "./workbench-defaults";
import type { WorkbenchRootState } from "./workbench-root-state";
import type { WorkbenchWorkspaceState } from "./workbench-workspace-state";
import type { useWorkbenchStudyResultDerived } from "./workbench-study-result-derived";

type EditContext = {
  workspace: WorkbenchWorkspaceState;
  shell: Pick<WorkbenchRootState["shellState"], "t" | "language" | "truss3dBatchLoadX" | "truss3dBatchLoadY" | "truss3dBatchLoadZ">;
  gestures: Pick<WorkbenchRootState["runtimeGuards"], "dragHistoryCapturedRef" | "dragFrameRef" | "pendingDragPointRef">;
  derived: ReturnType<typeof useWorkbenchStudyResultDerived>;
  recordHistory: (label: string) => void;
};

export function createWorkbenchEditControllers({ workspace, shell, gestures, derived, recordHistory }: EditContext) {
  const { t, language } = shell;
  const { resetActiveResult: resetResults } = workspace;
  const materialController = createWorkbenchMaterialEditController({
    activeMaterial: workspace.activeMaterial,
    labels: {
      editMemberAction: t.editMemberAction,
      editMaterial: t.editMaterial,
      importedMaterialLibrary:
        language === "zh"
          ? "外部材料库已导入。"
          : language === "ja"
            ? "外部材料ライブラリを取り込みました。"
            : "Imported external material library.",
      initialFailed: t.initialFailed,
    },
    recordHistory,
    resetResults,
    setFrameModel: workspace.setFrameModel,
    setHiddenMaterials: workspace.setHiddenMaterials,
    setMessage: workspace.setMessage,
    setPlaneModel: workspace.setPlaneModel,
    setThermalFrameModel: workspace.setThermalFrameModel,
    setThermalTruss3dModel: workspace.setThermalTruss3dModel,
    setThermalTrussModel: workspace.setThermalTrussModel,
    setTruss3dModel: workspace.setTruss3dModel,
    setTrussModel: workspace.setTrussModel,
    studyKind: workspace.studyKind,
  });

  const structureController = createWorkbenchStructureEditController({
    activeFrameLikeModel: derived.activeFrameLikeModel,
    isFrameLike: derived.isFrameLike,
    isHeatPlane: derived.isHeatPlane,
    isThermalFrame: derived.isThermalFrame,
    isThermalTruss2d: derived.isThermalTruss2d,
    isThermalTruss3d: derived.isThermalTruss3d,
    labels: {
      addNodeAction: t.addNodeAction,
      branchCreated: t.branchCreated,
      deleteMemberAction: t.deleteMemberAction,
      deleteNodeAction: t.deleteNodeAction,
      editMemberAction: t.editMemberAction,
      editNodeAction: t.editNodeAction,
      memberCreated: t.memberCreated,
      memberDeleted: t.memberDeleted,
      memberRemoved: t.memberRemoved,
      nodeCreated: t.nodeCreated,
      nodeDeleted: t.nodeDeleted,
      selectTwoNodes: t.selectTwoNodes,
      spaceMemberDeleted: t.spaceMemberDeleted,
      spaceNodeDeleted: t.spaceNodeDeleted,
      toggleMemberAction: t.toggleMemberAction,
    },
    memberDraftNodes: workspace.memberDraftNodes,
    parametric: workspace.parametric,
    recordHistory,
    resetResults,
    roundValue: round,
    selectedElement: workspace.selectedElement,
    selectedNode: workspace.selectedNode,
    selectedTruss3dNodes: workspace.selectedTruss3dNodes,
    setFrameModel: workspace.setFrameModel,
    setHeatPlaneModel: workspace.setHeatPlaneModel,
    setMemberDraftNodes: workspace.setMemberDraftNodes,
    setMessage: workspace.setMessage,
    setPlaneModel: workspace.setPlaneModel,
    setSelectedElement: workspace.setSelectedElement,
    setSelectedNode: workspace.setSelectedNode,
    setSelectedTruss3dNodes: workspace.setSelectedTruss3dNodes,
    setSidebarSection: workspace.setSidebarSection,
    setSpring3dModel: workspace.setSpring3dModel,
    setStudyKind: workspace.setStudyKind,
    setThermalFrameModel: workspace.setThermalFrameModel,
    setThermalTruss3dModel: workspace.setThermalTruss3dModel,
    setThermalTrussModel: workspace.setThermalTrussModel,
    setTruss3dModel: workspace.setTruss3dModel,
    setTrussModel: workspace.setTrussModel,
    studyKind: workspace.studyKind,
    truss3dBatchLoadX: shell.truss3dBatchLoadX,
    truss3dBatchLoadY: shell.truss3dBatchLoadY,
    truss3dBatchLoadZ: shell.truss3dBatchLoadZ,
    truss3dModel: workspace.truss3dModel,
    trussModel: workspace.trussModel,
  });

  const gestureController = createWorkbenchTrussGestureController({
    studyKind: workspace.studyKind,
    isFrameLike: derived.isFrameLike,
    isBeam: derived.isBeam,
    isTorsion: derived.isTorsion,
    isHeatBar: derived.isHeatBar,
    isThermal: derived.isThermal,
    isThermalBar: derived.isThermalBar,
    truss3dLinkMode: workspace.truss3dLinkMode,
    truss3dModel: workspace.truss3dModel,
    trussBounds: derived.trussBounds,
    roundValue: round,
    selectedNode: workspace.selectedNode,
    selectedTruss3dNodes: workspace.selectedTruss3dNodes,
    memberDraftNodes: workspace.memberDraftNodes,
    draggingNode: workspace.draggingNode,
    dragHistoryCapturedRef: gestures.dragHistoryCapturedRef,
    dragFrameRef: gestures.dragFrameRef,
    pendingDragPointRef: gestures.pendingDragPointRef,
    setSidebarSection: workspace.setSidebarSection,
    setSelectedNode: workspace.setSelectedNode,
    setSelectedTruss3dNodes: workspace.setSelectedTruss3dNodes,
    setSelectedElement: workspace.setSelectedElement,
    setMemberDraftNodes: workspace.setMemberDraftNodes,
    setMessage: workspace.setMessage,
    setTruss3dLinkMode: workspace.setTruss3dLinkMode,
    setDraggingNode: workspace.setDraggingNode,
    setTruss3dModel: workspace.setTruss3dModel,
    setTrussModel: workspace.setTrussModel,
    setFrameModel: workspace.setFrameModel,
    setThermalFrameModel: workspace.setThermalFrameModel,
    resetResults,
    recordHistory,
    labels: {
      addNodeAction: t.addNodeAction,
      branchCreated: t.spaceBranchCreated,
      spaceNodeCreated: t.spaceNodeCreated,
      linkModeEnabled: t.linkModeEnabled,
      linkModeDisabled: t.linkModeDisabled,
      toggleMemberAction: t.toggleMemberAction,
      memberRemoved: t.memberRemoved,
      linkModeCompleted: t.linkModeCompleted,
      selectTwoNodes: t.selectTwoNodes,
      dragNodeAction: t.dragNodeAction,
    },
  });

  const frameLikeController = createWorkbenchFrameLikeEditController({
    labels: {
      editMaterial: t.editMaterial,
      editMemberAction: t.editMemberAction,
      editNodeAction: t.editNodeAction,
    },
    recordHistory,
    resetResults,
    selectedElement: workspace.selectedElement,
    selectedNode: workspace.selectedNode,
    isTorsion: derived.isTorsion,
    isHeatBar: derived.isHeatBar,
    isBeam: derived.isBeam,
    setActiveMaterial: workspace.setActiveMaterial,
    setAxialForm: workspace.setAxialForm,
    setParametric: workspace.setParametric,
    setTorsionModel: workspace.setTorsionModel,
    setHeatBarModel: workspace.setHeatBarModel,
    updateActiveBeam: workspace.studyKind === "thermal_beam_1d" ? workspace.setThermalBeamModel : workspace.setBeamModel,
    updateSelectedFrameNodeBase: structureController.updateSelectedFrameNode,
    updateSelectedFrameElementBase: structureController.updateSelectedFrameElement,
    assignSelectedFrameElementMaterialBase: structureController.assignSelectedFrameElementMaterial,
  });

  const applyTrussSuggestion = (suggestion: TrussSuggestion) => {
    recordHistory(t.applySuggestionAction);
    resetResults();
    workspace.setStudyKind("truss_2d");
    workspace.setSidebarSection("model");
    workspace.setSelectedElement(null);
    workspace.setSelectedNode(suggestion.nodeIndex);
    workspace.setMemberDraftNodes([]);

    if (suggestion.kind === "fix_support") {
      workspace.setTrussModel(current => ({
        ...current,
        nodes: current.nodes.map((node, index) =>
          index === suggestion.nodeIndex
            ? { ...node, [suggestion.axis === "x" ? "fix_x" : "fix_y"]: true }
            : node,
        ),
      }));
      workspace.setMessage(suggestion.axis === "x" ? t.suggestionAppliedSupportX : t.suggestionAppliedSupportY);
      return;
    }

    let connected = false;
    workspace.setTrussModel(current => {
      const nearestIndex = findNearestConnectableNode(current, suggestion.nodeIndex);
      if (nearestIndex === null) return current;
      connected = true;
      const material = current.materials?.[0];
      return {
        ...current,
        elements: [
          ...current.elements,
          {
            id: `e${current.elements.length}`,
            node_i: suggestion.nodeIndex,
            node_j: nearestIndex,
            area: workspace.parametric.area,
            youngs_modulus: material?.youngs_modulus ?? workspace.parametric.youngsModulusGpa * 1.0e9,
            material_id: material?.id,
          },
        ],
      };
    });
    workspace.setMessage(connected ? t.suggestionAppliedLink : t.suggestionNoLinkTarget);
  };

  return {
    ...materialController,
    ...structureController,
    ...gestureController,
    ...frameLikeController,
    applyTrussSuggestion,
  };
}
