import assert from "node:assert/strict";
import test from "node:test";
import { modelingFixture } from "../support/modeling-fixtures.ts";
import { applyModelBatch } from "../../src/lib/workbench/model-batch-commands.ts";
import {
  editSelectionSets, findSet, reconcileSelectionSets, resolveSelectionSet, restoreSelectionSets,
  savedSelectionSets, selectionSets, targetByIds,
} from "../../src/lib/workbench/selection-sets.ts";

const end = { kind: "node", indices: [3, 1] } as const;
const posts = { kind: "member", indices: [3, 1] } as const;
const load = { kind: "loads", loads: { x: 0, y: -120, z: 0 }, distribution: "total" } as const;
const byName = (name: string) => ({ kind: "set" as const, name });

function namedFixture() {
  const named = editSelectionSets(modelingFixture(6), { op: "create", target: end, name: "End" });
  return editSelectionSets(named, { op: "create", target: posts, name: "Posts" });
}

test("selection sets: immutable editor metadata follows stable IDs in the original selection order", () => {
  const initial = modelingFixture(6);
  const mesh = editSelectionSets(initial, { op: "create", name: "  End  ", target: end });
  assert.deepEqual(savedSelectionSets(initial), {});
  assert.equal(mesh.nodes, initial.nodes);
  assert.equal(JSON.stringify(mesh), JSON.stringify(initial));
  assert.equal(editSelectionSets(mesh, { op: "replace", name: "END", target: end }), mesh);
  const reordered = reconcileSelectionSets(mesh, { ...mesh, nodes: [...mesh.nodes].reverse() });
  assert.deepEqual(resolveSelectionSet(reordered, "end"), { kind: "node", indices: [2, 4] });
  assert.deepEqual(findSet(mesh, "End").ids, ["n3", "n1"]);
  assert.deepEqual(resolveSelectionSet(mesh, "END"), end);
});

test("selection sets: reject ambiguous names, kinds, indices and object IDs", () => {
  const mesh = editSelectionSets(namedFixture(), { op: "create", target: end, name: "Café" });
  assert.throws(() => editSelectionSets(mesh, { op: "create", target: posts, name: " CAFE\u0301 " }), /duplicate_name/);
  assert.throws(() => editSelectionSets(mesh, { op: "rename", name: "End", nextName: "Posts" }), /duplicate_name/);
  assert.throws(() => editSelectionSets(mesh, { op: "replace", name: "End", target: posts }), /kind_mismatch/);
  assert.throws(() => editSelectionSets(mesh, { op: "create", target: posts, name: "  " }), /invalid_name/);
  for (const indices of [[], [0, 0], [-1], [1.2], [6]]) {
    assert.throws(() => editSelectionSets(mesh, { op: "create", target: { kind: "node", indices }, name: "Bad" }),
      /selection_set:/);
  }
  const nodes = [...mesh.nodes, mesh.nodes[0]];
  assert.throws(() => targetByIds({ ...mesh, nodes }, "node", ["n0"]), /ambiguous_id/);
  assert.deepEqual(selectionSets(mesh).map(s => s.name), ["End", "Posts", "Café"]);
});

test("selection sets: malformed imports never apply a valid prefix or retain mutable input aliases", () => {
  const mesh = modelingFixture(6);
  const entry = { name: "End", kind: "node", ids: ["n1"], missing: 0 };
  assert.throws(() => restoreSelectionSets(mesh, { schema_version: 2, entries: [entry] }), /invalid_format/);
  for (const invalid of [{ name: "end" }, { ids: ["n1", "n1"] }, { ids: ["gone"] }, { ids: [] },
    { kind: "other" }, { missing: -1 }, { missing: 0.5 }]) {
    assert.throws(() => restoreSelectionSets(mesh,
      { schema_version: 1, entries: [entry, { ...entry, name: "Other", ...invalid }] }), /selection_set:/);
    assert.deepEqual(selectionSets(mesh), []);
  }
  restoreSelectionSets(mesh, { schema_version: 1, entries: [entry] });
  entry.ids[0] = "n2";
  assert.deepEqual(resolveSelectionSet(mesh, "End").indices, [1]);
});

test("selection sets: partial and complete loss survive ID reuse and reopen until explicit repair", () => {
  const before = namedFixture();
  const deleted = applyModelBatch(before, {
    query: { kind: "indices", indices: [1, 4] }, operation: { kind: "delete", confirmDelete: true },
  }).model;
  assert.deepEqual(findSet(deleted, "End"), { name: "End", kind: "node", ids: ["n3"], missing: 1 });
  assert.deepEqual(findSet(deleted, "Posts"), { name: "Posts", kind: "member", ids: [], missing: 2 });
  const reused = reconcileSelectionSets(deleted, { ...deleted, ...modelingFixture(6) });
  const reopened = modelingFixture(6);
  restoreSelectionSets(reopened, JSON.parse(JSON.stringify(savedSelectionSets(reused))).selection_sets);
  assert.throws(() => resolveSelectionSet(reopened, "Posts"), /incomplete/);
  for (const invert of [true, false]) {
    assert.throws(() => applyModelBatch(reopened, { query: { ...byName("End"), invert }, operation: load }), /incomplete/);
  }
  assert.ok(reopened.nodes.every(node => node.load_y === 0));
  const fixed = editSelectionSets(reopened, { op: "replace", name: "End", target: end });
  assert.deepEqual(resolveSelectionSet(fixed, "End"), end);
  assert.deepEqual(resolveSelectionSet(before, "Posts"), posts);
});

test("selection sets: direct batch edits use only the named objects, not the current selection or neighbours", () => {
  const mesh = namedFixture();
  const operation = { kind: "members", scope: "selected", area: 0.025 } as const;
  const result = applyModelBatch(mesh, { query: byName("Posts"), operation }, [0, 1]);
  assert.deepEqual(result.exactMembers, posts.indices);
  assert.deepEqual(result.model.elements.map(m => m.area), [0.01, 0.025, 0.01, 0.025, 0.01]);
  const loaded = applyModelBatch(result.model, { query: byName("End"), operation: load }, [0, 5]);
  assert.deepEqual(loaded.model.nodes.map(n => n.load_y), [0, -60, 0, -60, 0, 0]);
  assert.throws(() => applyModelBatch(mesh, { query: byName("Posts"), operation: load }), /node_set_required/);
  assert.throws(() => applyModelBatch(mesh, { query: byName("End"), operation }), /member_set_required/);
  assert.throws(() => applyModelBatch(mesh, { query: { ...byName("Posts"), invert: true }, operation }), /member_set_required/);
});
