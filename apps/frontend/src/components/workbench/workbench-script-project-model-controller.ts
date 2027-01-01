"use client";

import type {
  WorkbenchModelCreateInput,
  WorkbenchProjectLibraryBackendService,
} from "@/lib/workbench/project-library-backend-service-core";
import { leseInventory } from "@/lib/projects/project-lese";
import type { WorkbenchDownloadResult } from "@/components/workbench/workbench-export-controller";
import type { ModelVersionRecord, ProjectRecord } from "@/lib/api/project-types";
import type { WorkbenchProjectContext, WorkbenchProjectRefresh } from "@/lib/workbench/project-context";
import type { CheckpointRecovery, CheckpointVersionOpener } from "@/lib/workbench/checkpoint-recovery";
import type { RemoveConfirmedWorkbenchLibraryRecord } from "./workbench-library-record-recovery";
import { workbenchLibraryRecordSources } from "./workbench-library-record-source";
import { isWorkbenchAdminRecordSourceCurrent } from "./workbench-admin-record-source";
import { getWorkbenchAdminRecordSourceChangedLabel } from "./workbench-admin-record-source-copy";
import { workbenchProjectContextChangedError } from "@/lib/workbench/project-context";
import { prepareCurrentSolidWorkflow, solidFaceAction } from "@/lib/workbench/solid-face-workspace";
import { captureWorkbenchLibraryWriteSource, type WorkbenchLibraryWriteKind } from "./workbench-library-write-source";
import { getWorkbenchLibraryMutations, resolveWorkbenchLibraryMutationTarget, WorkbenchLibraryWritePendingError } from "./workbench-library-mutations";
import { getWorkbenchLibraryMutationPendingLabel } from "./workbench-library-mutation-copy";

