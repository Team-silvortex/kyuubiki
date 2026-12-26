import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { createWorkbenchStudyObserver, observeWorkflow } from "../../src/lib/workbench/study-observation.ts";
import { parseImportedWorkflowPayload } from "../../src/components/workbench/workflow/workbench-workflow-package-adapter.ts";
import { createRunJournal } from "../../src/components/workbench/workflow/run-panel/journal.ts";
import { createWorkflowSession } from "../../src/components/workbench/workflow/workspace.ts";
import { applyParameterChange, parameterActions } from "../../src/components/workbench/workflow/subgraph/parameter-action.ts";
import { beginDraft, editDraft } from "../../src/components/workbench/workflow/run-panel/interaction.ts";
import { panelOutcome, publicGroups, runInputs, type RunSource } from "../../src/components/workbench/workflow/run-panel/model.ts";

function receiptGate() {
  let resolve!: () => void;
  const promise = new Promise<void>((release) => { resolve = release; });
  return { promise, resolve };
}

function setup() {
  const binding = { projectId: "plant", modelId: "rod", versionId: "v1" };
  const context = createWorkbenchProjectContext(binding);
  const observer = createWorkbenchStudyObserver();
  const journal = createRunJournal(() => {
    const project = context.captureBinding(), target = observer.captureBinding();
    return () => project() && target();
  });
  const raw = JSON.parse(readFileSync(new URL(
    "../../../../docs/assets/workflows/bar-load-ramp.workflow-package.json", import.meta.url,
  ), "utf8"));
  const { graph, inputArtifactTexts } = parseImportedWorkflowPayload(raw)!;
  const source: RunSource = { workflow: { id: graph.id, graph, name: "Rods", summary: "",
    version: "1", entry_inputs: [], output_artifacts: [] }, graph, texts: inputArtifactTexts!, origin: "draft" };
  const group = publicGroups(graph)[0];
  const frame = { source, group: group.id, layout: graph.editor_results, current: journal.capture() };
  const inputs = runInputs(graph, source.texts).inputArtifacts;
  return { binding, context, observer, journal, frame, inputs, group };
}

test("only edited drafts need protection, including when Builder is no longer mounted", () => {
  const { frame, observer } = setup();
  const { openDraft, hasDraft } = createWorkflowSession(observer.captureBinding);
  const { workflow, graph, texts } = frame.source;
  const slot = openDraft(workflow, () => ({ graph, texts }));
  const pristine = { graph, texts, importedPackage: null, diagnostics: [] };
  slot.save(pristine);
  assert.equal(hasDraft(), false);
  const edited = { ...pristine, texts: { start: "updated" } };
  slot.save(edited);
  assert.equal(hasDraft(), true);
  assert.equal(openDraft(workflow, () => assert.fail("must not rebuild inputs")).initial, edited);
  assert.equal(hasDraft(), true);
  observer.detachBinding();
  assert.equal(hasDraft(), false);
});

test("a remounted builder keeps one draft, never a replacement owner or a late write from a retired visit", () => {
  const { frame, context, binding } = setup();
  const { openDraft, retire } = createWorkflowSession(context.captureBinding);
  const { workflow, graph, texts } = frame.source;
  const draft = { graph, texts, importedPackage: null, diagnostics: [] };
  const first = openDraft(workflow);
  assert.equal(first.initial, undefined);
  first.save(draft);
  assert.equal(retire(workflow), false);
  const second = openDraft(workflow);
  assert.equal(first.current(), false);
  assert.equal(second.current(), true);
  assert.equal(second.initial, draft, "large inputs are shared by reference, not duplicated per tab visit");
  const edited = { ...draft, texts: { start: "edited" } };
  second.save(edited);
  first.save(draft);
  assert.equal(openDraft(workflow).initial, edited);
  const replacement = openDraft({ ...workflow });
  assert.equal(replacement.initial, undefined);
  replacement.save(draft);
  retire(workflow);
  replacement.save(edited);
  assert.equal(openDraft(workflow).initial, undefined);

  const outgoing = openDraft(workflow);
  outgoing.save(draft);
  context.update({ ...binding, projectId: "new" });
  context.update(binding);
  assert.equal(outgoing.current(), false, "returning to the same project does not authorize a late read");
  assert.equal(retire(workflow), true);
  outgoing.save(draft);
  assert.equal(openDraft(workflow).initial, undefined);
});

