"use client";

import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { defaultHeadlessResultsApiClient, type HeadlessResultsApiClient } from "@/lib/api/headless-results-client";
import { defaultRuntimeApiClient, type RuntimeApiClient } from "@/lib/api/runtime-client";
import { defaultSecurityResultsApiClient, type SecurityResultsApiClient } from "@/lib/api/security-results-client";
import { createAdminDataBackendService } from "@/lib/workbench/admin-data-backend-service-core";
import { createJobHistoryBackendService } from "@/lib/workbench/job-history-backend-service-core";
import { createRuntimeStatusBackendService } from "@/lib/runtime-gateway/runtime-status-gateway";
import { createStudyRunBackendServiceFromRuntimeClient } from "@/lib/workbench/study-run-backend-service";
import { createWorkbenchStoreBackendService } from "@/lib/workbench/store-backend-service-core";
import { createWorkflowBackendService } from "@/lib/workbench/workflow-backend-service-core";

import type { StudyReadback } from "./study-exchange";

// Bind one complete backend. A custom runtime must not silently read or
// mutate the default host's results.
type WorkbenchBackendClients = {
  runtimeClient: RuntimeApiClient;
  recordsClient: Pick<SecurityResultsApiClient, "deleteResultRecord" | "fetchResults" | "updateResultRecord">;
  headlessResultsClient: Pick<HeadlessResultsApiClient, "fetchResultRecord">;
  captureStudyAuthority: StudyReadback["captureAuthority"];
};

export function createWorkbenchRuntimeBackedBackendServices(clients: WorkbenchBackendClients) {
  const { runtimeClient, recordsClient, headlessResultsClient } = clients;
  // Host adapters can be stateful objects. Do not rebind their methods to
  // the service consuming them, including the shared job readback method.
  const fetchJob = runtimeClient.fetchJobStatus.bind(runtimeClient);
  return {
    adminData: createAdminDataBackendService({
      deleteJob: runtimeClient.deleteJobRecord.bind(runtimeClient),
      deleteResult: recordsClient.deleteResultRecord.bind(recordsClient),
      fetchJob,
      fetchResults: recordsClient.fetchResults.bind(recordsClient),
      updateJob: runtimeClient.updateJobRecord.bind(runtimeClient),
      updateResult: recordsClient.updateResultRecord.bind(recordsClient),
    }),
    studyReadback: {
      captureAuthority: clients.captureStudyAuthority.bind(clients),
      fetchJob,
      fetchResult: headlessResultsClient.fetchResultRecord.bind(headlessResultsClient),
    } satisfies StudyReadback,
    jobHistory: createJobHistoryBackendService({
      cancelJob: runtimeClient.cancelJob.bind(runtimeClient),
      fetchJobHistory: runtimeClient.fetchJobHistory.bind(runtimeClient),
    }),
    runtimeStatus: createRuntimeStatusBackendService({
      fetchDirectMeshAgents: runtimeClient.fetchDirectMeshAgents.bind(runtimeClient),
      fetchHealth: runtimeClient.fetchHealth.bind(runtimeClient),
      fetchProtocolAgents: runtimeClient.fetchProtocolAgents.bind(runtimeClient),
      fetchRegisteredAgents: runtimeClient.fetchRegisteredAgents.bind(runtimeClient),
    }),
    studyRun: createStudyRunBackendServiceFromRuntimeClient(runtimeClient),
    store: createWorkbenchStoreBackendService({
      fetchCatalog: runtimeClient.fetchAssetStore.bind(runtimeClient),
    }),
    workflow: createWorkflowBackendService({
      fetchCatalog: runtimeClient.fetchWorkflowCatalog.bind(runtimeClient),
      fetchOperators: runtimeClient.fetchWorkflowOperators.bind(runtimeClient),
      fetchJob,
      submitCatalogJob: runtimeClient.submitWorkflowCatalogJob.bind(runtimeClient),
      submitGraphJob: runtimeClient.submitWorkflowGraphJob.bind(runtimeClient),
    }),
  };
}

export type WorkbenchRuntimeBackedBackendServices = ReturnType<
  typeof createWorkbenchRuntimeBackedBackendServices
>;

export const defaultWorkbenchRuntimeBackedBackendServices =
  createWorkbenchRuntimeBackedBackendServices({
    runtimeClient: defaultRuntimeApiClient,
    recordsClient: defaultSecurityResultsApiClient,
    headlessResultsClient: defaultHeadlessResultsApiClient,
    captureStudyAuthority: () => captureWorkbenchApiAuthority("/api/v1/jobs", "/api/v1/results"),
  });
