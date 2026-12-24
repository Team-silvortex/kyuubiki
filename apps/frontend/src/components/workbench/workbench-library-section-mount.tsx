"use client";

import { useSyncExternalStore } from "react";
import { WorkbenchLibrarySidebar } from "@/components/workbench/library/workbench-library-sidebar";
import { CheckpointRecoveryPanel, type CheckpointRecoveryInvoker } from "./library/checkpoint-recovery-panel";
import type {
  JobRow,
  LibraryLabels,
  LibraryPanelTab,
  ModelRow,
  SampleRow,
  VersionRow,
} from "@/components/workbench/library/workbench-library-sidebar-types";
import type { ModelRecord, ModelVersionRecord, ProjectRecord, WorkflowCatalogEntry } from "@/lib/api";
import type { WorkbenchDownloadResult } from "@/components/workbench/workbench-export-controller";

type WorkbenchLibrarySectionMountProps = {
  language: string;
  invokeScriptAction: CheckpointRecoveryInvoker;
  labels: LibraryLabels & { offline: string; clusterHealth: string };
  refreshOfflineHealth?: () => Promise<void>;
  libraryTab: LibraryPanelTab;
  onLibraryTabChange: (tab: LibraryPanelTab) => void;
  sampleRows: SampleRow[];
  workflowCatalogEntries: WorkflowCatalogEntry[];
  workflowCatalogBusy: boolean;
  projects: ProjectRecord[];
  selectedProjectId: string | null;
  projectNameDraft: string;
  setProjectNameDraft: (value: string) => void;
  projectDescriptionDraft: string;
  setProjectDescriptionDraft: (value: string) => void;
  createProjectRecord: () => void;
  updateProjectRecord: () => void;
  deleteProjectRecord: () => void;
  downloadProjectBundleJson: () => Promise<WorkbenchDownloadResult>;
  downloadProjectBundleZip: () => Promise<WorkbenchDownloadResult>;
  navigation: import("@/lib/workbench/project-context").WorkbenchProjectContext["navigation"];
  openProjectScripts: () => import("@/lib/workbench/project-script-service").ProjectScriptSession;
  importProjectBundle: (file: File) => Promise<void>;
  selectedProjectModels: ModelRecord[];
  modelRows: ModelRow[];
  selectedModelId: string | null;
  loadedModelName: string;
  setLoadedModelName: (value: string) => void;
  saveModelVersion: (saveAs: boolean) => void;
  deleteSavedModelRecord: () => void;
  openSavedModel: (model: ModelRecord) => void;
  versionRows: VersionRow[];
  modelVersions: ModelVersionRecord[];
  selectedVersionId: string | null;
  renameSelectedVersion: () => void;
  deleteSelectedVersion: () => void;
  openSavedVersion: (version: ModelVersionRecord) => void;
  jobRows: JobRow[];
  jobCount: number;
  activeJobId: string | null;
  openHistoryJob: (jobId: string) => void;
  openSample: (href: string) => void;
  refreshWorkflowCatalog: () => Promise<void>;
  runWorkflowCatalogEntry: (workflowId: string) => void;
  refreshJobHistory: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  importModel: (file: File) => Promise<string | undefined>;
};

export function WorkbenchLibrarySectionMount({
  language,
  invokeScriptAction,
  refreshOfflineHealth,
  labels,
  libraryTab,
  onLibraryTabChange,
  sampleRows,
  workflowCatalogEntries,
  workflowCatalogBusy,
  projects,
  selectedProjectId,
  projectNameDraft,
  setProjectNameDraft,
  projectDescriptionDraft,
  setProjectDescriptionDraft,
  createProjectRecord,
  updateProjectRecord,
  deleteProjectRecord,
  downloadProjectBundleJson,
  downloadProjectBundleZip,
  importProjectBundle,
  navigation,
  openProjectScripts,
  selectedProjectModels,
  modelRows,
  selectedModelId,
  loadedModelName,
  setLoadedModelName,
  saveModelVersion,
  deleteSavedModelRecord,
  openSavedModel,
  versionRows,
  modelVersions,
  selectedVersionId,
  renameSelectedVersion,
  deleteSelectedVersion,
  openSavedVersion,
  jobRows,
  jobCount,
  activeJobId,
  openHistoryJob,
  openSample,
  refreshWorkflowCatalog,
  runWorkflowCatalogEntry,
  refreshJobHistory,
  refreshProjects,
  importModel,
}: WorkbenchLibrarySectionMountProps) {
  const opening = useSyncExternalStore(navigation.subscribe, navigation.current, navigation.current);
  return (
    <>
    <CheckpointRecoveryPanel language={language} invoke={invokeScriptAction} labels={labels}
      refreshOfflineHealth={refreshOfflineHealth} />
    <WorkbenchLibrarySidebar
      language={language}
      libraryTab={libraryTab}
      onLibraryTabChange={onLibraryTabChange}
      labels={labels}
      sampleRows={sampleRows}
      workflowCatalogEntries={workflowCatalogEntries}
      workflowCatalogBusy={workflowCatalogBusy}
      projects={projects}
      selectedProjectId={selectedProjectId}
      onSelectedProjectChange={(projectId) => {
        void invokeScriptAction("project/select", { projectId }).catch(() => {});
      }}
      projectNameDraft={projectNameDraft}
      onProjectNameDraftChange={setProjectNameDraft}
      projectDescriptionDraft={projectDescriptionDraft}
      onProjectDescriptionDraftChange={setProjectDescriptionDraft}
      onCreateProject={createProjectRecord}
      onUpdateProject={updateProjectRecord}
      onDeleteProject={deleteProjectRecord}
      onExportProjectJson={() => void downloadProjectBundleJson()}
      onExportProjectZip={() => void downloadProjectBundleZip()}
      opening={opening}
      openProjectScripts={openProjectScripts}
      onImportProjectBundle={(file) => {
        if (!file) return;
        void importProjectBundle(file);
      }}
      selectedProjectModelCount={selectedProjectModels.length}
      modelRows={modelRows}
      selectedModelId={selectedModelId}
      loadedModelName={loadedModelName}
      onLoadedModelNameChange={setLoadedModelName}
      onSaveModel={saveModelVersion}
      onDeleteSavedModel={deleteSavedModelRecord}
      onOpenSavedModel={(modelId) => {
        const model = selectedProjectModels.find((entry) => entry.model_id === modelId);
        if (model) openSavedModel(model);
      }}
      versionRows={versionRows}
      modelVersionCount={modelVersions.length}
      selectedVersionId={selectedVersionId}
      onRenameSelectedVersion={renameSelectedVersion}
      onDeleteSelectedVersion={deleteSelectedVersion}
      onOpenSavedVersion={(versionId) => {
        const version = modelVersions.find((entry) => entry.version_id === versionId);
        if (version) openSavedVersion(version);
      }}
      jobRows={jobRows}
      jobCount={jobCount}
      activeJobId={activeJobId}
      onOpenHistoryJob={openHistoryJob}
      onOpenSample={openSample}
      onRefreshWorkflowCatalog={() => void refreshWorkflowCatalog()}
      onRunWorkflowCatalog={runWorkflowCatalogEntry}
      onRefresh={() => {
        void refreshJobHistory();
        void refreshProjects();
      }}
      onImportModel={importModel}
    />
    </>
  );
}