test("the editor cannot revive another target's inputs or overwrite the previous submitted checkpoint", async () => {
  const { observer, frame, group } = setup();
  const session = createWorkflowSession(observer.captureBinding);
  const { workflow, graph, texts } = frame.source;
  const slot = session.openDraft(workflow);
  const submitted = { ...frame, current: session.journal.capture() };
  session.journal.submit(submitted, [], (_id, _graph, _data, ack) => ack!("original"));
  await new Promise(resolve => setImmediate(resolve));
  const field = group.parameters[0].name;
  const edited = applyParameterChange(graph, parameterActions(graph, group).change(field, 0.65));
  slot.save({ graph: edited, texts, importedPackage: null, diagnostics: [] });
  assert.equal(session.openDraft(workflow).initial!.graph, edited);
  assert.equal(session.journal.snapshot()!.source.graph, graph);
  observer.detachBinding();
  assert.equal(session.retire(workflow), true);
  assert.equal(session.journal.snapshot(), null);
  assert.equal(session.openDraft(workflow).initial, undefined);
});

test("the last submitted frame receives a late ID with no view or model attached, once", async () => {
  const { journal, frame, inputs } = setup();
  const release = receiptGate();
  let posts = 0, changes = 0;
  const detach = journal.subscribe(() => changes++);
  const key = journal.submit(frame, [], async (id, graph, data, ack) => {
    ++posts;
    assert.equal(id, frame.source.workflow.id);
    assert.equal(graph.editor_results, undefined);
    assert.equal(graph.editor_subgraphs, undefined);
    assert.deepEqual(data, inputs);
    await release.promise;
    ack!("job-A");
  });
  assert.ok(key);
  detach();
  assert.equal(panelOutcome(journal.snapshot()!.attempt, []).phase, "pending");
  assert.equal(journal.submit(frame, [], () => { posts++; }), undefined);
  release.resolve();
  await new Promise(resolve => setImmediate(resolve));
  const last = journal.snapshot()!;
  assert.equal(last.attempt.id, "job-A");
  assert.equal(last.attempt.settled, true);
  assert.equal(panelOutcome(last.attempt, []).phase, "unconfirmed");
  assert.equal(changes, 1);
  const draft = beginDraft(last.source, last);
  assert.equal(draft.submission, key);
  assert.deepEqual(runInputs(draft.graph, draft.texts).inputArtifacts, inputs);
  assert.equal(posts, 1);
  assert.equal("inputArtifacts" in last, false);
});

test("the journal derives exactly the displayed inputs, rejects partial data and drops stale artifacts", async () => {
  const { journal, frame, inputs } = setup();
  const source = { ...frame.source, texts: { ...frame.source.texts, obsolete: "42" } };
  let posted;
  assert.equal(journal.submit({ ...frame, source: { ...source, texts: {} } }, [], () => {
    posted = "invalid";
  }), undefined);
  assert.equal(posted, undefined);
  assert.equal(journal.snapshot(), null);
  journal.submit({ ...frame, source }, [], (_id, _graph, data, ack) => {
    posted = data;
    ack!("original");
  });
  await new Promise(resolve => setImmediate(resolve));
  const saved = journal.snapshot()!.source;
  assert.deepEqual(posted, inputs);
  assert.deepEqual(saved.texts, frame.source.texts);
  assert.ok(Object.isFrozen(saved.texts));
  assert.deepEqual(runInputs(saved.graph, saved.texts).inputArtifacts, posted);
});

test("lost acknowledgement, duplicate ID, and late completion never attach a different job", async () => {
  const { journal, frame } = setup();
  let late: (id: string) => void;
  let posts = 0;
  const previous = [{ jobId: "old", workflowId: frame.source.graph.id, status: "completed" as const, progress: 1 }];
  for (const failure of ["lost", "collision", "invalid", "detached"]) {
    journal.submit(frame, previous, async (_w, _g, _a, ack) => {
      ++posts;
      late = ack!;
      if (failure === "collision") ack!("old");
      if (failure === "invalid") ack!(" ");
      if (failure === "detached") ack!("new");
      throw Error("response lost");
    });
    await new Promise(resolve => setImmediate(resolve));
    const { attempt } = journal.snapshot()!;
    assert.equal(attempt.id, failure === "detached" ? "new" : undefined);
    assert.equal(panelOutcome(attempt, previous).phase, "unconfirmed");
    assert.throws(() => late("other"), /unconfirmed/);
  }
  assert.equal(posts, 4);
});

