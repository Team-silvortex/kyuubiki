"use client";

import { useDeferredValue } from "react";
import { workbenchAdminRecordSources } from "./workbench-admin-record-source";
import { refreshWorkbenchResults } from "./workbench-admin-result-controller";
import {
  buildWorkbenchAdminSelections,
  retainCurrentWorkbenchRecords,
} from "@/components/workbench/workbench-admin-context";
import { useWorkbenchAdminSecurityState } from "@/components/workbench/workbench-admin-security-state";
import { useWorkbenchDataRefreshController } from "@/components/workbench/workbench-data-refresh-controller";
import { useWorkbenchJobHistoryController } from "@/components/workbench/workbench-job-history-controller";
import { buildWorkbenchProjectFlows } from "@/components/workbench/workbench-project-flows";
import {
  useWorkbenchWorkflowController,
} from "@/components/workbench/workflow/workbench-workflow-controller";

import type { WorkbenchRootState } from "./workbench-root-state";
import type { WorkbenchServices } from "./workbench-controller-services";
import { SECURITY_EVENT_WINDOW_MS } from "./workbench-types";
import { serializeCurrentModel } from "@/lib/models/modeler-export";
import { round } from "./workbench-truss-helpers";

type SessionState = Pick<WorkbenchRootState,
  "workspaceState" | "editorHistory" | "jobIsActive" | "setRuntimeRecovery" | "startTransition" | "setHealth" | "setProtocolAgents"
> & {
  shellState: Pick<WorkbenchRootState["shellState"], "t" | "language" | "directMeshEndpointsText" | "directMeshSelectionMode" | "frontendRuntimeMode">;
};

