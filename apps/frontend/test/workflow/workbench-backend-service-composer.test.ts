import test from "node:test";
import assert from "node:assert/strict";

import { createWorkbenchRuntimeBackedBackendServices } from "@/lib/workbench/backend-service-composer";
import type { RuntimeApiClient } from "@/lib/api/runtime-client";

function createFakeRuntimeClient(calls: string[]): RuntimeApiClient {
  return {
    submitStudyJob: async () => { throw new Error("unexpected study submission"); },
    submitDurableDirectStudy: async () => { throw new Error("unexpected durable submission"); },
    inspectDurableDirectExecution: async () => { throw new Error("unexpected durable inspection"); },
    listDurableDirectExecutions: async () => { throw new Error("unexpected durable index"); },
    cancelDurableDirectExecution: async () => { throw new Error("unexpected durable cancellation"); },
    cancelJob: async (jobId) => {
      calls.push(`cancel:${jobId}`);
      return { job_id: jobId, status: "cancelled" } as never;
    },
    createDirectMeshSolve: async () => {
      calls.push("direct-mesh");
      return { job_id: "mesh-job", direct_mesh: { endpoint: "127.0.0.1:5001" } } as never;
    },
    deleteJobRecord: async (jobId) => {
      calls.push(`delete:${jobId}`);
      return { deleted: true, job: { id: jobId } } as never;
    },
    fetchAssetStore: async (query) => {
      calls.push(`store:${query?.kind ?? "all"}`);
      return { entries: [{
        id: "solve.bar_1d", kind: "operator", title: "Store entry", source_id: "test",
        source_kind: "builtin", tags: [], install: { mode: "stage", requires_download: false },
      }], sources: [], summary: { entry_count: 1, kinds: {}, sources: {} } } as never;
    },
    fetchAssetStoreEntry: async (kind, entryId) => {
      calls.push(`store-entry:${kind}:${entryId}`);
      return {
        entry: {
          id: entryId,
          kind,
          title: "Store entry",
          source_id: "test",
          source_kind: "builtin",
          tags: [],
          install: { mode: "stage", requires_download: false },
        },
      } as never;
    },
    fetchAssetStoreSources: async () => ({ sources: [] }) as never,
    fetchDirectMeshAgents: async () => ({ agents: [], discovery: "test", endpoint_count: 0 }) as never,
    fetchHealth: async () => {
      calls.push("health");
      return { service: "fake", status: "ok" } as never;
    },
    fetchJobHistory: async () => {
      calls.push("history");
      return { jobs: [] } as never;
    },
    fetchJobStatus: async (jobId) => {
      calls.push(`job:${jobId}`);
      return { job_id: jobId, status: "completed" } as never;
    },
    fetchProtocolAgents: async () => ({ agents: [] }) as never,
    fetchRegisteredAgents: async () => ({ agents: [], summary: {} }) as never,
    fetchWorkflowCatalog: async () => {
      calls.push("catalog");
      return { workflows: [] } as never;
    },
    fetchWorkflowOperators: async () => ({ operators: [] }) as never,
    submitWorkflowCatalogJob: async (workflowId) => {
      calls.push(`workflow:${workflowId}`);
      return { job_id: "workflow-job" } as never;
    },
    submitWorkflowGraphJob: async () => ({ job_id: "graph-job" }) as never,
    updateJobRecord: async (jobId) => {
      calls.push(`update:${jobId}`);
      return { job_id: jobId } as never;
    },
  };
}

test("runtime-backed service composer routes services through one runtime client", async () => {
  const calls: string[] = [];
  let authority = 1;
  const runtimeClient = createFakeRuntimeClient(calls);
  const fetchJob = runtimeClient.fetchJobStatus;
  runtimeClient.fetchJobStatus = function (...args) {
    assert.equal(this, runtimeClient);
    return fetchJob(...args);
  };
  const headlessResultsClient = {
    async fetchResultRecord(id: string) {
      assert.equal(this, headlessResultsClient);
      calls.push("result:" + id);
      return { job_id: id, result: { source: "other-host" } };
    },
  };
  const services = createWorkbenchRuntimeBackedBackendServices({
    runtimeClient,
    headlessResultsClient,
    captureStudyAuthority() {
      const generation = authority;
      return () => authority === generation;
    },
    recordsClient: {
      async fetchResults() { calls.push("results"); return { results: [] }; },
      async deleteResultRecord(id) {
        calls.push("delete-result:" + id);
        return { deleted: true, job_id: id, result: {} };
      },
      async updateResultRecord(id, result) {
        calls.push("update-result:" + id);
        return { job_id: id, result };
      },
    },
  });

  await services.runtimeStatus.fetchStatus({
    directMeshEndpointsText: "",
    directMeshSelectionMode: "healthiest",
    frontendRuntimeMode: "orchestrated_gui",
  });
  await services.jobHistory.fetchHistory();
  await services.workflow.fetchCatalog();
  await services.store.fetchCatalog({ kind: "operator" });
  await services.store.fetchEntry("operator", "solve.bar_1d");
  await services.workflow.submitWorkflow({ workflowId: "wf-a", inputArtifacts: {} });
  await services.adminData.fetchJob("job-a");
  await services.studyRun.fetchJob("job-b");
  await services.adminData.listResults();
  await services.adminData.updateResult("job-c", { label: "new" });
  await services.adminData.deleteResult("job-c");
  const authorized = services.studyReadback.captureAuthority();
  await services.studyReadback.fetchJob("job-d");
  assert.deepEqual((await services.studyReadback.fetchResult("job-d")).result, { source: "other-host" });
  assert.equal(authorized(), true);
  authority++;
  assert.equal(authorized(), false);

  assert.deepEqual(calls, [
    "health",
    "history",
    "catalog",
    "store:operator",
    "store:operator",
    "workflow:wf-a",
    "job:job-a",
    "job:job-b",
    "results",
    "update-result:job-c",
    "delete-result:job-c",
    "job:job-d",
    "result:job-d",
  ]);
});