test("a round trip to the same project or a new execution target cannot revive a receipt", async () => {
  for (const switchTo of ["model", "target"]) {
    const { context, binding, journal, frame, observer } = setup();
    const blocked = receiptGate();
    journal.submit(frame, [], async (_w, _g, _a, ack) => { await blocked.promise; ack!("stale"); });
    if (switchTo === "model") {
      context.update({ ...binding, versionId: "v2" });
      context.update(binding);
    } else observer.detachBinding();
    assert.equal(journal.snapshot(), null);
    journal.retire();
    assert.equal(journal.submit(frame, [], () => {}), undefined);
    const fresh = { ...frame, current: journal.capture() };
    journal.submit(fresh, [], (_w, _g, _a, ack) => { ack!("fresh"); });
    blocked.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(journal.snapshot()!.attempt.id, "fresh");
    assert.equal(journal.snapshot()!.attempt.settled, true);
  }
});

test("a panel does not steal foreground study observation; takeover only changes the visible publisher", () => {
  const { frame, observer } = setup();
  const owner = observer.acquire(frame.current, "display")!;
  const panel = observeWorkflow(observer, frame.current, true);
  const other = observeWorkflow(observer, frame.current, false);
  assert.equal(panel.claimDisplay(), false);
  assert.equal(owner.isCurrent(), true);
  ++observer.current;
  assert.equal(other.claimDisplay(), false, "the earlier foreground request cannot reclaim a newer slot");
  assert.equal(panel.ownsFeedback(), false);
  assert.equal(panel.tracking(), true);
  assert.equal(other.tracking(), false);
  observer.detachBinding();
  assert.equal(panel.tracking(), false);
});

test("visual edits keep the submitted measurements; parameter and input edits fork without mutating them", async () => {
  const { frame, journal, group } = setup();
  const key = journal.submit(frame, [], (_id, _graph, _data, ack) => { ack!("accepted"); })!;
  await new Promise(resolve => setImmediate(resolve));
  const panel = { ...frame.layout!, items: frame.layout!.items.slice(1) };
  journal.present(key, panel);
  const saved = journal.snapshot()!;
  const restored = beginDraft(saved.source, saved);
  assert.equal(restored.layout, panel);
  assert.equal(restored.submission, key);
  const noView = editDraft(restored, { kind: "layout", panel: undefined });
  assert.equal(noView.submission, key);
  const change = parameterActions(noView.graph, group).change(group.parameters[0].name, 0.75);
  assert.throws(() => editDraft(noView, { ...change, group: "private" }), /stale/);
  assert.throws(() => editDraft(noView, { ...change, value: 0.9 }), /parameter/);
  const changed = editDraft(noView, change);
  assert.equal(changed.submission, undefined);
  assert.notDeepEqual(changed.graph, frame.source.graph);
  const undone = editDraft(changed, { kind: "undo" });
  assert.equal(undone.graph, frame.source.graph);
  assert.equal(undone.submission, undefined);
  const replaced = editDraft(restored, { kind: "inputs", data: null });
  assert.equal(replaced.badFile, true);
  assert.equal(replaced.submission, undefined);
  assert.deepEqual(replaced.texts, {});
  assert.equal(journal.snapshot(), saved);
  journal.present(key, undefined);
  const withoutLayout = journal.snapshot()!;
  assert.equal(beginDraft(withoutLayout.source, withoutLayout).layout, undefined);
});

test("manual and text actions target the same host field and cannot be replayed on another revision", () => {
  const { frame: { source }, group } = setup();
  const graph = source.graph, name = group.parameters[0].name;
  const actions = parameterActions(graph, group);
  assert.equal(actions.read(name), 0.5);
  assert.deepEqual(actions.parse(name, "0.86"), { reason: "outside_range" });
  assert.deepEqual(actions.parse(name, "1e-450"), { reason: "invalid_number" });
  assert.throws(() => actions.change(name, "0.75"), /invalid/);
  assert.throws(() => actions.change(name, 0.9), /invalid/);
  assert.throws(() => actions.parse("rules.0.scale", "1"), /private/);
  const human = actions.change(name, 0.75);
  const proposal = actions.parse(name, "7.5e-1");
  assert.equal(typeof proposal.value, "number");
  assert.ok(proposal.value !== undefined);
  const lese = actions.change(name, proposal.value);
  assert.deepEqual(lese, human);
  assert.throws(() => applyParameterChange(structuredClone(graph), lese), /stale/);
  const after = editDraft(beginDraft(source), human).graph;
  assert.deepEqual(after, applyParameterChange(graph, lese));
  assert.throws(() => applyParameterChange(after, human), /stale/);
  assert.equal(parameterActions(after, publicGroups(after)[0]).read(name), 0.75);
  assert.equal(actions.read(name), 0.5);
});