export function useWorkbenchSessionComposition(
  root: SessionState,
  services: Pick<WorkbenchServices, "adminDataBackendService" | "projectLibraryBackendService">,
) {
  const { workspaceState: workspace, shellState: shell } = root;
  const jobHistoryController = useWorkbenchJobHistoryController({
    feedback: workspace.feedback,
    historyScopeLabel: shell.t.tabs.jobs,
    labels: {
      jobCancelled: shell.t.jobCancelled,
      initialFailed: shell.t.initialFailed,
      requestTimedOut: shell.t.requestTimedOut,
    },
    job: workspace.job,
    jobIsActive: root.jobIsActive,
    jobPollTokenRef: workspace.jobPollTokenRef,
    setJob: workspace.setJob,
    setMessage: workspace.setMessage,
    setResult: workspace.setResult,
    setRuntimeRecovery: root.setRuntimeRecovery,
    startTransition: root.startTransition,
  });
  const {
    jobHistory,
    selectedAdminJobId,
    refreshJobHistory,
  } = jobHistoryController;

  const adminSecurityState = useWorkbenchAdminSecurityState({
    jobHistory,
    resultRecords: workspace.resultRecords,
    selectedAdminJobId,
  });
  const {
    selectedAdminResultJobId,
    securityEventWindowFilter,
    securityEventSourceFilter,
    securityEventRiskFilter,
    securityEventStatusFilter,
    securityEventActionFilter,
  } = adminSecurityState;

  const refreshResults = () => refreshWorkbenchResults({
    adminDataBackendService: services.adminDataBackendService,
    resultRefreshSeqRef: workspace.resultRefreshSeqRef,
    setResultReadPending: workspace.setResultReadPending,
    setRuntimeRecovery: root.setRuntimeRecovery,
    resultScopeLabel: shell.t.results,
    setResultRecords: workspace.setResultRecords,
    setSelectedAdminResultJobId: adminSecurityState.setSelectedAdminResultJobId,
  });

  const workflowController = useWorkbenchWorkflowController({
    projectContext: workspace.projectContext,
    labels: {
      workflowCatalogLoaded: shell.t.workflowCatalogLoaded,
      workflowCatalogUnsupported: shell.t.workflowCatalogUnsupported,
      workflowCatalogQueued: shell.t.workflowCatalogQueued,
      workflowCatalogCompleted: shell.t.workflowCatalogCompleted,
      workflowCatalogFailed: shell.t.workflowCatalogFailed,
      initialFailed: shell.t.initialFailed,
      pollingDetached: shell.t.pollingDetached,
    },
    jobPollTokenRef: workspace.jobPollTokenRef,
    refreshJobHistory,
    setRuntimeRecovery: root.setRuntimeRecovery,
    setJob: workspace.setJob,
    setMessage: workspace.setMessage,
    setSystemAlerts: workspace.setSystemAlerts,
    openWorkflowRunsSurface: () => {
      workspace.setSidebarSection("workflow");
    },
  });
  const sessionWorkflowController = {
    ...workflowController,
    runWorkflowCatalogEntry: async (workflowId: string) => {
      workflowController.setSelectedWorkflowId(workflowId);
      workflowController.setWorkflowPanelTab("runs");
      await workflowController.runWorkflowCatalogEntry(workflowId);
    },
  };

  const { selectedProject, selectedProjectModels, selectedAdminJob, selectedAdminResult } = buildWorkbenchAdminSelections({
    jobHistory,
    resultRecords: workspace.resultRecords,
    projects: workspace.projects,
    selectedProjectId: workspace.selectedProjectId,
    selectedAdminJobId,
    selectedAdminResultJobId,
  });
  const deferredProjectModels = retainCurrentWorkbenchRecords(useDeferredValue(selectedProjectModels), selectedProjectModels,
    (model) => model.model_id);
  const deferredVersions = useDeferredValue(workspace.modelVersions);
  // A deferred render cannot offer removed versions or versions from a previous model.
  const deferredModelVersions = retainCurrentWorkbenchRecords(deferredVersions, workspace.modelVersions,
    (version) => version.version_id).filter((version) => version.model_id === workspace.selectedModelId);
  const renderedJobs = useDeferredValue(jobHistory);
  const deferredJobHistory = retainCurrentWorkbenchRecords(renderedJobs, jobHistory,
    (record) => record.job_id);
  const deferredResultRecords = retainCurrentWorkbenchRecords(useDeferredValue(workspace.resultRecords), workspace.resultRecords,
    (record: { job_id: string }) => record.job_id);

  const { projectContext } = workspace;
  const {
    removeConfirmedLibraryRecord,
    securityEventReadPending,
    refreshHealth,
    refreshProjects,
    refreshSecurityEvents,
    refreshVersions,
  } = useWorkbenchDataRefreshController({
    directMeshEndpointsText: shell.directMeshEndpointsText,
    directMeshSelectionMode: shell.directMeshSelectionMode,
    frontendRuntimeMode: shell.frontendRuntimeMode,
    securityEventActionFilter,
    securityEventRiskFilter,
    securityEventSourceFilter,
    securityEventStatusFilter,
    securityEventWindowFilter,
    selectedModelId: workspace.selectedModelId,
    projectContext,
    versionHistoryLabel: shell.t.versions,
    setHealth: root.setHealth,
    setModelVersions: workspace.setModelVersions,
    setProjects: workspace.setProjects,
    setProtocolAgents: root.setProtocolAgents,
    setRuntimeRecovery: root.setRuntimeRecovery,
    setSecurityEventRecords: adminSecurityState.setSecurityEventRecords,
    setSelectedModelId: workspace.setSelectedModelId,
    setSelectedProjectId: workspace.setSelectedProjectId,
    setSelectedVersionId: workspace.setSelectedVersionId,
    refreshJobHistory,
    refreshResults,
    projectLibraryBackendService: services.projectLibraryBackendService,
    securityEventWindowMs: SECURITY_EVENT_WINDOW_MS,
  });

  const projectFlows = buildWorkbenchProjectFlows({
    feedback: workspace.feedback,
    resultRecords: workspace.resultRecords,
    projectContext,
    removeConfirmedLibraryRecord,
    selectedAdminJob,
    selectedAdminJobId,
    selectedAdminResultJobId,
    jobHistory,
    projects: workspace.projects,
    refreshVersions,
    modelVersions: workspace.modelVersions,
    setAdminFilterProjectId: adminSecurityState.setAdminFilterProjectId,
    setAdminFilterModelVersionId: adminSecurityState.setAdminFilterModelVersionId,
    setAdminJobCaseId: adminSecurityState.setAdminJobCaseId,
    setLibraryTab: workspace.setLibraryTab,
    setSelectedProjectId: workspace.setSelectedProjectId,
    setSelectedModelId: workspace.setSelectedModelId,
    setSelectedVersionId: workspace.setSelectedVersionId,
    setModelVersions: workspace.setModelVersions,
    setSidebarSection: workspace.setSidebarSection,
    setMessage: workspace.setMessage,
    setSystemAlerts: workspace.setSystemAlerts,
    setImportNotice: workspace.setImportNotice,
    language: shell.language,
    t: shell.t,
    startTransition: root.startTransition,
    activeMaterial: workspace.activeMaterial,
    adminDataBackendService: services.adminDataBackendService,
    projectLibraryBackendService: services.projectLibraryBackendService,
    refreshProjects,
    recordHistory: root.editorHistory.recordHistory,
    resetActiveResult: workspace.resetActiveResult,
    setLoadedModelName: workspace.setLoadedModelName,
    setStudyKind: workspace.setStudyKind,
    setAxialForm: workspace.setAxialForm,
    setHeatBarModel: workspace.setHeatBarModel,
    setHeatPlaneModel: workspace.setHeatPlaneModel,
    setThermalBarModel: workspace.setThermalBarModel,
    setThermalBeamModel: workspace.setThermalBeamModel,
    setThermalFrameModel: workspace.setThermalFrameModel,
    setThermalTrussModel: workspace.setThermalTrussModel,
    setThermalTruss3dModel: workspace.setThermalTruss3dModel,
    setSpringModel: workspace.setSpringModel,
    setSpring2dModel: workspace.setSpring2dModel,
    setSpring3dModel: workspace.setSpring3dModel,
    setTrussModel: workspace.setTrussModel,
    setTruss3dModel: workspace.setTruss3dModel,
    setPlaneModel: workspace.setPlaneModel,
    setFrameModel: workspace.setFrameModel,
    setBeamModel: workspace.setBeamModel,
    setTorsionModel: workspace.setTorsionModel,
    setPlaneResultField: workspace.setPlaneResultField,
    setParametric: workspace.setParametric,
    setActiveMaterial: workspace.setActiveMaterial,
    selectedProject,
    selectedProjectId: workspace.selectedProjectId,
    selectedProjectModels,
    selectedModelId: workspace.selectedModelId,
    selectedVersionId: workspace.selectedVersionId,
    projectNameDraft: workspace.projectNameDraft,
    projectDescriptionDraft: workspace.projectDescriptionDraft,
    loadedModelName: workspace.loadedModelName,
    studyKind: workspace.studyKind,
    fetchJobHistory: jobHistoryController.fetchJobHistory,
    serializeCurrentModel: () => serializeCurrentModel(workspace, round),
  });

  return {
    jobHistoryController,
    adminSecurityState,
    workflowController: sessionWorkflowController,
    selectedProject,
    selectedProjectModels,
    selectedAdminJob,
    selectedAdminResult,
    adminJobRecordSource: selectedAdminJob ? workbenchAdminRecordSources.sourceOf(jobHistoryController.jobHistory) : null,
    adminResultRecordSource: selectedAdminResult ? workbenchAdminRecordSources.sourceOf(workspace.resultRecords) : null,
    deferredProjectModels,
    deferredModelVersions,
    deferredJobHistory,
    historySource: workbenchAdminRecordSources.sourceOf(renderedJobs),
    historyRead: renderedJobs === jobHistory ? jobHistoryController.historyRead : "reading" as const,
    deferredResultRecords,
    refreshResults,
    refreshHealth,
    refreshProjects,
    refreshSecurityEvents,
    refreshVersions,
    retryRuntimeRecovery: async () => {
      await Promise.allSettled([
        refreshHealth(),
        refreshJobHistory(),
        refreshResults(),
        refreshProjects(),
        refreshSecurityEvents(),
        sessionWorkflowController.refreshWorkflowCatalog(),
      ]);
    },
    securityEventReadPending,
    projectFlows,
  };
}

export type WorkbenchSession = ReturnType<typeof useWorkbenchSessionComposition>;
