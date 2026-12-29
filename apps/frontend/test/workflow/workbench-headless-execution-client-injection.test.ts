import test from "node:test";
import assert from "node:assert/strict";

import type { HeadlessResultsApiClient } from "@/lib/api/headless-results-client";
import type { ProjectApiClient } from "@/lib/api/project-client";
import type { RuntimeApiClient } from "@/lib/api/runtime-client";
import { executeHeadlessBatch } from "@/lib/workbench/headless-execution-core";
import type { HeadlessWorkflowExecutionBatch } from "@/lib/api/headless-handoff-types";

function literal(value: unknown) {
  return { kind: "literal" as const, value };
}

function step(action: string, payload: unknown = {}, index = 0) {
  return { action, guidanceNotes: [], index, payload: literal(payload), risk: "normal" as const };
}

function batch(steps: HeadlessWorkflowExecutionBatch["steps"]): HeadlessWorkflowExecutionBatch {
  return {
    exported_at: "2026-07-10T00:00:00.000Z",
    language: "ts",
    schema_version: "kyuubiki.headless-execution-batch/v1",
    steps,
    warnings: [],
    workflow_id: "test-workflow",
  };
}

test("headless execution batch uses injected project and runtime clients", async () => {
  const calls: string[] = [];
  const projectClient = {
    createProject: async (input: { name: string }) => {
      calls.push(`project:${input.name}`);
      return { project: { project_id: "project-a", name: input.name } };
    },
    createModel: async (projectId: string, input: { name: string; kind: string }) => {
      calls.push(`model:${projectId}:${input.name}:${input.kind}`);
      return { model: { model_id: "model-a", kind: input.kind } };
    },
    createModelVersion: async (modelId: string, input: { payload: Record<string, unknown> }) => {
      calls.push(`version:${modelId}:${Object.keys(input.payload).join(",")}`);
      return { version: { version_id: "version-a", kind: "truss_3d" } };
    },
  } as unknown as ProjectApiClient;
  const runtimeClient = {
    fetchHealth: async () => {
      calls.push("health");
      return { service: "runtime", status: "ok" };
    },
  } as unknown as RuntimeApiClient;

  const result = await executeHeadlessBatch(
    batch([
      { action: "service_health", guidanceNotes: [], index: 0, payload: literal({}), risk: "normal" },
      {
        action: "project_create",
        guidanceNotes: [],
        index: 1,
        payload: literal({ name: "Headless" }),
        risk: "normal",
      },
      {
        action: "model_create",
        guidanceNotes: [],
        index: 2,
        payload: literal({ kind: "truss_2d", name: "Model", project_id: "project-a", payload: {} }),
        risk: "normal",
      },
      {
        action: "model_version_create",
        guidanceNotes: [],
        index: 3,
        payload: literal({ model_id: "model-a", payload: { nodes: [] } }),
        risk: "normal",
      },
    ]),
    { projectClient, runtimeClient },
  );

  assert.deepEqual(calls, [
    "health",
    "project:Headless",
    "model:project-a:Model:truss_2d",
    "version:model-a:nodes",
  ]);
  assert.deepEqual(result.steps.map((step) => step.result), [
    { service: "runtime", status: "ok", solver_endpoints: [] },
    { project_id: "project-a", name: "Headless" },
    { model_id: "model-a", kind: "truss_2d", latest_version_id: null },
    { model_version_id: "version-a", kind: "truss_3d" },
  ]);
});

test("headless execution batch uses injected result client for direct mesh result reads", async () => {
  const calls: string[] = [];
  const headlessResultsClient = {
    fetchDirectMeshResultRecord: async (jobId: string) => {
      calls.push(`direct-result:${jobId}`);
      return { job_id: jobId, result: { energy: 42 } };
    },
  } as unknown as HeadlessResultsApiClient;

  const result = await executeHeadlessBatch(
    batch([
      {
        action: "result_fetch",
        guidanceNotes: [],
        index: 0,
        payload: literal({ direct_mesh: true, job_id: "job-a" }),
        risk: "normal",
      },
    ]),
    { headlessResultsClient },
  );

  assert.deepEqual(calls, ["direct-result:job-a"]);
  assert.deepEqual(result.steps[0]?.result, { job_id: "job-a", result: { energy: 42 } });
});

test("headless job wait rejects unknown backend statuses instead of polling to timeout", async () => {
  const runtimeClient = {
    fetchJobStatus: async () => ({
      job: {
        job_id: "job-invalid",
        status: "mystery",
        worker_id: null,
        progress: 0.25,
      },
    }),
  } as unknown as RuntimeApiClient;

  await assert.rejects(
    executeHeadlessBatch(
      batch([
        {
          action: "job_wait",
          guidanceNotes: [],
          index: 0,
          payload: literal({ job_id: "job-invalid", interval_ms: 1, timeout_ms: 5 }),
          risk: "normal",
        },
      ]),
      { runtimeClient },
    ),
    /Unexpected job status.*mystery/,
  );
});