type ScriptProjectModelControllerDeps = {
  signal?: AbortSignal;
  language?: string;
  checkpointRecovery?: CheckpointRecovery;
  openModelVersionById?: CheckpointVersionOpener;
  projectContext: WorkbenchProjectContext;
  removeConfirmedLibraryRecord: RemoveConfirmedWorkbenchLibraryRecord;
  action: string;
  payload: Record<string, unknown>;
  projects: ProjectRecord[];
  modelVersions: ModelVersionRecord[];
  selectedProjectId: string | null;
  selectedModelId: string | null;
  selectedVersionId: string | null;
  projectNameDraft: string;
  projectDescriptionDraft: string;
  getProjectDraftRevision?: () => number;
  loadedModelName: string;
  activeMaterial: string;
  studyKind: string;
  setSelectedProjectId: (value: string | null) => void;
  setProjectNameDraft: (value: string) => void;
  setProjectDescriptionDraft: (value: string) => void;
  setSelectedModelId: (value: string | null) => void;
  setSelectedVersionId: (value: string | null) => void;
  setModelVersions: (value: any[]) => void;
  setLoadedModelName: (value: string) => void;
  setActiveMaterial: (value: string) => void;
  refreshProjects: WorkbenchProjectRefresh;
  onActiveProjectReconfirmed?: () => void;
  refreshVersions: (modelId: string) => Promise<void>;
  downloadProjectBundleJson: () => Promise<WorkbenchDownloadResult>;
  downloadProjectBundleZip: () => Promise<WorkbenchDownloadResult>;
  generateModel: () => void;
  generatePanelModel: () => void;
  runPanelCheck?: (action: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  panelEdgeAction?: (action: string, payload: Record<string, unknown>) => Record<string, unknown>;
  serializeCurrentModel: () => Record<string, unknown>;
  projectLibraryBackendService: WorkbenchProjectLibraryBackendService;
  projectRequiredLabel: string;
  defaultProjectLabel: string;
  projectCreatedLabel: string;
  projectUpdatedLabel: string;
  projectDeletedLabel: string;
  noSavedModelsLabel: string;
  noVersionsLabel: string;
  modelCreatedLabel: string;
  modelSavedLabel: string;
  modelDeletedLabel: string;
  versionRenamedLabel: string;
  versionDeletedLabel: string;
  setMessage: (value: string) => void;
};

type ProjectDraft = Pick<ScriptProjectModelControllerDeps,
  "projects" | "selectedProjectId" | "projectNameDraft" | "projectDescriptionDraft" | "defaultProjectLabel">;

function cleanProjectDraft({ projects, selectedProjectId, projectNameDraft, projectDescriptionDraft, defaultProjectLabel }: ProjectDraft) {
  if (selectedProjectId === null)
    return (projectNameDraft === "" || projectNameDraft === defaultProjectLabel) && projectDescriptionDraft === "";
  const saved = projects.find(row => row.project_id === selectedProjectId);
  return !!saved && projectNameDraft === saved.name && projectDescriptionDraft === (saved.description ?? "");
}

export async function selectWorkbenchLibraryProject(
  draft: ProjectDraft,
  projectId: string | null,
  invoke: (action: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>,
  confirmDiscard: () => Promise<boolean>,
) {
  // Only the manual picker may ask to discard edits. Hub handoffs must never ask on its behalf.
  if (!cleanProjectDraft(draft) && !await confirmDiscard()) return;
  return invoke("project/select", { projectId });
}

async function executeWorkbenchScriptProjectModelAction({
  signal,
  language = "en",
  checkpointRecovery,
  openModelVersionById,
  projectContext,
  removeConfirmedLibraryRecord,
  action,
  payload,
  projects,
  modelVersions,
  selectedProjectId,
  selectedModelId,
  selectedVersionId,
  projectNameDraft,
  projectDescriptionDraft,
  getProjectDraftRevision,
  loadedModelName,
  activeMaterial,
  studyKind,
  setSelectedProjectId,
  setProjectNameDraft,
  setProjectDescriptionDraft,
  setSelectedModelId,
  setSelectedVersionId,
  setModelVersions,
  setLoadedModelName,
  setActiveMaterial,
  refreshProjects,
  onActiveProjectReconfirmed,
  refreshVersions,
  downloadProjectBundleJson,
  downloadProjectBundleZip,
  generateModel,
  generatePanelModel,
  runPanelCheck,
  panelEdgeAction,
  serializeCurrentModel,
  projectLibraryBackendService,
  projectRequiredLabel,
  defaultProjectLabel,
  projectCreatedLabel,
  projectUpdatedLabel,
  projectDeletedLabel,
  noSavedModelsLabel,
  noVersionsLabel,
  modelCreatedLabel,
  modelSavedLabel,
  modelDeletedLabel,
  versionRenamedLabel,
  versionDeletedLabel,
  setMessage,
}: ScriptProjectModelControllerDeps): Promise<Record<string, unknown> | null> {
  const whileOwned = (current: () => boolean) => () => !signal?.aborted && current();
  const captureWriteSource = (kind: WorkbenchLibraryWriteKind) => {
    try {
      return captureWorkbenchLibraryWriteSource({ kind, projectId: selectedProjectId, modelId: selectedModelId,
        versionId: selectedVersionId, projects, versions: modelVersions, projectContext,
        sourceChangedLabel: getWorkbenchAdminRecordSourceChangedLabel(language) });
    } catch (error) {
      if (projectContext.capture()()) setMessage(error instanceof Error ? error.message : String(error));
      throw error;
    }
  };
  switch (action) {
    case "model/listPendingSaves":
    case "model/checkPendingSave":
    case "model/openRecoveredSave":
    case "model/acknowledgeSave": {
      if (!checkpointRecovery) throw new Error("checkpoint:recovery_unavailable");
      if (action === "model/listPendingSaves") return { ok: true, action, pending: await checkpointRecovery.list() };
      const key = payload.key as string;
      if (action === "model/checkPendingSave") return { ok: true, action, checkpoint: await checkpointRecovery.check(key) };
      if (action === "model/acknowledgeSave") return { ok: true, action, checkpoint: await checkpointRecovery.acknowledge(key) };
      if (!openModelVersionById) throw new Error("checkpoint:recovery_unavailable");
      const isCurrent = whileOwned(projectContext.beginDraftAction());
      return { ok: true, action, checkpoint: await checkpointRecovery.open(key, async (id, guard, owner) => {
        if (!isCurrent()) throw new Error("checkpoint:context_changed");
        // A different window may have added this model. Project export uses the
        // catalog, so never attach the recovered version to a stale model list.
        let fresh: ProjectRecord[] | undefined;
        await refreshProjects(false, undefined, {
          preserveSelection: true,
          accept: rows => {
            const models = rows.find(p => p.project_id === owner.project_id)?.models;
            if (!isCurrent() || !Array.isArray(models)) return false;
            const matches = models.filter(m => m?.model_id === owner.model_id);
            return matches.length === 1 && matches[0].project_id === owner.project_id;
          },
          onValidated: rows => { fresh = rows; },
        });
        if (!isCurrent()) throw new Error("checkpoint:context_changed");
        const source = workbenchLibraryRecordSources.sourceOf(fresh);
        if (!isWorkbenchAdminRecordSourceCurrent(source, source)) throw new Error("checkpoint:catalog_unavailable");
        return openModelVersionById(id, async version => {
          signal?.throwIfAborted();
          await guard(version);
          signal?.throwIfAborted();
          if (!isWorkbenchAdminRecordSourceCurrent(source, source)) throw new Error("checkpoint:context_changed");
        });
      }) };
    }
    case "project/listScripts": {
      if (Object.keys(payload).length) throw new Error("project/listScripts: unexpected parameters");
      const project = projects.find(item => item.project_id === selectedProjectId);
      if (!project || !selectedProjectId) throw new Error(projectRequiredLabel);
      if (!projectLibraryBackendService.scripts) throw new Error("project:script_service_unavailable");
      const ownsSource = captureWriteSource("project");
      const isCurrent = whileOwned(projectContext.captureBinding());
      const models = project.models ?? [];
      if (models.some(m => m.project_id !== selectedProjectId)) throw workbenchProjectContextChangedError();
      const session = projectLibraryBackendService.scripts.open(selectedProjectId,
        models.map(m => m.model_id), () => isCurrent() && ownsSource());
      const snapshot = await session.read();
      if (!isCurrent() || !ownsSource() || snapshot.project_id !== selectedProjectId) throw workbenchProjectContextChangedError();
      return { ok: true, action, projectId: selectedProjectId, revision: snapshot.revision,
        scripts: leseInventory(snapshot.lese) };
    }
    case "project/create": {
      const ownsSource = captureWriteSource("createProject");
      const isCurrent = whileOwned(projectContext.begin());
      const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : defaultProjectLabel;
      const description = typeof payload.description === "string" ? payload.description : "";
      const created = await projectLibraryBackendService.createProject({ name, description });
      if (!ownsSource()) return { ok: true, action, projectId: created.project.project_id, contextChanged: true };
      await refreshProjects(false, undefined, { preserveSelection: true });
      if (!isCurrent() || !ownsSource()) return { ok: true, action, projectId: created.project.project_id, contextChanged: true };
      setSelectedProjectId(created.project.project_id);
      setSelectedModelId(null);
      setSelectedVersionId(null);
      setModelVersions([]);
      setProjectNameDraft(created.project.name);
      setProjectDescriptionDraft(created.project.description ?? "");
      setMessage(projectCreatedLabel);
      return { ok: true, action, projectId: created.project.project_id };
    }
    case "project/select": {
      const projectId = typeof payload.projectId === "string" ? payload.projectId.trim() : null;
      let project = projects?.find((entry) => entry.project_id === projectId);
      const reopen = payload.preserveIfActive === true;
      if (reopen && (!projectId || projectId !== payload.projectId)) throw new Error(projectRequiredLabel);
      if (!reopen && !project && payload.projectId !== null) throw new Error(projectRequiredLabel);
      const current = whileOwned(projectContext.capture());
      if (!current()) throw workbenchProjectContextChangedError();
      const source = workbenchLibraryRecordSources.sourceOf(projects);
      if ((reopen || project) && !isWorkbenchAdminRecordSourceCurrent(source, source)) {
        const message = `WORKBENCH_RECORD_SOURCE_CHANGED: ${getWorkbenchAdminRecordSourceChangedLabel(language)}`;
        setMessage(message);
        throw new Error(message);
      }
      if (reopen) {
        const active = projectContext.current();
        if (active.projectId !== selectedProjectId) throw workbenchProjectContextChangedError();
        const same = selectedProjectId === projectId;
        if (!same) {
          // captureDraft only detects later edits. A bound editor is not proof of a clean checkpoint.
          if (active.modelId || active.versionId || selectedModelId || selectedVersionId || projectContext.navigation.current())
            throw workbenchProjectContextChangedError();
          if (!cleanProjectDraft({ projects, selectedProjectId, projectNameDraft, projectDescriptionDraft, defaultProjectLabel }))
            throw workbenchProjectContextChangedError();
        }
        const draftCurrent = projectContext.captureDraft();
        const revision = getProjectDraftRevision?.();
        const canApply = () => current() && isWorkbenchAdminRecordSourceCurrent(source, source) &&
          (same || (draftCurrent() && getProjectDraftRevision?.() === revision)) &&
          (payload.validUntil === undefined || (typeof payload.validUntil === "number" && Date.now() < payload.validUntil));
        // Publishing a catalog reinitializes the project text fields, even with preserveSelection.
        // Confirm the active ID on the validated read without publishing it.
        let fresh: readonly ProjectRecord[] | undefined;
        await refreshProjects(false, undefined, {
          preserveSelection: true,
          accept: rows => {
            if (!same && rows.some(row => row.project_id === projectId)) return canApply();
            fresh = rows;
            return false;
          },
          onValidated: rows => {
            if (isWorkbenchAdminRecordSourceCurrent(workbenchLibraryRecordSources.sourceOf(rows), source)) fresh = rows;
          },
        });
        if (!canApply()) throw workbenchProjectContextChangedError();
        if (!fresh) throw new Error("handoff:catalog_unavailable");
        project = fresh.find(row => row.project_id === projectId);
        if (!project) throw new Error("handoff:project_not_found");
        if (same) {
          // No selection change to wake a history panel left open across handoffs.
          onActiveProjectReconfirmed?.();
          return { ok: true, action, projectId };
        }
      }
      // Choosing a project does not load geometry, even when another backend reused its ID.
      projectContext.begin();
      projectContext.update({ projectId: project?.project_id ?? null, modelId: null, versionId: null });
      setSelectedModelId(null);
      setSelectedVersionId(null);
      setModelVersions([]);
      setSelectedProjectId(project?.project_id ?? null);
      setProjectNameDraft(project?.name ?? "");
      setProjectDescriptionDraft(project?.description ?? "");
      return { ok: true, action, projectId: project?.project_id ?? null };
    }
    case "project/updateSelected": {
      if (!selectedProjectId) {
        throw new Error(projectRequiredLabel);
      }
      const ownsSource = captureWriteSource("project");
      const isCurrent = whileOwned(projectContext.begin());
      const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : projectNameDraft || defaultProjectLabel;
      const description = typeof payload.description === "string" ? payload.description : projectDescriptionDraft;
      await projectLibraryBackendService.updateProject(selectedProjectId, { name, description });
      if (!ownsSource()) return { ok: true, action, projectId: selectedProjectId, contextChanged: true };
      await refreshProjects(false, undefined, { preserveSelection: true });
      if (!isCurrent() || !ownsSource()) return { ok: true, action, projectId: selectedProjectId, contextChanged: true };
      setProjectNameDraft(name);
      setProjectDescriptionDraft(description);
      setMessage(projectUpdatedLabel);
      return { ok: true, action, projectId: selectedProjectId };
    }
    case "project/deleteSelected": {
      if (!selectedProjectId) {
        throw new Error(projectRequiredLabel);
      }
      const ownsSource = captureWriteSource("project");
      const isCurrent = whileOwned(projectContext.begin());
      await projectLibraryBackendService.deleteProject(selectedProjectId);
      if (!ownsSource()) return { ok: true, action, projectId: selectedProjectId, contextChanged: true };
      const contextChanged = !isCurrent();
      removeConfirmedLibraryRecord("projectId", selectedProjectId);
      if (projectContext.detachDeleted("projectId", selectedProjectId)) {
        setSelectedProjectId(null);
        setSelectedModelId(null);
        setSelectedVersionId(null);
        setModelVersions([]);
      }
      const ownsFeedback = whileOwned(projectContext.capture());
      await refreshProjects(false, undefined, { preserveSelection: true });
      if (contextChanged || !ownsFeedback() || !ownsSource()) return { ok: true, action, projectId: selectedProjectId, contextChanged: true };
      setMessage(projectDeletedLabel);
      return { ok: true, action };
    }
    case "project/exportJson": {
      const download = await downloadProjectBundleJson();
      if (!download.ok) throw download.error;
      return { ok: true, action, partial: download.partial ?? false };
    }
    case "project/exportZip": {
      const download = await downloadProjectBundleZip();
      if (!download.ok) throw download.error;
      return { ok: true, action, partial: download.partial ?? false };
    }
    case "model/generateTruss": {
      generateModel();
      return { ok: true, action };
    }
    case "model/generatePanel": {
      generatePanelModel();
      return { ok: true, action };
    }
    case "model/checkPanelMeshes":
    case "model/refinePanelMesh":
      if (!runPanelCheck) throw new Error("Panel check unavailable.");
      return { ok: true, action, panelConvergence: await runPanelCheck(action, payload) };
    case "model/runSolidModeling":
    case "model/prepareSolidModelingJobs": {
      const {runSolidAutomation,prepareSolidAutomationJobs}=await import("@/lib/workbench/solid-modeling-automation");
      return action==="model/runSolidModeling"
        ? {ok:true,action,check:await runSolidAutomation(projectContext,selectedProjectId,payload)}
        : {ok:true,action,plan:await prepareSolidAutomationJobs(projectContext,selectedProjectId,payload)};
    }
    case "model/prepareSolidFaceWorkflow":
      return {ok:true, action, ...await prepareCurrentSolidWorkflow(projectContext, selectedProjectId, payload)};
    case "model/startSolidStudy":
    case "model/readSolidStudy": {
      const {startSolidStudy,readSolidStudy}=await import("@/lib/workbench/durable-solid-study");
      return {ok:true,action,study:await (action==="model/startSolidStudy"?startSolidStudy:readSolidStudy)(projectContext,selectedProjectId,payload)};
    }
    case "model/checkSolidMeshes":
    case "model/inspectSolidMeshes": {
      const {checkSolidMeshes,solidMeshSession}=await import("@/lib/workbench/solid-mesh-check");
      if (action==="model/checkSolidMeshes") return {ok:true,action,check:await checkSolidMeshes(projectContext,selectedProjectId,payload)};
      if (Object.keys(payload).length || !selectedProjectId || projectContext.current().projectId!==selectedProjectId ||
          !projectContext.capture()()) throw new Error("Expected a selected solid project.");
      return {ok:true,action,check:structuredClone(solidMeshSession(projectContext,selectedProjectId).snapshot())};
    }
    case "model/inspectSolidFace":
    case "model/setSolidFace":
    case "model/setSolidSupport":
      return {ok:true, action, solid:solidFaceAction(projectContext, selectedProjectId, action, payload)};
    case "model/inspectPanelEdge":
    case "model/applyPanelEdge":
      if (!panelEdgeAction) throw new Error("Panel boundary editing unavailable.");
      return { ok: true, action, boundary: panelEdgeAction(action, payload) };
    case "model/save":
    case "model/saveAs": {
      if (!selectedProjectId) {
        throw new Error(projectRequiredLabel);
      }
      if (payload.name !== undefined && (typeof payload.name !== "string" || !payload.name.trim() || payload.name.length > 256)) {
        throw new Error("model:invalid_name");
      }
      if (payload.material !== undefined && (typeof payload.material !== "string" || payload.material.length > 256)) {
        throw new Error("model:invalid_material");
      }
      if (payload.request_id !== undefined && (typeof payload.request_id !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(payload.request_id))) {
        throw new Error("model:invalid_checkpoint_request_id");
      }
      const base = payload.expected_version_id;
      if (base !== undefined && (action !== "model/save" || !selectedModelId || !selectedVersionId ||
          base !== selectedVersionId)) throw Error("model:invalid_expected_version_id");
      const name = typeof payload.name === "string" ? payload.name.trim() : loadedModelName;
      const serialized = serializeCurrentModel();
      const material = typeof payload.material === "string" ? payload.material.trim() :
        typeof serialized.material === "string" ? serialized.material : activeMaterial;
      const ownsSource = captureWriteSource(!selectedModelId || action === "model/saveAs" ? "project" : "model");
      let isCurrent = whileOwned(projectContext.beginDraftAction());
      const payloadModel: Record<string, unknown> = { ...serialized, name, material };
      const modelPayload: WorkbenchModelCreateInput = {
        ...(typeof payload.request_id === "string" ? { request_id: payload.request_id } : {}),
        name,
        kind: studyKind,
        material,
        model_schema_version: String(payloadModel.model_schema_version ?? "kyuubiki.model/v1"),
        payload: payloadModel,
      };

      if (!selectedModelId || action === "model/saveAs") {
        const created = await projectLibraryBackendService.createModel(selectedProjectId, modelPayload);
        if (!ownsSource()) return { ok: true, action, modelId: created.model.model_id, contextChanged: true };
        await refreshProjects(false, undefined, { preserveSelection: true });
        if (!isCurrent() || !ownsSource()) return { ok: true, action, modelId: created.model.model_id, contextChanged: true };
        isCurrent = whileOwned(projectContext.update({ projectId: selectedProjectId, modelId: created.model.model_id,
          versionId: created.model.latest_version_id ?? null }));
        setSelectedModelId(created.model.model_id);
        setSelectedVersionId(created.model.latest_version_id ?? null);
        if (payload.name !== undefined) setLoadedModelName(name);
        if (payload.material !== undefined) setActiveMaterial(material);
        setMessage(modelCreatedLabel);
        await refreshVersions(created.model.model_id);
        if (!isCurrent() || !ownsSource()) return { ok: true, action, modelId: created.model.model_id, contextChanged: true };
        return { ok: true, action, modelId: created.model.model_id };
      }

      // Checkpoint creation already commits the model metadata, payload and version atomically.
      const version = await projectLibraryBackendService.createModelVersion(selectedModelId,
        selectedVersionId ? { ...modelPayload, expected_version_id: selectedVersionId } : modelPayload);
      if (!ownsSource()) return { ok: true, action, versionId: version.version.version_id, contextChanged: true };
      await refreshProjects(false, undefined, { preserveSelection: true });
      if (!isCurrent() || !ownsSource()) return { ok: true, action, versionId: version.version.version_id, contextChanged: true };
      isCurrent = whileOwned(projectContext.update({ projectId: selectedProjectId, modelId: selectedModelId,
        versionId: version.version.version_id }));
      setSelectedVersionId(version.version.version_id);
      if (payload.name !== undefined) setLoadedModelName(name);
      if (payload.material !== undefined) setActiveMaterial(material);
      setMessage(modelSavedLabel);
      await refreshVersions(selectedModelId);
      if (!isCurrent() || !ownsSource()) return { ok: true, action, versionId: version.version.version_id, contextChanged: true };
      return { ok: true, action, versionId: version.version.version_id };
    }
    case "model/deleteSelected": {
      if (!selectedModelId) {
        throw new Error(noSavedModelsLabel);
      }
      const ownsSource = captureWriteSource("model");
      const isCurrent = whileOwned(projectContext.begin());
      await projectLibraryBackendService.deleteModel(selectedModelId);
      if (!ownsSource()) return { ok: true, action, modelId: selectedModelId, contextChanged: true };
      const contextChanged = !isCurrent();
      removeConfirmedLibraryRecord("modelId", selectedModelId);
      if (projectContext.detachDeleted("modelId", selectedModelId)) {
        setSelectedModelId(null);
        setSelectedVersionId(null);
        setModelVersions([]);
      }
      const ownsFeedback = whileOwned(projectContext.capture());
      await refreshProjects(false, undefined, { preserveSelection: true });
      if (contextChanged || !ownsFeedback() || !ownsSource()) return { ok: true, action, modelId: selectedModelId, contextChanged: true };
      setMessage(modelDeletedLabel);
      return { ok: true, action };
    }
    case "model/renameSelectedVersion": {
      if (!selectedVersionId) {
        throw new Error(noVersionsLabel);
      }
      const ownsSource = captureWriteSource("version");
      const isCurrent = whileOwned(projectContext.begin());
      await projectLibraryBackendService.updateModelVersion(selectedVersionId, { name: loadedModelName });
      if (!ownsSource()) return { ok: true, action, versionId: selectedVersionId, contextChanged: true };
      if (selectedModelId && projectContext.hasModel(selectedModelId)) await refreshVersions(selectedModelId);
      if (!isCurrent() || !ownsSource()) return { ok: true, action, versionId: selectedVersionId, contextChanged: true };
      setMessage(versionRenamedLabel);
      return { ok: true, action, versionId: selectedVersionId };
    }
    case "model/deleteSelectedVersion": {
      if (!selectedVersionId) {
        throw new Error(noVersionsLabel);
      }
      const ownsSource = captureWriteSource("version");
      const isCurrent = whileOwned(projectContext.begin());
      const removed = await projectLibraryBackendService.deleteModelVersion(selectedVersionId);
      if (!ownsSource()) return { ok: true, action, versionId: selectedVersionId, contextChanged: true };
      const contextChanged = !isCurrent();
      removeConfirmedLibraryRecord("versionId", selectedVersionId, removed.version.model_id);
      if (projectContext.detachDeleted("versionId", selectedVersionId)) setSelectedVersionId(null);
      const ownsFeedback = whileOwned(projectContext.capture());
      await Promise.all([refreshProjects(false, undefined, { preserveSelection: true }),
        selectedModelId && projectContext.hasModel(selectedModelId) ? refreshVersions(selectedModelId) : Promise.resolve()]);
      if (contextChanged || !ownsFeedback() || !ownsSource()) return { ok: true, action, versionId: selectedVersionId, contextChanged: true };
      setMessage(versionDeletedLabel);
      return { ok: true, action };
    }
    case "model/setWorkspaceMeta": {
      if (typeof payload.loadedModelName === "string" || typeof payload.activeMaterial === "string") {
        if (!projectContext.capture()()) throw workbenchProjectContextChangedError();
        projectContext.begin();
      }
      if (typeof payload.loadedModelName === "string") {
        setLoadedModelName(payload.loadedModelName);
      }
      if (typeof payload.activeMaterial === "string") {
        setActiveMaterial(payload.activeMaterial);
      }
      return { ok: true, action };
    }
    default:
      return null;
  }
}

export async function handleWorkbenchScriptProjectModelAction(deps: ScriptProjectModelControllerDeps): Promise<Record<string, unknown> | null> {
  const target = resolveWorkbenchLibraryMutationTarget(deps.action, deps.selectedProjectId, deps.selectedModelId);
  if (!target) return executeWorkbenchScriptProjectModelAction(deps);
  const ownsIntent = deps.projectContext.capture();
  try {
    return await getWorkbenchLibraryMutations(deps.projectContext).run(target, () => executeWorkbenchScriptProjectModelAction(deps),
      getWorkbenchLibraryMutationPendingLabel(deps.language ?? "en"));
  } catch (error) {
    if (!deps.signal?.aborted && error instanceof WorkbenchLibraryWritePendingError && ownsIntent() && error.isCurrent()) deps.setMessage(error.message);
    throw error;
  }
}
