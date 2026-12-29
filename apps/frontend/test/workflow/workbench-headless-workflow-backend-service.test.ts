import test from "node:test";
import assert from "node:assert/strict";

import type { HeadlessHandoffApiClient } from "@/lib/api/headless-handoff-client";
import type { RuntimeApiClient } from "@/lib/api/runtime-client";
import { createWorkbenchHeadlessWorkflowBackendService } from "@/lib/workbench/headless-workflow-backend-service-core";

test("headless workflow backend service composes runtime and handoff clients", async () => {
  const calls: string[] = [];
  const handoffClient = {
    fetchHeadlessOrchestraHandoffHistory: async () => {
      calls.push("handoff-history");
      return { handoffs: [] };
    },
    fetchHeadlessOrchestraHandoffSnapshot: async (handoffId: string) => {
      calls.push(`handoff-snapshot:${handoffId}`);
      return snapshot(handoffId);
    },
    fetchHeadlessOrchestraHandoffStatus: async (handoffId: string) => {
      calls.push(`handoff-status:${handoffId}`);
      return { handoff_id: handoffId };
    },
    submitHeadlessOrchestraHandoff: async () => {
      calls.push("handoff-submit");
      return { handoff_id: "handoff-a" };
    },
  } as unknown as HeadlessHandoffApiClient;
  const runtimeClient = {
    fetchHealth: async () => {
      calls.push("health");
      return { service: "fixture", status: "ok" };
    },
    fetchProtocolAgents: async () => {
      calls.push("protocol-agents");
      return { agents: [] };
    },
  } as unknown as RuntimeApiClient;
  const service = createWorkbenchHeadlessWorkflowBackendService({
    handoffClient, runtimeClient,
    captureAuthority: () => () => true,
    readControl: () => { throw Error("a health check does not require handoff settings"); },
  });

  await service.fetchProtocolAgents();
  const { steps } = await service.runBatch({
    schema_version: "kyuubiki.headless-execution-batch/v1", language: "ts", workflow_id: "custom",
    exported_at: "2026-07-10T00:00:00.000Z", warnings: [],
    steps: [{ index: 0, action: "service_health", risk: "normal", guidanceNotes: [], payload: {kind:"literal",value:{}} }],
  });
  assert.equal(steps[0].result.service, "fixture");
  await service.submitHandoff({} as never);
  await service.fetchHandoffStatus("handoff-a");
  await service.fetchHandoffHistory();
  await service.fetchHandoffSnapshot("handoff-a");

  assert.deepEqual(calls, [
    "protocol-agents",
    "health",
    "handoff-submit",
    "handoff-status:handoff-a",
    "handoff-history",
    "handoff-snapshot:handoff-a",
  ]);
});

function snapshot(id: string, workflow = "study") {
  return {
    handoff_id: id, workflow_id: workflow, envelope: {
      workflow_id: workflow, execution_batch: {workflow_id: workflow}, dispatch_plan: {workflow_id: workflow},
    },
  };
}

test("injected native-style clients keep their receiver for discovery, status, history and submission", async () => {
  class Handoffs {
    #id = "owned";
    async fetchHeadlessOrchestraHandoffHistory() { return {handoffs: [snapshot(this.#id)]}; }
    async fetchHeadlessOrchestraHandoffSnapshot() { return snapshot(this.#id); }
    async fetchHeadlessOrchestraHandoffStatus() { return snapshot(this.#id); }
    async submitHeadlessOrchestraHandoff() { return snapshot(this.#id); }
  }
  class Discovery {
    #agents = ["agent-1"];
    async fetchProtocolAgents() { return {agents:this.#agents}; }
  }
  const service = createWorkbenchHeadlessWorkflowBackendService({
    handoffClient: new Handoffs() as unknown as HeadlessHandoffApiClient,
    runtimeClient: new Discovery() as unknown as RuntimeApiClient,
    captureAuthority: () => () => true,
    readControl: () => { throw Error("not needed"); },
  });
  assert.deepEqual((await service.fetchProtocolAgents()).agents, ["agent-1"]);
  assert.equal((await service.fetchHandoffStatus("owned")).handoff_id, "owned");
  assert.equal((await service.fetchHandoffHistory()).handoffs[0].handoff_id, "owned");
  assert.equal((await service.fetchHandoffSnapshot("owned")).handoff_id, "owned");
  assert.equal((await service.submitHandoff({} as never)).handoff_id, "owned");
});

test("stale reads and mixed handoff identities cannot be presented as the selected snapshot", async () => {
  let current = true;
  let count = 0;
  const service = createWorkbenchHeadlessWorkflowBackendService({
    handoffClient: {
      async fetchHeadlessOrchestraHandoffHistory() {
        count++;
        current = false;
        return {handoffs:[]};
      },
      async fetchHeadlessOrchestraHandoffSnapshot() {
        return {...snapshot("right"), envelope:snapshot("right", "another").envelope};
      },
      async fetchHeadlessOrchestraHandoffStatus() { return snapshot("wrong"); },
    } as unknown as HeadlessHandoffApiClient,
    runtimeClient: {fetchProtocolAgents: async () => { throw Error("not needed"); }},
    captureAuthority: () => () => current,
    readControl: () => { throw Error("not needed"); },
  });
  await assert.rejects(service.fetchHandoffStatus("right"), /handoff/i);
  await assert.rejects(service.fetchHandoffSnapshot("right"), /handoff/i);
  await assert.rejects(service.fetchHandoffHistory(), /backend changed/);
  await assert.rejects(service.fetchHandoffHistory(), /backend changed/);
  assert.equal(count, 1);
});
