"use client";

import type { JobState, ProjectRecord, ResultRecord } from "@/lib/api";
import type { AdminDataControllerDeps } from "./workbench-admin-data-controller";

export function retainCurrentWorkbenchRecords<T>(deferred: T[], current: T[], identity: (record: T) => string): T[] {
  const currentIds = new Set(current.map(identity));
  // Deferred additions may wait, but removed records must not survive a pending transition.
  return deferred.filter((record) => currentIds.has(identity(record)));
}

type AdminContextLabels = {
  noJobVersion: string;
  noResultVersion: string;
  noRecordContext: string;
  linkedProjectMissing: string;
  linkedProjectOpened: string;
  noJobProject: string;
  noResultProject: string;
  selectJobFirst: string;
  missingResultJob: string;
  recordContextApplied: string;
  sourceChanged: string;
};

type BuildAdminContextEffectsArgs = {
  projectContext: AdminDataControllerDeps["projectContext"];
  feedback: AdminDataControllerDeps["feedback"];
  resultRecords: ResultRecord[];
  selectedAdminJob: JobState | null;
  selectedAdminJobId: string | null;
  selectedAdminResultJobId: string | null;
  jobHistory: JobState[];
  projects: ProjectRecord[];
  refreshVersions: (modelId: string) => Promise<void>;
  openModelVersionById: AdminDataControllerDeps["openModelVersionById"];
  setAdminFilterProjectId: (value: string) => void;
  setAdminFilterModelVersionId: (value: string) => void;
  setAdminJobCaseId: (value: string) => void;
  setLibraryTab: (value: any) => void;
  setSelectedProjectId: (value: string | null) => void;
  setSelectedModelId: (value: string | null) => void;
  setSelectedVersionId: (value: string | null) => void;
  setModelVersions: (value: any[]) => void;
  setSidebarSection: (value: any) => void;
  setMessage: (value: string) => void;
  labels: AdminContextLabels;
};

type BuildAdminSelectionArgs = {
  jobHistory: JobState[];
  resultRecords: ResultRecord[];
  projects: ProjectRecord[];
  selectedProjectId: string | null;
  selectedAdminJobId: string | null;
  selectedAdminResultJobId: string | null;
};

export function buildWorkbenchAdminSelections({
  jobHistory,
  resultRecords,
  projects,
  selectedProjectId,
  selectedAdminJobId,
  selectedAdminResultJobId,
}: BuildAdminSelectionArgs) {
  const selectedProject = projects.find((project) => project.project_id === selectedProjectId) ?? null;
  const selectedProjectModels = selectedProject?.models ?? [];
  const selectedAdminJob = jobHistory.find((entry) => entry.job_id === selectedAdminJobId) ?? null;
  const selectedAdminResult = resultRecords.find((entry) => entry.job_id === selectedAdminResultJobId) ?? null;

  return {
    selectedProject,
    selectedProjectModels,
    selectedAdminJob,
    selectedAdminResult,
  };
}

export function buildWorkbenchAdminDataEffects(args: BuildAdminContextEffectsArgs) {
  return {
    projectContext: args.projectContext,
    feedback: args.feedback,
    resultRecords: args.resultRecords,
    selectedAdminJob: args.selectedAdminJob,
    selectedAdminJobId: args.selectedAdminJobId,
    selectedAdminResultJobId: args.selectedAdminResultJobId,
    jobHistory: args.jobHistory,
    projects: args.projects,
    refreshVersions: args.refreshVersions,
    openModelVersionById: args.openModelVersionById,
    setAdminFilterProjectId: args.setAdminFilterProjectId,
    setAdminFilterModelVersionId: args.setAdminFilterModelVersionId,
    setAdminJobCaseId: args.setAdminJobCaseId,
    setLibraryTab: args.setLibraryTab,
    setSelectedProjectId: args.setSelectedProjectId,
    setSelectedModelId: args.setSelectedModelId,
    setSelectedVersionId: args.setSelectedVersionId,
    setModelVersions: args.setModelVersions,
    setSidebarSection: args.setSidebarSection,
    setMessage: args.setMessage,
    labels: args.labels,
  };
}
