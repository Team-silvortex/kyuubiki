"use client";

import type { ProjectScriptService } from "./project-script-service";
import { createCheckpointRetry, type CheckpointRetryOptions } from "./checkpoint-retry.ts";

import type {
  ModelEnvelope,
  ModelVersionEnvelope,
  ModelVersionListPayload,
  ProjectEnvelope,
  ProjectListPayload,
} from "@/lib/api/project-types";

export type WorkbenchProjectCreateInput = {
  request_id?: string;
  description?: string;
  name: string;
};

export type WorkbenchProjectUpdateInput = Partial<Omit<WorkbenchProjectCreateInput, "request_id">>;

export type WorkbenchModelMutationInput = Partial<{
  kind: string;
  material: string;
  model_schema_version: string;
  name: string;
}> & {
  payload?: Record<string, unknown>;
};

export type WorkbenchModelCreateInput = WorkbenchModelMutationInput & {
  request_id?: string;
  kind: string;
  name: string;
  payload: Record<string, unknown>;
};

export type WorkbenchModelVersionCreateInput = WorkbenchModelMutationInput & {
  request_id?: string;
  expected_version_id?: string;
  payload: Record<string, unknown>;
};

export type WorkbenchProjectLibraryBackendTransport = {
  createModel(projectId: string, input: WorkbenchModelCreateInput): Promise<ModelEnvelope>;
  createModelVersion(modelId: string, input: WorkbenchModelVersionCreateInput): Promise<ModelVersionEnvelope>;
  scripts?: ProjectScriptService;
  createProject(input: WorkbenchProjectCreateInput): Promise<ProjectEnvelope>;
  deleteModel(modelId: string): Promise<ModelEnvelope>;
  deleteModelVersion(versionId: string): Promise<ModelVersionEnvelope>;
  deleteProject(projectId: string): Promise<ProjectEnvelope>;
  fetchModel(modelId: string): Promise<ModelEnvelope>;
  fetchModelVersion(versionId: string): Promise<ModelVersionEnvelope>;
  fetchModelVersions(modelId: string): Promise<ModelVersionListPayload>;
  fetchProjects(): Promise<ProjectListPayload>;
  updateModel(modelId: string, input: WorkbenchModelMutationInput): Promise<ModelEnvelope>;
  updateModelVersion(versionId: string, input: WorkbenchModelMutationInput): Promise<ModelVersionEnvelope>;
  updateProject(projectId: string, input: WorkbenchProjectUpdateInput): Promise<ProjectEnvelope>;
};

export type WorkbenchProjectLibraryBackendService = {
  createModel(projectId: string, input: WorkbenchModelCreateInput): Promise<ModelEnvelope>;
  createModelVersion(modelId: string, input: WorkbenchModelVersionCreateInput): Promise<ModelVersionEnvelope>;
  scripts?: ProjectScriptService;
  createProject(input: WorkbenchProjectCreateInput): Promise<ProjectEnvelope>;
  deleteModel(modelId: string): Promise<ModelEnvelope>;
  deleteModelVersion(versionId: string): Promise<ModelVersionEnvelope>;
  deleteProject(projectId: string): Promise<ProjectEnvelope>;
  fetchModel(modelId: string): Promise<ModelEnvelope>;
  fetchModelVersion(versionId: string): Promise<ModelVersionEnvelope>;
  fetchModelVersions(modelId: string): Promise<ModelVersionListPayload>;
  fetchProjects(): Promise<ProjectListPayload>;
  updateModel(modelId: string, input: WorkbenchModelMutationInput): Promise<ModelEnvelope>;
  updateModelVersion(versionId: string, input: WorkbenchModelMutationInput): Promise<ModelVersionEnvelope>;
  updateProject(projectId: string, input: WorkbenchProjectUpdateInput): Promise<ProjectEnvelope>;
};

export function createProjectLibraryBackendService(
  transport: WorkbenchProjectLibraryBackendTransport,
  retryOptions: CheckpointRetryOptions = {},
): WorkbenchProjectLibraryBackendService {
  const checkpoint = createCheckpointRetry(retryOptions);
  return {
    createModel: (id, input) => checkpoint("model", id, input, async (snapshot) => {
      const response = await transport.createModel(id, snapshot);
      const model = response?.model;
      if (!model || model.project_id !== id || !validId(model.model_id) || !validId(model.latest_version_id)
          || !Number.isInteger(model.latest_version_number) || (model.latest_version_number ?? 0) < 1) {
        throw new Error("checkpoint:invalid_response");
      }
      return response;
    }),
    createModelVersion: (id, input) => checkpoint("version", id, input, async (snapshot) => {
      const response = await transport.createModelVersion(id, snapshot);
      const version = response?.version;
      if (!version || version.model_id !== id || !validId(version.version_id)
          || !Number.isInteger(version.version_number) || version.version_number < 1) {
        throw new Error("checkpoint:invalid_response");
      }
      return response;
    }),
    ...(transport.scripts ? { scripts: transport.scripts } : {}),
    createProject: async (input) => validateLibraryMutation(await transport.createProject(input), "project"),
    deleteModel: async (id) => validateLibraryMutation(await transport.deleteModel(id), "model", id),
    deleteModelVersion: async (id) => validateLibraryMutation(await transport.deleteModelVersion(id), "version", id),
    deleteProject: async (id) => validateLibraryMutation(await transport.deleteProject(id), "project", id),
    fetchModel: transport.fetchModel,
    fetchModelVersion: transport.fetchModelVersion,
    fetchModelVersions: transport.fetchModelVersions,
    fetchProjects: transport.fetchProjects,
    updateModel: async (id, input) => validateLibraryMutation(await transport.updateModel(id, input), "model", id),
    updateModelVersion: async (id, input) => validateLibraryMutation(await transport.updateModelVersion(id, input), "version", id),
    updateProject: async (id, input) => validateLibraryMutation(await transport.updateProject(id, input), "project", id),
  };
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateLibraryMutation<T>(payload: T, kind: "project" | "model" | "version", id?: string): T {
  const record = isRecord(payload) ? payload[kind] : null;
  if (!isRecord(record) || !validId(record[`${kind}_id`]) || !validId(record.name) ||
      (id !== undefined && record[`${kind}_id`] !== id) ||
      (kind !== "project" && (!validId(record.project_id) || !isRecord(record.payload))) ||
      (kind === "version" && (!validId(record.model_id) || !Number.isInteger(record.version_number) || Number(record.version_number) < 1))) {
    throw new Error("LIBRARY_RECORD_MUTATION_UNCONFIRMED: refresh records before retrying this write.");
  }
  // Library DELETE returns the removed record, not a separate boolean deletion flag.
  return payload;
}
