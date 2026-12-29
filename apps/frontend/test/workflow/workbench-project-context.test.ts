import test from "node:test";
import assert from "node:assert/strict";
import { createWorkbenchProjectContext, createWorkbenchProjectSession } from "../../src/lib/workbench/project-context.ts";

const original = { projectId: "a", modelId: "model-a", versionId: "version-a" };

test("edits retire pending editor adoption, not the persisted binding or catalog", () => {
  const context = createWorkbenchProjectContext(original);
  const bound = context.captureBinding();
  const save = context.beginDraftAction();
  const catalog = context.capture();
  context.update(original);
  assert.ok(save());
  context.draftChanged();
  context.draftChanged(); // e.g. edit and undo
  assert.equal(save(), false);
  assert.ok(catalog());
  assert.ok(bound());
  for (const kind of ["model", "version"] as const) {
    const opening = context.beginOpen(kind, kind + "-b");
    assert.ok(opening.isCurrent());
    context.draftChanged();
    assert.equal(opening.isCurrent(), false);
    opening.finish();
    assert.equal(context.navigation.current(), null);
    assert.deepEqual(context.current(), original);
  }
  const next = context.beginDraftAction();
  assert.ok(next());
  context.dispose();
  context.mount();
  assert.equal(next(), false);
});

test("project context rejects an old request even after navigating away and back", () => {
  const context = createWorkbenchProjectContext(original);
  const current = context.capture();
  context.update({ projectId: "b", modelId: null, versionId: null });
  context.update(original);
  assert.equal(current(), false);
  assert.deepEqual(context.current(), original);
});

test("project context latest operation intent wins without requiring a selection change", () => {
  const context = createWorkbenchProjectContext(original);
  const first = context.begin();
  const second = context.begin();
  assert.equal(first(), false);
  assert.equal(second(), true);
  context.update({ ...original });
  assert.equal(second(), true, "unrelated renders must not invalidate the operation");
});

for (const key of ["projectId", "modelId", "versionId"] as const) {
  test(`project context invalidates pending work when ${key} changes`, () => {
    const context = createWorkbenchProjectContext(original);
    const current = context.capture();
    context.update({ ...original, [key]: "changed" });
    assert.equal(current(), false);
  });
}

test("project context unmount permanently invalidates old tickets and protects its selection value", () => {
  const context = createWorkbenchProjectContext(original);
  const current = context.begin();
  context.current().projectId = "external mutation";
  assert.deepEqual(context.current(), original);
  context.dispose();
  assert.equal(current(), false);
  const whileUnmounted = context.capture();
  assert.equal(whileUnmounted(), false);
  context.mount();
  assert.equal(current(), false);
  assert.equal(whileUnmounted(), false);
  assert.equal(context.begin()(), true);
});

for (const kind of ["projectId", "modelId", "versionId"] as const) {
  test(`project context deletion detaches only the removed ${kind} and its descendants`, () => {
    const context = createWorkbenchProjectContext(original);
    const reading = context.begin();
    assert.equal(context.detachDeleted(kind, "unrelated"), null);
    assert.equal(reading(), true);
    const expected = {
      projectId: kind === "projectId" ? null : original.projectId,
      modelId: kind === "versionId" ? original.modelId : null,
      versionId: null,
    };
    assert.deepEqual(context.detachDeleted(kind, original[kind]), expected);
    assert.deepEqual(context.current(), expected);
    assert.equal(reading(), false, "a pending read cannot reattach a deleted record");
    assert.equal(context.hasModel(original.modelId), kind === "versionId");
    assert.equal(context.detachDeleted(kind, original[kind]), null, "repeated completion is harmless");
  });

  test(`project context does not reconcile deleted ${kind} after unmount`, () => {
    const context = createWorkbenchProjectContext(original);
    context.dispose();
    assert.equal(context.detachDeleted(kind, original[kind]), null);
    assert.equal(context.hasModel(original.modelId), false);
    assert.deepEqual(context.current(), original);
  });
}

test("opening a model marks only the latest read busy without changing the input binding", () => {
  const context = createWorkbenchProjectContext(original);
  const binding = context.captureBinding();
  const seen: (string | undefined)[] = [];
  const off = context.navigation.subscribe(() => seen.push(context.navigation.current()?.id));
  const stale = context.beginOpen("model", "new");
  const latest = context.beginOpen("model", "new");
  stale.finish();
  assert.equal(stale.isCurrent(), false);
  assert.equal(latest.isCurrent(), true);
  assert.deepEqual(context.navigation.current(), { kind: "model", id: "new" });
  assert.equal(binding(), true);
  assert.deepEqual(context.current(), original);
  latest.finish();
  latest.finish();
  assert.deepEqual(seen, ["new", "new", undefined]);
  assert.equal(binding(), true);
  off();
  context.beginOpen("version", "version-b");
  context.update({ ...original, versionId: "version-b" });
  assert.equal(binding(), false);
  context.dispose();
  assert.equal(context.navigation.current(), null);
  assert.equal(seen.length, 3);
});

