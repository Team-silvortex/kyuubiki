import assert from "node:assert/strict";
import test from "node:test";
import { readWorkbenchScriptSnapshot } from "../../src/components/workbench/workbench-script-snapshot.ts";

test("a public observation is not a live handle to the editor, connection or solver", () => {
  const workspaceState = {
    selectedProjectId: null, loadedModelName: "Beam", beamModel: { name: "large mesh" },
    selectedTruss3dNodes: [2, 4], memberDraftNodes: [1], job: { status: "solving", job_id: "internal" },
    resultRecords: [{ data: "large result" }], projects: [], message: "Ready",
  };
  const context = {
    workspaceState,
    shellState: { assistantApiKey: "fixture", controlPlaneApiToken: "fixture", clusterApiToken: "fixture", directMeshApiToken: "fixture" },
    runtime: { health: { status: "up" }, protocolAgents: [{ url: "internal" }] },
    session: {
      workflowController: { workflowPanelTab: "runs" }, deferredJobHistory: [],
      jobHistoryController: {}, adminSecurityState: {},
    },
  } as unknown as Parameters<typeof readWorkbenchScriptSnapshot>[0];
  const first = readWorkbenchScriptSnapshot(context, false);
  assert.equal(first.workflowPanelTab, "runs");
  assert.equal(first.jobStatus, "solving");
  assert.equal(first.protocolAgentCount, 1);
  assert.equal(first.resultCount, 1);
  assert.doesNotMatch(JSON.stringify(first), /fixture|large mesh|large result|internal/);
  first.selectedTruss3dNodeIndices.length = 0;
  first.memberDraftNodeIndices.push(99);
  const second = readWorkbenchScriptSnapshot(context, true);
  assert.deepEqual(second.selectedTruss3dNodeIndices, [2, 4]);
  assert.deepEqual(second.memberDraftNodeIndices, [1]);
  assert.equal(second.hasResult, true);
});
