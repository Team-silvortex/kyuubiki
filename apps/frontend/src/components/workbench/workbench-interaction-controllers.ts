"use client";

import type { WorkbenchEditorHistory } from "./workbench-editor-history";
import { useWorkbenchAssistantAuditController } from "@/components/workbench/workbench-assistant-audit-controller";
import { createWorkbenchUiActionController } from "@/components/workbench/workbench-ui-action-controller";
import { exitWorkbenchViewportFullscreen, getWindowImmersiveTarget, isWorkbenchViewportFullscreen, requestWorkbenchViewportFullscreen } from "./workbench-fullscreen";
import { withWorkbenchFeedbackInvalidation } from "./workbench-feedback";
import type { WorkbenchRootState } from "./workbench-root-state";
import type { WorkbenchSession } from "./workbench-session-composition";

type InteractionContext = {
  workspace: WorkbenchRootState["workspaceState"];
  shell: WorkbenchRootState["shellState"];
  runtime: Pick<WorkbenchRootState, "protocolAgents" | "viewportPanelRef">;
  editorHistory: WorkbenchEditorHistory;
  session: Pick<WorkbenchSession, "workflowController" | "jobHistoryController" | "adminSecurityState">;
  toggleTruss3dLinkMode: () => void;
};

export function useWorkbenchInteractionControllers({
  workspace, shell, session, runtime, editorHistory, toggleTruss3dLinkMode,
}: InteractionContext) {
  const { workflowController: workflow, jobHistoryController: jobs, adminSecurityState: admin } = session;
  const { language, t } = shell;

  const assistantAudit = useWorkbenchAssistantAuditController({
    language,
    scriptRecordingMode: admin.scriptRecordingMode,
    frontendRuntimeMode: shell.frontendRuntimeMode,
    directMeshEndpointsText: shell.directMeshEndpointsText,
    controlPlaneApiToken: shell.controlPlaneApiToken,
    clusterApiToken: shell.clusterApiToken,
    directMeshApiToken: shell.directMeshApiToken,
    protocolAgents: runtime.protocolAgents,
    studyKind: workspace.studyKind,
    selectedProjectId: workspace.selectedProjectId,
    selectedModelId: workspace.selectedModelId,
    selectedVersionId: workspace.selectedVersionId,
    immersiveViewport: shell.immersiveViewport,
  });

  const toggleImmersiveViewport = async () => {
    // Suspense may clear the React ref while a fullscreen tool chunk is loading.
    const target = runtime.viewportPanelRef.current ?? getWindowImmersiveTarget(document);
    try {
      if (!target) throw new Error("viewport:unavailable");
      if (isWorkbenchViewportFullscreen(document, target)) {
        await exitWorkbenchViewportFullscreen(document, target);
        workspace.setMessage(t.immersiveModeDisabled);
      } else {
        await requestWorkbenchViewportFullscreen(document, target);
        workspace.setSidebarSection("model");
        workspace.setModelTab("tools");
        workspace.setModelToolsPage("studio");
        shell.setImmersiveToolDrawerOpen(true);
        workspace.setMessage(t.immersiveModeEnabled);
      }
    } catch (error) {
      workspace.setMessage(error instanceof Error ? error.message : t.initialFailed);
      throw error;
    }
  };

  const uiActionController = createWorkbenchUiActionController({
    workflowCatalogLength: workflow.workflowCatalog.length,
    workflowCatalogBusy: workflow.workflowCatalogBusy,
    selectedProjectId: workspace.selectedProjectId,
    selectedVersionId: workspace.selectedVersionId,
    adminFilterProjectId: admin.adminFilterProjectId,
    adminFilterModelVersionId: admin.adminFilterModelVersionId,
    systemDataTab: workspace.systemDataTab,
    truss3dLinkMode: workspace.truss3dLinkMode,
    immersiveViewport: shell.immersiveViewport,
    setSidebarSection: workspace.setSidebarSection,
    setStudyTab: workspace.setStudyTab,
    setModelTab: workspace.setModelTab,
    setModelToolsPage: workspace.setModelToolsPage,
    setLibraryTab: workspace.setLibraryTab,
    setWorkflowPanelTab: workflow.setWorkflowPanelTab,
    setSystemPanelTab: workspace.setSystemPanelTab,
    setSystemDataTab: workspace.setSystemDataTab,
    setAdminFilterProjectId: admin.setAdminFilterProjectId,
    setAdminFilterModelVersionId: admin.setAdminFilterModelVersionId,
    setSelectedAdminJobId: withWorkbenchFeedbackInvalidation(workspace.feedback, jobs.setSelectedAdminJobId),
    setSelectedAdminResultJobId: withWorkbenchFeedbackInvalidation(workspace.feedback, admin.setSelectedAdminResultJobId),
    setTruss3dViewPreset: shell.setTruss3dViewPreset,
    setTruss3dProjectionMode: shell.setTruss3dProjectionMode,
    setTruss3dBoxSelectMode: shell.setTruss3dBoxSelectMode,
    setTruss3dShowGrid: shell.setTruss3dShowGrid,
    setTruss3dShowLabels: shell.setTruss3dShowLabels,
    setTruss3dShowNodes: shell.setTruss3dShowNodes,
    setImmersiveToolDrawerOpen: shell.setImmersiveToolDrawerOpen,
    setImmersiveHelpDrawerOpen: shell.setImmersiveHelpDrawerOpen,
    setImmersiveToolTab: shell.setImmersiveToolTab,
    setTruss3dFocusRequestVersion: shell.setTruss3dFocusRequestVersion,
    setTruss3dResetRequestVersion: shell.setTruss3dResetRequestVersion,
    refreshWorkflowCatalog: workflow.refreshWorkflowCatalog,
    recordManualDslAction: assistantAudit.recordManualDslAction,
    toggleTruss3dLinkMode,
    toggleImmersiveViewport,
  });

  return {
    editorHistory,
    assistantAudit,
    toggleImmersiveViewport,
    uiActionController,
  };
}
