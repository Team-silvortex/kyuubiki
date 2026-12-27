"use client";

import { resolveStudyMesh } from "@/lib/api/fem-study-input";
import { defaultRuntimeApiClient, type RuntimeApiClient } from "@/lib/api/runtime-client";
import {
  createStudyRunBackendService,
  type WorkbenchStudyResult,
  type WorkbenchStudyRunInput,
  type WorkbenchStudyRunTransport,
} from "@/lib/workbench/study-run-backend-service-core";
import { selectStudyModel } from "../models/study-snapshot.ts";
import { createDurableDirectRunService } from "./durable-direct-run";

function createStudyRunTransport(runtimeClient: RuntimeApiClient): WorkbenchStudyRunTransport {
  return {
    durableDirect: createDurableDirectRunService({ client: runtimeClient }),
    resolveStudyPayload,
    fetchJob(jobId) {
      return runtimeClient.fetchJobStatus<WorkbenchStudyResult>(jobId);
    },
    submitDirectMesh(studyKind, input, endpoints, selectionMode) {
      return runtimeClient.createDirectMeshSolve<WorkbenchStudyResult>(
        studyKind,
        input,
        endpoints,
        selectionMode,
      );
    },
    submitOrchestrated(studyKind, input) {
      return runtimeClient.submitStudyJob<WorkbenchStudyResult>(studyKind, input);
    },
  };
}

export function createStudyRunBackendServiceFromRuntimeClient(runtimeClient: RuntimeApiClient) {
  return createStudyRunBackendService(createStudyRunTransport(runtimeClient));
}

export const workbenchStudyRunBackendService =
  createStudyRunBackendServiceFromRuntimeClient(defaultRuntimeApiClient);

function resolveStudyPayload(input: WorkbenchStudyRunInput): Record<string, unknown> {
  const { kind, model } = selectStudyModel(input);
  // Both adapters receive resolved meshes, never editor palettes. The axial
  // form stays in GPa until the direct gateway converts it to Pa.
  if (kind === "axial_bar_1d") return model;
  return resolveStudyMesh(kind, model);
}
