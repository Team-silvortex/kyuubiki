import test from "node:test";
import assert from "node:assert/strict";

import type { HeadlessWorkflowExecutionBatch } from "@/lib/scripting/workbench-headless-workflow-export";
import {
  buildHeadlessAgentDispatchPlanFromBackend,
  buildHeadlessOrchestraHandoffFromBackend,
  describeHeadlessHandoffReceiptForLog,
  submitHeadlessOrchestraHandoffFromBackend,
} from "@/components/workbench/workbench-headless-workflow-panel-actions";
import type { HeadlessHandoffReceipt } from "@/lib/api/headless-handoff-client";
import type { ProtocolAgentDescriptor } from "@/lib/api/runtime-types";

function batch(): HeadlessWorkflowExecutionBatch {
  return {
    exported_at: "2026-07-10T00:00:00.000Z",
    language: "ts",
    schema_version: "kyuubiki.headless-execution-batch/v1",
    steps: [
      {
        action: "service_health",
        guidanceNotes: [],
        index: 0,
        payload: { kind: "literal", value: {} },
        risk: "normal",
      },
    ],
    warnings: [],
    workflow_id: "workflow-a",
  };
}

function readControl() {
  return {
    credentials: { clusterTokenConfigured: true, controlPlaneTokenConfigured: true, directMeshTokenConfigured: false },
    directMeshEndpointsText: "127.0.0.1:5001",
    frontendRuntimeMode: "orchestrated_gui" as const,
  };
}

function protocolAgent(): ProtocolAgentDescriptor {
  return {
    id: "agent-a",
    host: "127.0.0.1",
    port: 5001,
    descriptor: {
      capabilities: [
        {
          id: "service-api",
          methods: ["health.check"],
          role: "service",
          tags: ["service_api"],
        },
      ],
      deployment_modes: ["local"],
      program: "kyuubiki-agent",
      protocol: {
        name: "kyuubiki.agent",
        rpc_version: 1,
        transport: { encoding: "json", kind: "http" },
        methods: ["health.check"],
      },
      role: "agent",
      runtime: {
        cluster_id: "cluster-a",
        headless: true,
        health_score: 90,
        peers: [],
        runtime_mode: "orchestrated_gui",
      },
    },
  };
}

function receipt(): HeadlessHandoffReceipt {
  return {
    accepted: true,
    authority_mode: "single_orchestrator",
    chosen_agent_count: 1,
    dispatch_override_count: 0,
    handoff_id: "handoff-a",
    has_dispatch_override: false,
    override_acknowledged: false,
    override_note: null,
    override_step_keys: [],
    override_summary: null,
    received_at: "2026-07-10T00:00:00.000Z",
    stage: "received",
    status_message: "received",
    step_count: 1,
    target_clusters: [],
    warning_count: 0,
    workflow_id: "workflow-a",
  };
}

test("headless workflow panel actions build dispatch plans from backend agents", async () => {
  const plan = await buildHeadlessAgentDispatchPlanFromBackend({
    backendService: {
      captureAuthority: () => () => true,
      fetchProtocolAgents: async () => ({
        agents: [protocolAgent()],
      }),
    },
    batch: batch(),
  });

  assert.equal(plan.workflow_id, "workflow-a");
  assert.equal(plan.steps[0]?.chosen_agent_id, "agent-a");
});

test("headless workflow panel actions build and submit orchestra handoffs", async () => {
  const seen: string[] = [];
  const backendService = {
    readControl, captureAuthority: () => () => true,
    fetchProtocolAgents: async () => {
      seen.push("agents");
      return { agents: [] };
    },
    submitHandoff: async (handoff: unknown) => {
      seen.push(`submit:${(handoff as { workflow_id: string }).workflow_id}`);
      return receipt();
    },
  };

  const handoff = await buildHeadlessOrchestraHandoffFromBackend({
    backendService,
    batch: batch(),
  });
  const submitted = await submitHeadlessOrchestraHandoffFromBackend({
    backendService,
    batch: batch(),
  });

  assert.equal(handoff.workflow_id, "workflow-a");
  assert.deepEqual(handoff.governance.config.connectivity, {
    declaredDirectMeshEndpoints: 1, controlPlaneTokenConfigured: true, clusterTokenConfigured: true, directMeshTokenConfigured: false,
  });
  assert.doesNotMatch(JSON.stringify(handoff), /ApiToken|127\.0\.0\.1/);
  assert.equal(handoff.runtime_manifest.source_of_truth, "central_orchestrator_library");
  assert.deepEqual(seen, ["agents", "agents", "submit:workflow-a"]);
  assert.deepEqual(submitted.receipt, receipt());
  assert.equal(describeHeadlessHandoffReceiptForLog({ handoff_id: "handoff-a", workflow_id: "workflow-a" }), '[handoff] {"handoff_id":"handoff-a","workflow_id":"workflow-a"}');
});

test("handoff stops on a changed authority and never acknowledges a receipt for another workflow", async () => {
  for (const phase of ["discovery", "submission", "close-before", "close-after", "mismatch", "rejected"]) {
    const owner = new AbortController();
    let current = true, writes = 0;
    const backendService = {
      readControl, captureAuthority: () => () => current,
      async fetchProtocolAgents() {
        if (phase === "discovery") current = false;
        if (phase === "close-before") owner.abort();
        return { agents: [] };
      },
      async submitHandoff() {
        writes++;
        if (phase === "submission") current = false;
        if (phase === "close-after") owner.abort();
        return { ...receipt(), accepted: phase !== "rejected", workflow_id: phase === "mismatch" ? "other" : "workflow-a" };
      },
    };
    await assert.rejects(
      submitHeadlessOrchestraHandoffFromBackend({ backendService, batch: batch(), signal: owner.signal }),
      phase === "mismatch" || phase === "rejected" ? /unconfirmed/ : /backend changed/,
    );
    assert.equal(writes, phase === "discovery" || phase === "close-before" ? 0 : 1);
  }
});
