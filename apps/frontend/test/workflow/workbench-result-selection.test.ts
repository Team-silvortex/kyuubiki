import test from "node:test";
import assert from "node:assert/strict";
import { selectionOffset, targetForSelection } from "../../src/components/workbench/workbench-result-selection.ts";
import type { ResultWindowState } from "../../src/lib/workbench/result-window.ts";
import { handleWorkbenchScriptStateAction } from "../../src/components/workbench/workbench-script-state-controller.ts";

const rows = (offset: number, count: number) => Array.from({ length: count }, (_, i) => ({ index: offset + i }));
const page: ResultWindowState = {
  jobId: "spatial", studyKind: "truss_3d", totalNodes: 501, totalElements: 500,
  limit: 240, offset: 0, nodes: rows(0, 240), elements: rows(0, 240), geometryNodes: rows(0, 360),
};

test("selection follows the correct collection including extra geometry and the off-grid last window", () => {
  assert.equal(selectionOffset(page, { kind: "node", index: 319 }), 0);
  assert.equal(selectionOffset(page, { kind: "member", index: 319 }), 240);
  assert.equal(selectionOffset(page, { kind: "node", index: 470 }), 240);
  assert.equal(selectionOffset(page, { kind: "node", index: 500 }), 261);
  assert.equal(selectionOffset(page, { kind: "member", index: 499 }), 261);
  assert.equal(selectionOffset({ ...page, nodes: rows(261, 240), geometryNodes: undefined, offset: 261 },
    { kind: "node", index: 2 }), 0);
  assert.deepEqual(targetForSelection(page, "selection/set3d", { anchorNodeIndex: 0 }), { kind: "node", index: 0 });
  assert.deepEqual(targetForSelection(page, "selection/set", { elementIndex: 0, nodeIndex: null }), { kind: "member", index: 0 });
  assert.equal(targetForSelection(page, "selection/set3d", { linkMode: true }), null);
  for (const index of [-1, 1.5, 501, NaN]) {
    assert.throws(() => selectionOffset(page, { kind: "node", index }), /out_of_range/);
    assert.throws(() => targetForSelection(page, "selection/set3d", { nodeIndices: [0, index] }), /out_of_range/);
  }
  assert.throws(() => targetForSelection(page, "selection/set", { elementIndex: 500 }), /out_of_range/);
  assert.throws(() => targetForSelection(page, "selection/set3d", { anchorNodeIndex: "0" }), /invalid_index/);
});

test("a page read cannot publish an unconfirmed selection, a late pick after takeover or a stale member", async () => {
  const calls: unknown[] = [];
  const pick = (action: string, prepareResultSelection: () => Promise<void>, selectionSignal?: AbortSignal) =>
    handleWorkbenchScriptStateAction({
      action, prepareResultSelection, selectionSignal,
      payload: action === "selection/set" ? { elementIndex: 499 } : { nodeIndices: [500], anchorNodeIndex: 500 },
      setSelectedNode: (node: unknown) => calls.push({ node }),
      setSelectedElement: (member: unknown) => calls.push({ member }),
      setSelectedTruss3dNodes: (group: unknown) => calls.push({ group }),
    } as unknown as Parameters<typeof handleWorkbenchScriptStateAction>[0]);
  for (const action of ["selection/set", "selection/set3d"]) {
    await assert.rejects(pick(action, async () => { throw Error("selection:page_unavailable"); }), /page_unavailable/);
    const session = new AbortController();
    await assert.rejects(pick(action, async () => session.abort(), session.signal), /interrupted/);
    assert.deepEqual(calls, []);
  }
  await pick("selection/set", async () => {});
  assert.deepEqual(calls.splice(0), [{ group: [] }, { node: null }, { member: 499 }]);
  await pick("selection/set3d", async () => {});
  assert.deepEqual(calls, [{ group: [500] }, { node: 500 }, { member: null }]);
});
