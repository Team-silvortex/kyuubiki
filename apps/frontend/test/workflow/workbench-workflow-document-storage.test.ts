import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKBENCH_WORKFLOW_DRAFTS_KEY, saveStoredWorkflowDraft, listStoredWorkflowDrafts,
  removeStoredWorkflowDraft,
} from "../../src/components/workbench/workflow/workbench-workflow-draft-storage.ts";
import {
  WORKBENCH_LOCAL_WORKFLOWS_KEY, saveStoredLocalWorkflow, listStoredLocalWorkflows,
  duplicateStoredLocalWorkflow, removeStoredLocalWorkflow, renameStoredLocalWorkflow,
  updateStoredLocalWorkflowMetadata,
} from "../../src/components/workbench/workflow/workbench-workflow-local-storage.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "window");
test.afterEach(() => {
  if (original) Object.defineProperty(globalThis, "window", original);
  else Reflect.deleteProperty(globalThis, "window");
});

function memory() {
  const state = {
    raw: null as string | null,
    blocked: false,
    afterRead: undefined as (() => void) | undefined,
    writes: 0,
  };
  const localStorage = {
    getItem() {
      if (state.blocked) throw new Error("read temporarily unavailable");
      const raw = state.raw;
      const change = state.afterRead;
      state.afterRead = undefined;
      change?.();
      return raw;
    },
    setItem(_key: string, raw: string) { state.writes++; state.raw = raw; },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  return state;
}

const workflowId = "notes";
function blank(name: string) {
  return { schema_version: "kyuubiki.workflow-graph/v1", id: workflowId, name, nodes: [], edges: [] };
}

for (const { name, save, list, remove } of [
  {
    name: WORKBENCH_WORKFLOW_DRAFTS_KEY,
    save: (title: string) => saveStoredWorkflowDraft({ workflowId, workflowName: title, graph: blank(title) }),
    list: () => listStoredWorkflowDrafts(workflowId),
    remove: removeStoredWorkflowDraft,
  },
  {
    name: WORKBENCH_LOCAL_WORKFLOWS_KEY,
    save: (title: string) => saveStoredLocalWorkflow({ sourceWorkflowId: workflowId, workflowName: title, graph: blank(title) }),
    list: () => listStoredLocalWorkflows(),
    remove: removeStoredLocalWorkflow,
  },
]) {
  test(name + ": failed read is not an empty collection, and explicit retry keeps both drafts", () => {
    const state = memory();
    const first = save("Document A");
    assert.ok(first);
    const before = state.raw;
    state.blocked = true;
    assert.deepEqual(list(), []);
    assert.equal(save("Document B"), null);
    assert.equal(state.raw, before);
    assert.equal(state.writes, 1);
    state.blocked = false;
    const second = save("Document B");
    assert.ok(second);
    assert.deepEqual(list().map(item => item.id), [second.id, first.id]);
  });

  test(name + ": malformed collections survive listing, saving and deleting byte for byte", () => {
    const state = memory();
    for (const bad of ["", "[", "null", "{}", '[{"id":"older-note"}]']) {
      state.raw = bad;
      assert.deepEqual(list(), []);
      assert.equal(remove("older-note"), false);
      assert.equal(save("New note"), null, bad);
      assert.equal(state.raw, bad);
      assert.equal(state.writes, 0);
    }
  });

  test(name + ": normalization and explicit changes cannot replace a newer list", () => {
    const state = memory();
    const first = save("Document A");
    assert.ok(first);
    const original = state.raw!;
    const second = save("Document B");
    assert.ok(second);
    const replacement = state.raw;
    for (const action of ["list", "save", "delete"]) {
      state.raw = action === "list" ? "  " + original : original;
      state.afterRead = () => { state.raw = replacement; };
      if (action === "list") list();
      else if (action === "save") assert.equal(save("Other"), null);
      else assert.equal(remove(first.id), false);
      assert.equal(state.raw, replacement, action);
      assert.deepEqual(list().map(item => item.id), [second.id, first.id]);
      assert.equal(state.writes, 2);
    }
  });
}

test("local copy and metadata changes are tied to the version the editor read", () => {
  const state = memory();
  const note = saveStoredLocalWorkflow({ sourceWorkflowId: workflowId, workflowName: "A", graph: blank("A") });
  assert.ok(note);
  const raw = state.raw;
  for (const change of [
    () => duplicateStoredLocalWorkflow(note.id),
    () => renameStoredLocalWorkflow(note.id, "B"),
    () => updateStoredLocalWorkflowMetadata(note.id, { summary: "First version", notes: "Draft" }),
  ]) {
    state.raw = raw;
    state.afterRead = () => { state.raw = "[]"; };
    assert.ok(!change());
    assert.equal(state.raw, "[]");
    assert.equal(state.writes, 1);
  }
});