test("partial hosts preflight the entire batch before the first write or event", async () => {
  const calls: string[] = [];
  const projectClient = {
    async createProject() { calls.push("write"); throw Error("unexpected write"); },
  };
  for (const [action, expected] of [
    ["service_health", /fetchHealth/],
    ["result_fetch", /fetchResultRecord/],
    ["model_create", /createModel/],
    ["unsupported", /Unsupported headless execution action/],
  ] as const) {
    await assert.rejects(executeHeadlessBatch(
      batch([step("project_create"), step(action, {}, 1)]),
      { projectClient }, event => calls.push(event.message),
    ), expected);
  }
  assert.deepEqual(calls, []);
});

test("an output-dependent result route needs both readers, a literal only its own", async () => {
  const calls: string[] = [];
  const clients = { headlessResultsClient: {
    async fetchResultRecord(id: string) {
      calls.push(id);
      return { job_id: id, result: { energy: 42 } };
    },
  } };
  const request = batch([{
    ...step("result_fetch"),
    payload: { kind: "object", fields: { job_id: literal("id"), direct_mesh: literal(false) } },
  }]);
  await executeHeadlessBatch(request, clients);
  request.steps.push({
    ...step("result_fetch", {}, 1),
    payload: { kind: "object", fields: {
      direct_mesh: { kind: "binding", source: { kind: "step_result", step: 0, output: "direct" } },
    } },
  });
  await assert.rejects(executeHeadlessBatch(request, clients), /fetchDirectMeshResultRecord/);
  assert.deepEqual(calls, ["id"]);
});

test("changing the backend after a write never replays it or runs the next step", async () => {
  let current = true;
  const calls: string[] = [];
  await assert.rejects(executeHeadlessBatch(batch([step("project_create"), step("result_fetch", {}, 1)]), {
    captureAuthority: () => () => current,
    projectClient: {
      async createProject() {
        calls.push("write");
        current = false;
        return { project: { project_id: "first", name: "first" } } as never;
      },
    },
    headlessResultsClient: { async fetchResultRecord() { throw Error("unexpected read"); } },
  }, event => calls.push(event.message)), /backend changed/);
  assert.deepEqual(calls, ["[step 0] start project_create", "write"]);
});

test("switching hosts inside a multi-call action stops before the fallback request or solve", async () => {
  for (const operation of ["solve_from_model_version", "result_fetch"]) {
    let current = true;
    const calls: string[] = [];
    const request = batch([step(operation, { job_id: "job", model_version_id: "v1", prefer_job_result: true })]);
    await assert.rejects(executeHeadlessBatch(request, {
      captureAuthority: () => () => current,
      projectClient: { async fetchModelVersion() {
        calls.push("version");
        current = false;
        return { version: { version_id: "v1" } } as never;
      } },
      runtimeClient: {
        async fetchJobStatus() {
          calls.push("job");
          current = false;
          return { job: { job_id: "job" } } as never;
        },
        async createDirectMeshSolve() { throw Error("unexpected solve"); },
      },
      headlessResultsClient: { async fetchResultRecord() { throw Error("unexpected fallback"); } },
    }), /backend changed/);
    assert.deepEqual(calls, [operation === "result_fetch" ? "job" : "version"]);
  }
});

test("batch readback must match the requested job or version", async () => {
  const clients = {
    runtimeClient: {
      async fetchJobStatus() { return { job: { job_id: "other" } } as never; },
      async createDirectMeshSolve() { throw Error("unexpected solve"); },
    },
    headlessResultsClient: { async fetchResultRecord() { return { job_id: "other", result: {} }; } },
    projectClient: { async fetchModelVersion() { return { version: { version_id: "other" } } as never; } },
  };
  for (const action of ["job_fetch", "job_wait", "result_fetch"]) {
    await assert.rejects(executeHeadlessBatch(batch([step(action, { job_id: "expected" })]), clients), /another job/);
  }
  await assert.rejects(executeHeadlessBatch(batch([
    step("solve_from_model_version", { model_version_id: "v1" }),
  ]), clients), /model version changed/);
});

test("a caller changing the original steps or method after preflight cannot redirect a later read", async () => {
  const request = batch([step("result_fetch", {job_id:"original"})]);
  const clients = {
    headlessResultsClient: { async fetchResultRecord(id: string) { return { job_id:id, result:{ value:1 } }; } },
  };
  const response = await executeHeadlessBatch(request, clients, () => {
    request.steps[0].payload = literal({ job_id:"replacement" });
    clients.headlessResultsClient.fetchResultRecord = async () => { throw Error("unexpected reroute"); };
  });
  assert.deepEqual(response.steps[0].result, { job_id:"original", result:{value:1} });
});
