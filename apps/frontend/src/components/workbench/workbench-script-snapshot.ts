import type { WorkbenchScriptSnapshot } from "@/lib/scripting/workbench-script-runtime";
import { readWorkspaceStoreManifestResult } from "@/lib/workbench/store-manifest";
import { workbenchLibraryRecordSources } from "./workbench-library-record-source";
import type { WorkbenchRootState } from "./workbench-root-state";
import type { WorkbenchSession } from "./workbench-session-composition";

type ScriptContext = {
  workspaceState: Pick<WorkbenchRootState["workspaceState"],
    "studyKind" | "sidebarSection" | "studyTab" | "modelTab" | "modelToolsPage" | "libraryTab" |
    "systemPanelTab" | "systemDataTab" | "selectedProjectId" | "selectedModelId" | "selectedVersionId" |
    "loadedModelName" | "activeMaterial" | "selectedNode" | "selectedElement" | "selectedTruss3dNodes" |
    "memberDraftNodes" | "truss3dLinkMode" | "job" | "projects" | "resultRecords" | "message"
  >;
  shellState: Pick<WorkbenchRootState["shellState"],
    "language" | "theme" | "frontendRuntimeMode" | "immersiveViewport" | "immersiveToolDrawerOpen" |
    "immersiveToolTab" | "immersiveHelpDrawerOpen" | "truss3dProjectionMode" | "truss3dViewPreset" | "truss3dBoxSelectMode"
  >;
  runtime: Pick<WorkbenchRootState, "health" | "protocolAgents" | "runtimeRecovery">;
  session: Pick<WorkbenchSession, "workflowController" | "jobHistoryController" | "adminSecurityState" | "deferredJobHistory">;
};

// A public observation, not an undo snapshot. Enumerate fields and copy the two
// mutable lists so readers cannot change React state. Read the store on demand.
export function readWorkbenchScriptSnapshot(
  { workspaceState: workspace, shellState: shell, session, runtime }: ScriptContext, hasAnyResult: boolean,
): WorkbenchScriptSnapshot {
  const { workflowController: workflow, jobHistoryController: jobs, adminSecurityState: admin } = session;
  const store = readWorkspaceStoreManifestResult(workspace.selectedProjectId);
  return {
    studyKind: workspace.studyKind,
    sidebarSection: workspace.sidebarSection,
    studyTab: workspace.studyTab,
    modelTab: workspace.modelTab,
    modelToolsPage: workspace.modelToolsPage,
    workflowPanelTab: workflow.workflowPanelTab,
    libraryTab: workspace.libraryTab,
    systemPanelTab: workspace.systemPanelTab,
    systemDataTab: workspace.systemDataTab,
    language: shell.language,
    theme: shell.theme,
    frontendRuntimeMode: shell.frontendRuntimeMode,
    selectedProjectId: workspace.selectedProjectId,
    selectedModelId: workspace.selectedModelId,
    selectedVersionId: workspace.selectedVersionId,
    selectedAdminJobId: jobs.selectedAdminJobId,
    selectedAdminResultJobId: admin.selectedAdminResultJobId,
    adminFilterProjectId: admin.adminFilterProjectId,
    adminFilterModelVersionId: admin.adminFilterModelVersionId,
    loadedModelName: workspace.loadedModelName,
    activeMaterial: workspace.activeMaterial,
    selectedNode: workspace.selectedNode,
    selectedElement: workspace.selectedElement,
    selectedTruss3dNodeIndices: workspace.selectedTruss3dNodes.slice(),
    memberDraftNodeIndices: workspace.memberDraftNodes.slice(),
    immersiveViewport: shell.immersiveViewport,
    immersiveToolDrawerOpen: shell.immersiveToolDrawerOpen,
    immersiveToolTab: shell.immersiveToolTab ?? "node",
    immersiveHelpDrawerOpen: shell.immersiveHelpDrawerOpen,
    truss3dProjectionMode: shell.truss3dProjectionMode,
    truss3dViewPreset: shell.truss3dViewPreset,
    truss3dBoxSelectMode: shell.truss3dBoxSelectMode,
    truss3dLinkMode: workspace.truss3dLinkMode,
    hasResult: hasAnyResult,
    jobStatus: workspace.job?.status ?? null,
    projectCount: workspace.projects?.length ?? 0,
    projectCatalogLoaded: Boolean(workbenchLibraryRecordSources.sourceOf(workspace.projects)),
    projectCatalogReadFailed: runtime.runtimeRecovery?.issues.some((issue) => issue.channel === "projects") === true,
    jobHistoryCount: session.deferredJobHistory?.length ?? 0,
    resultCount: workspace.resultRecords?.length ?? 0,
    protocolAgentCount: runtime.protocolAgents?.length ?? 0,
    healthStatus: runtime.health?.status ?? null,
    storeManifestEntryCount: store.manifest.entries.length,
    storeManifestReadable: store.readable,
    message: workspace.message,
  };
}
