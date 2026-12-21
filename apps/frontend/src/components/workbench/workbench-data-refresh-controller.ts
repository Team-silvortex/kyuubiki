import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createWorkbenchProjectContext, type WorkbenchProjectRefresh } from "@/lib/workbench/project-context";
import { removeConfirmedWorkbenchLibraryRecord, type RemoveConfirmedWorkbenchLibraryRecord } from "./workbench-library-record-recovery";
import type {
  DirectMeshSelectionMode,
  FrontendRuntimeMode,
  HealthPayload,
  ProtocolAgentDescriptor,
} from "@/lib/api";
import type { ModelVersionRecord, ProjectRecord } from "@/lib/api/project-types";
import type { SecurityEventRecord } from "@/lib/api/security-results-types";
import { copyByLanguage } from "@/components/workbench/workbench-copy";
import type { SecurityEventWindow } from "@/components/workbench/workbench-types";
import type { WorkbenchSecurityAuditRisk, WorkbenchSecurityAuditSource } from "@/lib/workbench/security-audit";
import {
  clearWorkbenchRuntimeRecoveryIssue,
  upsertWorkbenchRuntimeRecoveryIssue,
  type WorkbenchRuntimeRecoveryState,
} from "@/components/workbench/workbench-runtime-recovery";
import { normalizeWorkbenchRequestError } from "@/lib/api/request-errors";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { workbenchLibraryRecordSources, workbenchLibraryVersionSources } from "./workbench-library-record-source";
import {
  workbenchRuntimeStatusBackendService,
  type WorkbenchRuntimeStatusBackendService,
} from "@/lib/workbench/runtime-status-backend-service";
import {
  workbenchSecurityEventBackendService,
  type WorkbenchSecurityEventBackendService,
} from "@/lib/workbench/security-event-backend-service";
import {
  workbenchProjectLibraryBackendService,
  type WorkbenchProjectLibraryBackendService,
} from "@/lib/workbench/project-library-backend-service";

type UseWorkbenchDataRefreshControllerArgs = {
  directMeshEndpointsText: string;
  directMeshSelectionMode: DirectMeshSelectionMode;
  frontendRuntimeMode: FrontendRuntimeMode;
  securityEventActionFilter: string;
  securityEventRiskFilter: WorkbenchSecurityAuditRisk | "";
  securityEventSourceFilter: WorkbenchSecurityAuditSource | "hub-assistant" | "";
  securityEventStatusFilter: "" | "allowed" | "blocked";
  securityEventWindowFilter: SecurityEventWindow;
  selectedModelId: string | null;
  selectedProjectId: string | null;
  selectedVersionId: string | null;
  versionHistoryLabel: string;
  setHealth: (value: HealthPayload | null) => void;
  setModelVersions: Dispatch<SetStateAction<ModelVersionRecord[]>>;
  setProjects: Dispatch<SetStateAction<ProjectRecord[]>>;
  setProtocolAgents: (value: ProtocolAgentDescriptor[]) => void;
  setRuntimeRecovery: Dispatch<SetStateAction<WorkbenchRuntimeRecoveryState>>;
  setSecurityEventRecords: (value: SecurityEventRecord[]) => void;
  setSelectedModelId: (value: string | null) => void;
  setSelectedProjectId: (value: string | null) => void;
  setSelectedVersionId: (value: string | null) => void;
  refreshJobHistory: () => Promise<void>;
  refreshResults: () => Promise<void>;
  projectLibraryBackendService?: WorkbenchProjectLibraryBackendService;
  runtimeStatusBackendService?: WorkbenchRuntimeStatusBackendService;
  securityEventBackendService?: WorkbenchSecurityEventBackendService;
  securityEventWindowMs: Record<Exclude<SecurityEventWindow, "">, number>;
};