test("leaving a project removes its pending selection guard even if the read never returns", () => {
  const context = createWorkbenchProjectContext(original);
  const first = context.beginOpen("version", "version-b");
  context.begin();
  assert.equal(first.isCurrent(), false);
  assert.equal(context.navigation.current(), null);
  const other = context.beginOpen("model", "model-b");
  first.finish();
  assert.equal(context.navigation.current()?.id, "model-b");
  context.update({ projectId: "different", modelId: null, versionId: null });
  assert.equal(other.isCurrent(), false);
  assert.equal(context.navigation.current(), null);
});

test("changing hosts transfers only the committed identity, never outstanding editor rights", () => {
  const project = createWorkbenchProjectSession({ ...original, pending: "save", approved: true } as typeof original);
  const first = project.attach();
  const prior = first.captureBinding();
  const read = first.beginOpen("version", "other");
  const staleUpdates: string[] = [];
  const unsubscribe = first.selection.subscribe(() => staleUpdates.push("old"));
  const next = project.attach();
  assert.deepEqual(next.current(), original);
  assert.equal(first.navigation.current(), null);
  assert.equal(next.navigation.current(), null);
  assert.equal(read.isCurrent(), false);
  assert.equal(prior(), false);
  const writing = next.beginDraftAction();
  first.selection.setSelectedProjectId("late");
  assert.equal(first.update({ ...original, modelId: "stale" })(), false);
  first.dispose();
  first.mount();
  first.draftChanged();
  read.finish();
  assert.equal(first.begin()(), false);
  assert.equal(first.detachDeleted("projectId", "a"), null);
  assert.equal(writing(), true);
  assert.deepEqual(project.current(), original);
  next.selection.setSelectedVersionId("current");
  assert.equal(writing(), false);
  assert.deepEqual(staleUpdates, []);
  unsubscribe();
});

test("host lifetimes expire local handles without changing project state", () => {
  const ctx = createWorkbenchProjectContext(original);
  const originalSnapshot = ctx.selection.current();
  const first = ctx.captureBinding();
  ctx.dispose();
  const detached = ctx.captureBinding();
  ctx.selection.setSelectedModelId("late");
  ctx.mount();
  ctx.mount();
  assert.equal(first(), false);
  assert.equal(detached(), false);
  assert.equal(ctx.selection.current(), originalSnapshot);
  const active = ctx.captureBinding();
  const changes: unknown[] = [];
  const unsubscribe = ctx.selection.subscribe(() => changes.push(ctx.selection.current()));
  ctx.update(original);
  ctx.selection.setSelectedModelId(original.modelId);
  assert.ok(active());
  ctx.selection.setSelectedModelId("other");
  ctx.selection.setSelectedProjectId("new");
  unsubscribe();
  assert.deepEqual(changes, [
    { ...original, modelId: "other", versionId: null },
    { projectId: "new", modelId: null, versionId: null },
  ]);
  assert.equal(active(), false);
  assert.ok(Object.isFrozen(ctx.selection.current()));
});

test("a remount does not inherit observers or accept delayed cleanup from the previous host", () => {
  const ctx = createWorkbenchProjectContext(original);
  const seen: string[] = [];
  const render = () => seen.push("current");
  const off = ctx.selection.subscribe(render);
  ctx.selection.subscribe(() => seen.push("stale"));
  ctx.navigation.subscribe(() => seen.push("old navigation"));
  ctx.dispose();
  ctx.selection.subscribe(() => seen.push("while detached"));
  ctx.mount();
  ctx.selection.subscribe(render);
  off();
  ctx.beginOpen("model", "b");
  ctx.selection.setSelectedProjectId("b");
  assert.deepEqual(seen, ["current"]);
});

test("a subscriber changing selection cannot transfer its ticket back to the initiating operation", () => {
  const ctx = createWorkbenchProjectContext(original);
  ctx.selection.subscribe(() => ctx.selection.setSelectedProjectId("next"));
  const saving = ctx.update({ ...original, versionId: "saved" });
  assert.equal(saving(), false);
  assert.deepEqual(ctx.current(), { projectId: "next", modelId: null, versionId: null });
  ctx.beginOpen("model", "pending");
  ctx.navigation.subscribe(() => ctx.draftChanged());
  assert.equal(ctx.beginDraftAction()(), false);
});
