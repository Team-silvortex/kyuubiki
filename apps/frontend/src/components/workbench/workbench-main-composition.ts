"use client";

import { useRef } from "react";
import { createWorkbenchAssistantActions, useWorkbenchAssistantSession } from "./workbench-assistant-execution";
import { bindWorkbenchBeamEditor } from "./workbench-beam-editor";
import { bindHarnessEditor } from "./workbench-harness-editor";
import { bindWorkbenchStudyExchange } from "./workbench-study-host";
import { defaultAxial, defaultElectrostaticPlaneQuad, defaultElectrostaticPlaneTriangle, defaultPlaneTriangle,
  defaultHeatPlaneTriangle, defaultTruss3d } from "./workbench-defaults";
import type { ModelBatchDraftCache } from "./model/workbench-model-batch-draft";
import { createMeshEdits } from "./workbench-mesh-edits";
import { createWorkbenchEditControllers } from "@/components/workbench/workbench-edit-controllers";
import { useWorkbenchFlowControllers } from "@/components/workbench/workbench-flow-controllers";
import { buildWorkbenchFlowComposition } from "@/components/workbench/workbench-flow-composition";
import { buildWorkbenchMainShellComposition, type WorkbenchDownloads } from "@/components/workbench/workbench-main-shell-composition";
import { buildWorkbenchModelContent } from "@/components/workbench/workbench-model-content";
import { buildWorkbenchModelContentComposition } from "@/components/workbench/workbench-model-content-composition";
import { useWorkbenchInteractionControllers } from "@/components/workbench/workbench-interaction-controllers";
import { buildWorkbenchSidebarComposition } from "@/components/workbench/workbench-sidebar-composition";
import { applyStudyKindSelection } from "@/components/workbench/workbench-study-kind-controller";
import { useWorkbenchStudyShellController } from "@/components/workbench/workbench-study-shell-controller";

import type { WorkbenchRootState } from "./workbench-root-state";
import type { WorkbenchServices } from "./workbench-controller-services";
import type { WorkbenchSession } from "./workbench-session-composition";
import type { useWorkbenchStudyResultDerived } from "./workbench-study-result-derived";
import type { useWorkbenchResultWindowController } from "./workbench-result-window-controller";
import type { ModelToolsPage, StudyPanelTab } from "./workbench-types";
import { round } from "./workbench-truss-helpers";
import { localMaterialLabel } from "./workbench-result-helpers";

type WorkbenchMainCompositionProps = {
  root: WorkbenchRootState;
  session: WorkbenchSession;
  services: WorkbenchServices;
  studyResultDerived: ReturnType<typeof useWorkbenchStudyResultDerived>;
  handleCanvasStageScroll: ReturnType<typeof useWorkbenchResultWindowController>["handleCanvasStageScroll"];
  resultWindowMaxTotal: number;
  downloads: WorkbenchDownloads;
};

const fieldChoices = {triangle:defaultElectrostaticPlaneTriangle, quad:defaultElectrostaticPlaneQuad};