export function useWorkbenchDataRefreshController({
  directMeshEndpointsText,
  directMeshSelectionMode,
  frontendRuntimeMode,
  securityEventActionFilter,
  securityEventRiskFilter,
  securityEventSourceFilter,
  securityEventStatusFilter,
  securityEventWindowFilter,
  selectedModelId,
  selectedProjectId,
  selectedVersionId,
  versionHistoryLabel,
  setHealth,
  setModelVersions,
  setProjects,
  setProtocolAgents,
  setRuntimeRecovery,
  setSecurityEventRecords,
  setSelectedModelId,
  setSelectedProjectId,
  setSelectedVersionId,
  refreshJobHistory,
  refreshResults,
  projectLibraryBackendService = workbenchProjectLibraryBackendService,
  runtimeStatusBackendService = workbenchRuntimeStatusBackendService,
  securityEventBackendService = workbenchSecurityEventBackendService,
  securityEventWindowMs,
}: UseWorkbenchDataRefreshControllerArgs) {
  const healthRefreshSeqRef = useRef(0);
  const projectRefreshSeqRef = useRef(0);
  const securityEventsRefreshSeqRef = useRef(0);
  const [securityEventReadPending, setSecurityEventReadPending] = useState(true);
  const versionsRefreshSeqRef = useRef(0);
  const versionListModelIdRef = useRef(selectedModelId);
  const [projectContext] = useState(() => createWorkbenchProjectContext({
    projectId: selectedProjectId, modelId: selectedModelId, versionId: selectedVersionId,
  }));
  useLayoutEffect(() => {
    projectContext.update({ projectId: selectedProjectId, modelId: selectedModelId, versionId: selectedVersionId });
  }, [projectContext, selectedProjectId, selectedModelId, selectedVersionId]);
  useLayoutEffect(() => {
    projectContext.mount();
    return () => projectContext.dispose();
  }, [projectContext]);

  function clearRecovery(channel: "health" | "projects" | "model_versions" | "security_events") {
    setRuntimeRecovery((current) => clearWorkbenchRuntimeRecoveryIssue(current, channel));
  }

  function pushRecovery(
    channel: "health" | "projects" | "model_versions" | "security_events",
    error: unknown,
    scopeLabel: string,
  ) {
    const requestError = normalizeWorkbenchRequestError(error, scopeLabel);
    setRuntimeRecovery((current) =>
      upsertWorkbenchRuntimeRecoveryIssue({
        channel,
        current,
        error: requestError,
        scopeLabel,
      }),
    );
  }

  async function refreshHealth() {
    const refreshSeq = ++healthRefreshSeqRef.current;

    try {
      const snapshot = await runtimeStatusBackendService.fetchStatus({
        directMeshEndpointsText,
        directMeshSelectionMode,
        frontendRuntimeMode,
      });

      if (refreshSeq !== healthRefreshSeqRef.current) return;

      setHealth(snapshot.health);
      setProtocolAgents(snapshot.protocolAgents);
      clearRecovery("health");
    } catch (error) {
      if (refreshSeq !== healthRefreshSeqRef.current) return;
      setHealth(null);
      setProtocolAgents([]);
      pushRecovery(
        "health",
        error,
        frontendRuntimeMode === "direct_mesh_gui" ? "Direct mesh runtime" : "Hub health",
      );
    }
  }

  const refreshProjects: WorkbenchProjectRefresh = async (bootstrap = false, preferredProjectId, options) => {
    const refreshSeq = ++projectRefreshSeqRef.current;
    const isCurrent = projectContext.capture();
    let ownsAuthority = () => false;
    const currentAuthority = () => { try { return ownsAuthority(); } catch { return false; } };

    try {
      ownsAuthority = captureWorkbenchApiAuthority("/api/v1/projects");
      const payload = await projectLibraryBackendService.fetchProjects();
      let nextProjects = payload.projects;
      if (refreshSeq !== projectRefreshSeqRef.current || !currentAuthority()) return;
      if (!Array.isArray(nextProjects) || nextProjects.some((project) => !project || typeof project.project_id !== "string" || !project.project_id.trim())
          || new Set(nextProjects.map(project => project.project_id)).size !== nextProjects.length) {
        throw new Error("WORKBENCH_PROJECT_CATALOG_INVALID: expected identified project records.");
      }

      if (bootstrap && nextProjects.length === 0) {
        const created = await projectLibraryBackendService.createProject({
          name: copyByLanguage.en.defaultProject,
          description: "Local workspace",
        });
        nextProjects = [created.project];
      }

      if (refreshSeq !== projectRefreshSeqRef.current || !currentAuthority()) return;

      workbenchLibraryRecordSources.mark(nextProjects);
      setProjects(nextProjects);
      clearRecovery("projects");
      options?.onValidated?.(nextProjects);
      if (options?.preserveSelection || !isCurrent()) return;

      const selection = projectContext.current();
      const requestedProjectId = preferredProjectId === undefined ? selection.projectId : preferredProjectId;
      const nextProjectId =
        requestedProjectId && nextProjects.some((project) => project.project_id === requestedProjectId)
          ? requestedProjectId
          : nextProjects[0]?.project_id ?? null;

      setSelectedProjectId(nextProjectId);

      const nextModelId =
        selection.modelId &&
        (nextProjects.find((project) => project.project_id === nextProjectId)?.models ?? [])
          .some((model) => model.model_id === selection.modelId)
          ? selection.modelId
          : null;

      // A catalog refresh never loads a payload, so it cannot attach an unrelated saved model.
      setSelectedModelId(nextModelId);
      if (!nextModelId || nextModelId !== selection.modelId) {
        setSelectedVersionId(null);
      }
      // Catalog/recovery refresh is read-only; it also repairs a stale checkpoint list.
      if (nextModelId && nextModelId === selection.modelId) await refreshVersions(nextModelId);
    } catch (error) {
      if (refreshSeq !== projectRefreshSeqRef.current || !currentAuthority()) return;
      // A refresh failure must not discard the last usable project catalog.
      pushRecovery("projects", error, "Project library");
    }
  };

  async function refreshSecurityEvents() {
    const refreshSeq = ++securityEventsRefreshSeqRef.current;
    setSecurityEventReadPending(true);

    try {
      const occurredAfter =
        securityEventWindowFilter && securityEventWindowMs[securityEventWindowFilter]
          ? new Date(Date.now() - securityEventWindowMs[securityEventWindowFilter]).toISOString()
          : undefined;
      const payload = await securityEventBackendService.fetchEvents({
        occurred_after: occurredAfter,
        source: securityEventSourceFilter || undefined,
        risk: securityEventRiskFilter || undefined,
        status: securityEventStatusFilter || undefined,
        action: securityEventActionFilter || undefined,
        limit: 120,
      });
      if (refreshSeq !== securityEventsRefreshSeqRef.current) return;
      setSecurityEventRecords(payload.events);
      setSecurityEventReadPending(false);
      clearRecovery("security_events");
    } catch (error) {
      if (refreshSeq !== securityEventsRefreshSeqRef.current) return;
      setSecurityEventReadPending(false);
      // Keep the last validated history for this scope, never turn an outage into an empty audit.
      pushRecovery("security_events", error, "Security audit");
    }
  }

  function syncVersionListScope(modelId: string | null) {
    if (versionListModelIdRef.current === modelId) return;
    versionListModelIdRef.current = modelId;
    setModelVersions([]);
    clearRecovery("model_versions");
  }

  const removeConfirmedLibraryRecord: RemoveConfirmedWorkbenchLibraryRecord = (kind, id, modelId) => {
    removeConfirmedWorkbenchLibraryRecord({ kind, id, modelId, projectContext, projectRefreshSeqRef,
      versionsRefreshSeqRef, versionListModelIdRef, setProjects, setModelVersions });
  };

  async function refreshVersions(modelId: string) {
    if (!projectContext.hasModel(modelId)) return;
    syncVersionListScope(modelId);
    const refreshSeq = ++versionsRefreshSeqRef.current;
    const isCurrent = projectContext.capture();
    let ownsAuthority = () => false;
    const currentAuthority = () => { try { return ownsAuthority(); } catch { return false; } };

    try {
      ownsAuthority = captureWorkbenchApiAuthority(`/api/v1/models/${encodeURIComponent(modelId)}/versions`);
      const payload = await projectLibraryBackendService.fetchModelVersions(modelId);
      if (refreshSeq !== versionsRefreshSeqRef.current || !isCurrent() || !currentAuthority()) return;
      const projectId = projectContext.current().projectId;
      if (!Array.isArray(payload.versions) || payload.versions.some((version) => !version
        || typeof version.version_id !== "string" || !version.version_id.trim()
        || version.model_id !== modelId || version.project_id !== projectId)) {
        throw new Error("WORKBENCH_VERSION_CATALOG_INVALID: version history does not match the selected model and project.");
      }
      workbenchLibraryVersionSources.mark(payload.versions);
      setModelVersions(payload.versions);
      clearRecovery("model_versions");
    } catch (error) {
      if (refreshSeq !== versionsRefreshSeqRef.current || !isCurrent() || !currentAuthority()) return;
      // Preserve known history for this model; a failed read is not an empty history.
      pushRecovery("model_versions", error, versionHistoryLabel);
    }
  }

  useEffect(() => {
    void refreshHealth();
    void refreshJobHistory();
    void refreshResults();
    // The embedded editor may be opening a Hub handoff. Merely loading an empty
    // library must not create a project before the requested ID can be checked.
    const query = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const embeddedDesktop = query?.get("desktopLayout") === "1" && window.parent !== window;
    // A standalone authoring session can request an empty start too. This only
    // suppresses the implicit first project; it grants no actions or storage.
    void refreshProjects(!embeddedDesktop && query?.get("newProject") !== "manual");
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [frontendRuntimeMode, directMeshEndpointsText, directMeshSelectionMode]);

  useLayoutEffect(() => {
    // Invalidate before paint so old filters cannot publish while the new read is still pending.
    securityEventsRefreshSeqRef.current += 1;
    setSecurityEventReadPending(true);
    setSecurityEventRecords([]);
    clearRecovery("security_events");
    return () => { securityEventsRefreshSeqRef.current += 1; };
  }, [
    securityEventWindowFilter,
    securityEventSourceFilter,
    securityEventRiskFilter,
    securityEventStatusFilter,
    securityEventActionFilter,
    securityEventBackendService,
  ]);

  useEffect(() => {
    void refreshSecurityEvents();
  }, [
    securityEventWindowFilter,
    securityEventSourceFilter,
    securityEventRiskFilter,
    securityEventStatusFilter,
    securityEventActionFilter,
    securityEventBackendService,
  ]);

  useEffect(() => {
    syncVersionListScope(selectedModelId);
    if (!selectedModelId) {
      versionsRefreshSeqRef.current += 1;
      setModelVersions([]);
      clearRecovery("model_versions");
      setSelectedVersionId(null);
      return;
    }

    void refreshVersions(selectedModelId);
  }, [selectedModelId]);

  return {
    projectContext,
    removeConfirmedLibraryRecord,
    refreshHealth,
    refreshProjects,
    refreshSecurityEvents,
    securityEventReadPending,
    refreshVersions,
  };
}
