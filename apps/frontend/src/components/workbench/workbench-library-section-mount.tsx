"use client";

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { WorkbenchLibrarySidebar } from "@/components/workbench/library/workbench-library-sidebar";
import { CheckpointRecoveryPanel, type CheckpointRecoveryInvoker } from "./library/checkpoint-recovery-panel";
import { projectScriptCopy } from "./library/project-script-copy";
import { selectWorkbenchLibraryProject } from "./workbench-script-project-model-controller";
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
  labels: LibraryLabels & { defaultProject: string; offline: string; clusterHealth: string };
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
  historyRead: import("./workbench-job-history-controller").HistoryReadState;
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
  historyRead,
  importModel,
}: WorkbenchLibrarySectionMountProps) {
  const opening = useSyncExternalStore(navigation.subscribe, navigation.current, navigation.current);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const decision = useRef<((discard: boolean) => void) | null>(null);
  const copy = projectScriptCopy(language);

  // A warm editor may predate the study Hub is handing over. Read only job
  // history: publishing the project catalog would reset unsaved text fields.
  useLayoutEffect(() => {
    if (libraryTab === "results" || libraryTab === "jobs") void refreshJobHistory();
  }, [libraryTab, selectedProjectId, refreshJobHistory]);

  // The embedded Workbench cannot rely on window.confirm being displayed.
  function confirmDiscard() {
    return new Promise<boolean>(resolve => {
      const dialog = discardDialog.current;
      if (!dialog || dialog.open) return resolve(false);
      dialog.showModal();
      decision.current = resolve;
    });
  }
  function finishDiscard(discard: boolean) {
    const resolve = decision.current;
    decision.current = null;
    discardDialog.current?.close();
    resolve?.(discard);
  }
  useLayoutEffect(() => () => finishDiscard(false),
    [projects, selectedProjectId, projectNameDraft, projectDescriptionDraft, libraryTab, opening]);

  return (
    <>
    <dialog ref={discardDialog} className="store-approval" aria-label={copy.confirmDiscard}
      data-project-discard onCancel={() => finishDiscard(false)}>
      <h3>{copy.confirmDiscard}</h3>
      <p>{labels.projectNameField} / {labels.projectDescriptionField}</p>
      <div className="button-row">
        <button type="button" className="ghost-button" onClick={() => finishDiscard(false)}>{copy.cancel}</button>
        <button type="button" className="primary-button" onClick={() => finishDiscard(true)}>{copy.discard}</button>
      </div>
    </dialog>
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
        void selectWorkbenchLibraryProject({ projects, selectedProjectId, projectNameDraft, projectDescriptionDraft,
          defaultProjectLabel: labels.defaultProject },
          projectId, invokeScriptAction, confirmDiscard).catch(() => {});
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
      historyRead={historyRead}
      activeJobId={activeJobId}
      onOpenHistoryJob={openHistoryJob}
      onOpenSample={openSample}
      onRefreshWorkflowCatalog={() => void refreshWorkflowCatalog()}
      onRunWorkflowCatalog={runWorkflowCatalogEntry}
      onRefresh={() => void refreshJobHistory()}
      onImportModel={importModel}
    />
    </>
  );
}