export function useWorkbenchMainComposition({
  root, session, services, studyResultDerived, handleCanvasStageScroll, resultWindowMaxTotal, downloads,
}: WorkbenchMainCompositionProps) {
  const { shellState: shell, workspaceState: workspace } = root;
  const assistantSession = useWorkbenchAssistantSession(workspace, shell, session);
  const { recordHistory } = root.editorHistory;
  const modelBatchDraftCache = useRef<ModelBatchDraftCache>(null);
  const { openModelVersionById } = session.projectFlows.projectStorageController;

  const editControllers = createWorkbenchEditControllers({
    workspace, shell, gestures: root.runtimeGuards, derived: studyResultDerived, recordHistory,
  });
  const interactionControllers = useWorkbenchInteractionControllers({
    workspace, shell, session, runtime: root,
    editorHistory: root.editorHistory,
    toggleTruss3dLinkMode: editControllers.toggleTruss3dLinkMode,
  });
  const { uiActionController } = interactionControllers;

  const selectStudyKind = (nextStudyKind: typeof workspace.studyKind) => {
    recordHistory(shell.t.changeStudyType);
    applyStudyKindSelection({
      currentStudyKind: workspace.studyKind,
      nextStudyKind,
      setStudyKind: workspace.setStudyKind,
      resetActiveResult: workspace.resetActiveResult,
      resetHandlers: studyKindResetHandlers,
    });
  };

  function openWorkspaceStudy(tab: StudyPanelTab = "controls") {
    workspace.setSidebarSection("model");
    workspace.setModelTab("tools");
    workspace.setModelToolsPage("study");
    workspace.setStudyTab(tab);
  }

  const study = useWorkbenchStudyShellController({
    shellState: shell, workspaceState: workspace, studyResultDerived, recordHistory, openWorkspaceStudy,
  });

  const {
    currentStudyFamilyHint, currentStudyFamilyLabel, studyControlsRows, studyDomainOptions,
    studyKindOptionGroups, studyKindResetHandlers, truss3dTreeRows,
  } = study;

  const handleModelToolsPageChange = (page: ModelToolsPage) => {
    uiActionController.handleModelToolsPageChange(page, workspace.modelTab);
  };

  const meshEdits = createMeshEdits(workspace, (kind, metadataOnly) => {
    recordHistory(kind === "node" ? shell.t.editNodeAction : shell.t.editMemberAction);
    if (!metadataOnly) workspace.resetActiveResult();
  });
  const flowControllers = useWorkbenchFlowControllers(
    buildWorkbenchFlowComposition({
      workspaceState: workspace, shellState: shell, runtime: root, session, services,
      interactionControllers, studyResultDerived, study, openWorkspaceStudy,
      selectionController: meshEdits?.sets,
      applyTrussSuggestion: editControllers.applyTrussSuggestion,
      downloadResultCsv: downloads.downloadResultCsv,
    }),
    assistantSession,
  );
  const { primaryActionsController } = flowControllers;

  const content = buildWorkbenchModelContent(
    buildWorkbenchModelContentComposition({
      batchModelController: flowControllers.batchModelController,
      modelBatchDraftCache,
      t: shell.t,
      shellState: shell,
      workspaceState: workspace,
      studyResultDerived,
      editControllers,
      primaryActionsController,
      studyDomainOptions,
      studyKindOptionGroups,
      selectStudyKind,
      studyControlsRows,
      isPending: root.isPending,
      currentStudyFamilyHint,
      currentStudyFamilyLabel,
      truss3dTreeRows,
      handleUndo: root.editorHistory.handleUndo,
      handleRedo: root.editorHistory.handleRedo,
      round,
      localMaterialLabel,
    }),
  );

  const sidebarMountProps = buildWorkbenchSidebarComposition({
    shellState: shell, workspaceState: workspace, runtime: root, session, study, content,
    studyResultDerived, interactionControllers, flowControllers,
    storeBackendService: services.storeBackendService,
    selectStudyKind, handleModelToolsPageChange,
  });

  const mainShellMountProps = buildWorkbenchMainShellComposition({
    shellState: shell, workspaceState: workspace, runtime: root, guards: root.runtimeGuards, session,
    study, studyResultDerived, editControllers, interactionControllers, flowControllers,
    modelBatchDraftCache, immersiveStudyContent: content.modelStudyContent,
    downloads, handleCanvasStageScroll, resultWindowMaxTotal,
    assistantActions: createWorkbenchAssistantActions(
      assistantSession, root.editorHistory, flowControllers.invokeScriptAction, shell.language, workspace.setMessage,
    ),
  });

  return {
    onEditIntent: assistantSession.takeOver,
    studyExchange: bindWorkbenchStudyExchange(root, services.studyReadback),
    documents: services.documents,
    headlessWorkflow: services.headlessWorkflow,
    automation: {
      cases: flowControllers.cases?.series ?? null,
      harnessEditor: () => bindHarnessEditor(workspace, () => recordHistory(shell.t.importAction), shell),
      truss3d: workspace.truss3dModel,
      pristineTruss3d: workspace.truss3dModel===defaultTruss3d,
      projectionWorkspace: {
        projectContext: workspace.projectContext, job: workspace.job, result: workspace.result,
        planeModel: workspace.planeModel, heatPlaneModel: workspace.heatPlaneModel, activeMaterial: workspace.activeMaterial,
        history: workspace.undoStack,
        starter: {
          pristine: workspace.axialForm===defaultAxial && workspace.planeModel===defaultPlaneTriangle &&
            workspace.heatPlaneModel===defaultHeatPlaneTriangle && !workspace.undoStack.length && !workspace.redoStack.length,
          choices: fieldChoices,
        },
      },
      ...bindWorkbenchBeamEditor(workspace, {
        fetchModel: id => services.projectLibraryBackendService.fetchModel(id),
        fetchJob: id => services.adminDataBackendService.fetchJob(id),
        openVersion: openModelVersionById,
      }),
      projectId: workspace.selectedProjectId,
      modelId: workspace.selectedModelId,
      versionId: workspace.selectedVersionId,
      read: flowControllers.readAutomationSnapshot,
      invoke: flowControllers.invokeScriptAction,
    },
    meshEdits: meshEdits ? { ...meshEdits, cases: flowControllers.cases } : null,
    sidebarMountProps,
    mainShellMountProps,
  };
}
