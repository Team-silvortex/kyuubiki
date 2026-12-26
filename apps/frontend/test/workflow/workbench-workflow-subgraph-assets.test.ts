import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, beforeEach } from "node:test";
import type { WorkflowGraphDefinition as Graph } from "../../src/lib/api/workflow-types.ts";
import { executionGraph } from "../../src/lib/workbench/workflow-executable.ts";
import { buildWorkflowPackage } from "../../src/components/workbench/workflow/workbench-workflow-package.ts";
import { parseImportedWorkflowPayload } from "../../src/components/workbench/workflow/workbench-workflow-package-adapter.ts";
import {
  WORKBENCH_LOCAL_WORKFLOWS_KEY, saveStoredLocalWorkflow, findStoredLocalWorkflow, subscribeLocalWorkflowChanges,
} from "../../src/components/workbench/workflow/workbench-workflow-local-storage.ts";
import { saveStoredWorkflowDraft, WORKBENCH_WORKFLOW_DRAFTS_KEY } from "../../src/components/workbench/workflow/workbench-workflow-draft-storage.ts";
import {
  ASSET_LIBRARY, applyBatch, previewBatch, previewGraph, publish, readLibrary, removeAsset, reviewBatch, reviewPublication,
  previewMigration, reviewMigrationBatch, saveGate,
} from "../../src/components/workbench/workflow/subgraph/asset-storage.ts";
import { gatePassed, runGate } from "../../src/components/workbench/workflow/subgraph/gate-run.ts";
import type { GateProgram } from "../../src/lib/workbench/workflow-regression.ts";
import type { Service } from "../../src/components/workbench/workflow/subgraph/trial.ts";
import {
  definitionOf, detach, insertAsset, latest, linkMatchingGroup, resetDefaults, root, updateReferences,
} from "../../src/components/workbench/workflow/subgraph/definition.ts";
import { diffRevisions } from "../../src/components/workbench/workflow/subgraph/revision-diff.ts";
import { checkUpgradeContract, UpgradeConflict } from "../../src/components/workbench/workflow/subgraph/upgrade-contract.ts";
import { checkMapping, initialRules, type ParameterMode } from "../../src/components/workbench/workflow/subgraph/migration-rules.ts";
import { layout } from "../../src/components/workbench/workflow/subgraph/canvas-layout.ts";
import { indexGraph, parameterValue, setParameter, validSubgraphs } from "../../src/components/workbench/workflow/subgraph/model.ts";
import { prepareGroup, saveGroup } from "../../src/components/workbench/workflow/subgraph/operations.ts";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
let failWrites = false;
beforeEach(() => {
  storage.clear();
  failWrites = false;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem(key: string, value: string) {
      if (failWrites) throw Error("quota");
      storage.set(key, value);
    },
  } } });
});
after(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

function fixture() {
  const base: Graph = JSON.parse(readFileSync(new URL(
    "../../../../sdks/rust/fixtures/load-ramp.workflow.json", import.meta.url,
  ), "utf8")).graph;
  const group = prepareGroup(base, ["narrow", "thin"], "Thin bar");
  group.parameters = [{ name: "Area", node: "narrow", path: ["rules", "0", "scale"] }];
  const graph = saveGroup(base, group);
  const { asset } = publish(readLibrary(), graph, group.id, "Thin bar");
  const pinned = linkMatchingGroup(graph, group.id, asset);
  function revise(next: Graph = setParameter(graph, group.id, "Area", 0.7)) {
    return publish(readLibrary(), next, group.id, "Thin bar", asset.id).asset;
  }
  return { graph, group, asset, pinned, revise };
}

const save = (graph: Graph, name: string) => saveStoredLocalWorkflow({
  sourceWorkflowId: graph.id, workflowName: name, graph: { ...graph, name },
})!.id;

test("a pinned numeric control keeps its unit until migration explicitly scales or replaces its value", () => {
  const { graph, group } = fixture();
  const withUnits = (unit: string, max: number) =>
    saveGroup(graph, { ...group, parameters: [{ ...group.parameters[0], numeric: { unit, min: 0, max } }] });
  const original = withUnits("×", 1);
  const { asset } = publish(readLibrary(), original, group.id, "Ratio");
  const linked = linkMatchingGroup(original, group.id, asset);
  const edited = setParameter(linked, group.id, "Area", 0.75);
  for (const kind of ["copy", "reference"] as const) {
    const added = insertAsset(graph, asset, kind);
    const field = indexGraph(added.graph).groups.get(added.id)!.parameters[0];
    assert.deepEqual(field.numeric, { unit: "×", min: 0, max: 1 });
    assert.throws(() => setParameter(added.graph, added.id, field.name, 2), /parameter/);
  }
  const newer = setParameter(withUnits("%", 100), group.id, "Area", 50);
  const next = publish(readLibrary(), newer, group.id, "Ratio", asset.id).asset;
  assert.throws(() => updateReferences(edited, next), UpgradeConflict);
  const rules = initialRules(latest(asset).graph, latest(next).graph);
  const preview = () => previewMigration(edited, next, new Map([[1, rules]]), "Units");
  assert.throws(preview, /mapType/);
  rules.parameters.set("Area", { target: "Area", mode: "scale", factor: "1000" });
  assert.throws(preview, /parameter/);
  rules.parameters.set("Area", { target: "Area", mode: "scale", factor: "100" });
  const { after: migrated } = preview();
  assert.equal(root(migrated).parameters[0].numeric?.unit, "%");
  assert.equal(parameterValue(migrated, root(migrated).parameters[0]), 75);
  assert.equal(parameterValue(edited, root(edited).parameters[0]), 0.75);
});

test("mapping retargets real incoming and outgoing edges, aliases and overrides through a nested instance", () => {
  const { graph, group, pinned, revise, asset } = fixture();
  const parent = prepareGroup(pinned, [group.id], "Parent");
  parent.inputs[0].name = "Feed";
  parent.outputs[0].name = "Output";
  parent.parameters = [{ ...group.parameters[0], name: "Ratio" }];
  const old = setParameter(saveGroup(pinned, parent), parent.id, "Ratio", 0.42);
  const original = structuredClone(old);
  const edited = structuredClone(graph);
  root(edited).inputs[0].name = "Bar";
  root(edited).outputs[0].name = "Tip";
  root(edited).parameters[0].name = "Section";
  // Definition-local IDs move even though the public endpoint contracts still match.
  edited.nodes.reverse();
  const next = revise(edited);
  const rules = initialRules(latest(asset).graph, latest(next).graph);
  const plan = new Map([[1, rules]]);
  const preview = () => previewMigration(old, next, plan, "Nested");
  assert.throws(preview, /mapPort/);
  rules.inputs.set(group.inputs[0].name, "Bar");
  rules.outputs.set(group.outputs[0].name, "Tip");
  assert.throws(preview, /mapParameter/);
  rules.parameters.set("Area", { target: "", mode: "retire" });
  assert.throws(preview, /mapParent/);
  rules.parameters.set("Area", { target: "Section", mode: "inherit" });
  const { before, after, instances } = preview();
  assert.deepEqual(old, original);
  assert.deepEqual(instances[0].values, [
    { source: "Area", target: "Section", mode: "inherit", before: 0.42, after: 0.42, override: true },
  ]);
  const nested = indexGraph(after).groups.get(group.id)!;
  const outer = indexGraph(after).groups.get(parent.id)!;
  assert.deepEqual(nested.reference?.overrides, ["Section"]);
  assert.equal(nested.reference?.revision, 2);
  assert.deepEqual(outer.inputs[0], { ...nested.inputs[0], name: "Feed" });
  assert.deepEqual(outer.outputs[0], { ...nested.outputs[0], name: "Output" });
  assert.deepEqual(outer.parameters[0], { ...nested.parameters[0], name: "Ratio" });
  assert.equal(parameterValue(after, outer.parameters[0]), 0.42);
  assert.equal(after.edges!.find((e) => e.from.node === "ramp" && e.to.node === "thin")!.to.node, nested.inputs[0].node);
  assert.equal(after.edges!.find((e) => e.to.node === "compare" && e.to.port === "left")!.from.node, nested.outputs[0].node);
  const diff = diffRevisions(before, after, true);
  const scene = layout(diff.after.graph, diff.after.index, diff.after.scope);
  assert.equal(scene.tiles.length, after.nodes.length);
  assert.equal(scene.wires.length, after.edges!.length);
  assert.ok(scene.tiles.some((item) => item.id === "start"));
  assert.ok(diff.changes.some((item) => item.kind === "wire" && item.title.includes("compare.left")));
  assert.ok(validSubgraphs(after));
});

test("port and field mappings are injective and cannot bypass type or dataset checks", () => {
  const base = latest(fixture().asset).graph;
  const next = structuredClone(base);
  const rules = initialRules(base, next);
  const check = () => checkMapping(base, next, rules);
  const input = next.nodes[0].inputs![0];
  input.dataset_value = "other";
  assert.throws(check, /mapPort/);
  delete input.dataset_value;
  input.artifact_type = "other";
  assert.throws(check, /mapPort/);
  input.artifact_type = base.nodes[0].inputs![0].artifact_type;
  root(next).inputs.push({ ...root(next).inputs[0], name: "Unbound" });
  assert.throws(check, /mapInput/);
  root(base).inputs.push({ ...root(base).inputs[0], name: "Duplicate" });
  rules.inputs.set("Duplicate", root(next).inputs[0].name);
  assert.throws(check, /mapDuplicate/);
  rules.inputs.set("Duplicate", "Unbound");
  root(base).parameters.push({ ...root(base).parameters[0], name: "Second" });
  rules.parameters.set("Second", { target: "Area", mode: "inherit" });
  assert.throws(check, /mapDuplicate/);
});

test("per-instance parameter migration distinguishes defaults, pinned values, retirement and numeric scaling", () => {
  const { graph, group, pinned, asset, revise } = fixture();
  const second = insertAsset(pinned, asset, "reference");
  const old = setParameter(second.graph, second.id, "Area", 0.25);
  const next = revise(setParameter(graph, group.id, "Area", 0.9));
  const rules = initialRules(latest(asset).graph, latest(next).graph);
  function apply(mode: ParameterMode, factor?: string) {
    rules.parameters.set("Area", { target: mode === "retire" ? "" : "Area", mode, factor });
    const { after } = previewMigration(old, next, new Map([[1, rules]]), "Two bars");
    return after.editor_subgraphs!.map((g) => [parameterValue(after, g.parameters[0]), g.reference?.overrides ?? []]);
  }
  assert.deepEqual(apply("inherit"), [[0.9, []], [0.25, ["Area"]]]);
  assert.deepEqual(apply("keep"), [[0.5, ["Area"]], [0.25, ["Area"]]]);
  assert.deepEqual(apply("scale", "2"), [[1, ["Area"]], [0.5, ["Area"]]]);
  assert.deepEqual(apply("useDefault"), [[0.9, []], [0.9, []]]);
  assert.deepEqual(apply("retire"), [[0.9, []], [0.9, []]]);
  for (const factor of ["", "0", "NaN", "0x10", "1e999", "1e-999", "5e-324"]) {
    assert.throws(() => apply("scale", factor), /mapConversion/);
  }
});

test("mixed revisions use explicit conversions and commit only the fully previewed batch", () => {
  const { graph, group, pinned, asset, revise } = fixture();
  const source = structuredClone(graph);
  source.nodes.find((n) => n.id === "narrow")!.config!.rules = [{ source: "area", scale: "0.5" }];
  const v2 = revise(source);
  const text = linkMatchingGroup(source, group.id, v2);
  const a = save(pinned, "A"), b = save(setParameter(text, group.id, "Area", "0.32"), "B");
  const c = save(setParameter(text, group.id, "Area", "0.5 mm"), "C"), d = save(graph, "Copy");
  const v3 = revise();
  const library = readLibrary(), { raw } = previewBatch(v3);
  const rules = initialRules(latest(v2).graph, latest(v3).graph);
  const plan = new Map([[1, initialRules(latest(asset).graph, latest(v3).graph)]]);
  const preview = (...ids: string[]) => reviewMigrationBatch(library, asset.id, raw, ids, plan);
  assert.throws(() => preview(a, b), /mapMissing/);
  plan.set(2, rules);
  assert.throws(() => preview(a, b), /mapType/);
  rules.parameters.set("Area", { target: "Area", mode: "convert" });
  assert.throws(() => preview(a, b, c), /mapConversion/);
  assert.throws(() => preview(a, a), /outdated/);
  assert.throws(() => preview(a, d), /outdated/);
  const { items, commit } = preview(a, b);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), raw);
  assert.deepEqual(items.map((item) => parameterValue(item.after, group.parameters[0])), [0.7, 0.32]);
  const untouched = [c, d].map(findStoredLocalWorkflow);
  rules.parameters.set("Area", { target: "Area", mode: "useDefault" });
  failWrites = true;
  assert.throws(commit, /quota/);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), raw);
  failWrites = false;
  commit();
  for (const { after } of items) assert.deepEqual(findStoredLocalWorkflow(after.id)!.graph, after);
  assert.deepEqual([c, d].map(findStoredLocalWorkflow), untouched);
  assert.throws(commit, /outdated/);
});

test("stale inventory or a new library revision blocks commit without overwriting concurrent changes", () => {
  const { pinned, asset, revise } = fixture();
  const a = save(pinned, "A");
  const v2 = revise();
  const plan = new Map([[1, initialRules(latest(asset).graph, latest(v2).graph)]]);
  const preview = () => reviewMigrationBatch(readLibrary(), asset.id, previewBatch(v2).raw, [a], plan);
  const first = preview();
  save(pinned, "Concurrent edit");
  assert.throws(first.commit, /outdated/);
  const second = preview();
  const raw = storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY);
  removeAsset(readLibrary(), asset.id);
  assert.throws(second.commit, /outdated/);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), raw);
});

test("asset gates survive publication and require a current original pair per item at the actual write boundary", async () => {
  const { pinned, asset, revise } = fixture();
  const a = save(pinned, "A"), b = save(pinned, "B");
  const program: GateProgram = {
    version: 1, cases: [{ name: "baseline", inputs: { start: { tip_force: 100 } } }],
    metrics: [{ artifact: "thin.result", path: "/tip_displacement", absolute: 0, relativePercent: 1 }],
    allowBranchChanges: [],
  };
  saveGate(readLibrary(), asset.id, program);
  const v2 = revise();
  const library = readLibrary(), { raw } = previewBatch(v2);
  assert.deepEqual(library.assets[0].gate, program);
  const plan = new Map([[1, initialRules(latest(asset).graph, latest(v2).graph)]]);
  const preview = () => reviewMigrationBatch(library, asset.id, raw, [a, b], plan);
  let live = true, drift = false;
  const jobs: string[] = [];
  const backend: Service = {
    async submitWorkflow({ workflowId }) {
      jobs.push(workflowId);
      return { job: { job_id: String(jobs.length), status: "queued", progress: 0, worker_id: null } };
    },
    async fetchJob<T>(id: string) {
      const workflow_id = jobs[Number(id) - 1];
      const tip = workflow_id === b && drift && Number(id) % 2 === 0 ? 2 : 1;
      return { job: { job_id: id, status: "completed", progress: 1, worker_id: null },
        result: { workflow_id, completed_nodes: ["thin"], skipped_nodes: ["target", "target__r2", "target__r3"],
          artifacts: { "thin.result": { tip_displacement: tip } } } as T };
    },
  };
  const execute = (p: ReturnType<typeof preview>) => runGate(backend, p.items, program, () => live, () => {});
  assert.throws(() => applyBatch(library, asset.id, raw, [a]), /gateRequired/);
  const p = preview();
  assert.throws(p.commit, /gateRequired/);
  assert.ok(await execute(p));
  assert.ok(gatePassed(p.items, program));
  assert.throws(preview().commit, /gateRequired/);
  live = false;
  assert.throws(p.commit, /gateRequired/);
  live = true;
  drift = true;
  assert.equal(await execute(p), false);
  assert.throws(p.commit, /gateRequired/);
  drift = false;
  const subset = preview();
  subset.items.pop();
  assert.ok(await execute(subset));
  assert.throws(subset.commit, /gateRequired/);
  const changed = preview();
  assert.ok(await execute(changed));
  changed.items[0].after.nodes[0].id = "changed";
  assert.throws(changed.commit, /gateRequired/);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), raw);
  const complete = preview();
  assert.ok(await execute(complete));
  complete.commit();
  for (const { after } of complete.items) assert.deepEqual(findStoredLocalWorkflow(after.id)!.graph, after);
});

test("publication preview shows named and private parameter deltas without writing the library", () => {
  const { graph, group, asset, revise } = fixture();
  const before = readLibrary();
  const edited = setParameter(graph, group.id, "Area", 0.75);
  const node = edited.nodes.find((node) => node.id === "narrow")!;
  node.config!.copy_unmapped = false;
  const proposal = reviewPublication(before, edited, group.id, asset);
  const diff = diffRevisions(proposal.before, proposal.after);
  assert.deepEqual([proposal.from, proposal.to], [1, 2]);
  assert.equal(diff.changes.length, 1);
  const [change] = diff.changes;
  assert.deepEqual([change.kind, change.status, change.before, change.after], ["node", "changed", "node0", "node0"]);
  assert.deepEqual(change.fields.find((f) => f.alias === "Area"),
    { path: "config.rules.0.scale", alias: "Area", before: 0.5, after: 0.75 });
  assert.deepEqual(change.fields.find((f) => f.path === "config.copy_unmapped"),
    { path: "config.copy_unmapped", alias: undefined, before: true, after: false });
  assert.equal(readLibrary().raw, before.raw);
  assert.deepEqual(latest(revise(edited)).graph, proposal.after);
});

test("pre-publication impact checks each pinned revision against exactly what will be published", () => {
  const { asset, pinned, graph, group, revise } = fixture();
  const overridden = setParameter(pinned, group.id, "Area", 0.42);
  const safe = save(overridden, "Keep local area");
  save(graph, "Independent");
  const renamed = structuredClone(graph);
  const port = root(renamed).outputs[0].name;
  root(renamed).outputs[0].name = "displacement";
  const v2 = revise(renamed);
  const rebind = save(linkMatchingGroup(renamed, group.id, v2), "Old port");
  const retyped = structuredClone(graph);
  retyped.nodes.find((n) => n.id === "narrow")!.config!.rules = [{ source: "area", scale: "0.5" }];
  const v3 = revise(retyped);
  const conflict = save(linkMatchingGroup(retyped, group.id, v3), "Old parameter");
  const both = structuredClone(retyped);
  root(both).outputs[0].name = "displacement";
  const v4 = revise(both);
  const mixed = save(linkMatchingGroup(both, group.id, v4), "Both");
  const original = new Map(storage);
  const proposal = reviewPublication(readLibrary(), setParameter(pinned, group.id, "Area", 0.75), group.id, v4);
  assert.deepEqual(storage, original);
  assert.deepEqual([proposal.from, proposal.to, proposal.workflows.length], [4, 5, 4]);
  const byId = (id: string) => proposal.workflows.find((w) => w.id === id)!;
  assert.deepEqual(byId(safe).instances[0].retained, ["Area"]);
  assert.deepEqual(byId(safe).instances[0].defaults, []);
  assert.equal(proposal.canvas?.compatible, true);
  assert.equal(proposal.canvas?.instances[0].from, 1);
  assert.deepEqual(byId(rebind).instances[0].issues.map((item) =>
    item.kind === "port" && [item.direction, item.reason, item.name]), [
    ["outputs", "removed", "displacement"], ["outputs", "added", port],
  ]);
  const removed = byId(rebind).instances[0].issues[0];
  assert.deepEqual(removed.kind === "port" && removed.external, ["compare.left"]);
  assert.deepEqual(byId(conflict).instances[0].issues, [
    { kind: "parameter", name: "Area", before: "string", after: "number" },
  ]);
  assert.deepEqual(byId(mixed).instances[0].issues.map((item) => item.kind), ["port", "port", "parameter"]);
  const { asset: published } = proposal.commit();
  assert.equal(published.id, asset.id);
  assert.deepEqual(latest(published).graph, proposal.after);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), original.get(WORKBENCH_LOCAL_WORKFLOWS_KEY));
  for (const item of proposal.workflows) {
    assert.equal(item.compatible, item.id === safe);
    const before = findStoredLocalWorkflow(item.id)!.graph;
    if (!item.compatible) assert.throws(() => updateReferences(before, published), /incompatible/);
    else assert.equal(parameterValue(updateReferences(before, published).graph, group.parameters[0]), 0.42);
  }
  assert.throws(() => proposal.commit(), /outdated/);
});

test("impact reports every instance and never labels a partly upgradable workflow safe", () => {
  const { pinned, asset, graph, group } = fixture();
  const a = insertAsset(pinned, asset, "reference");
  const b = insertAsset(a.graph, asset, "reference");
  const index = indexGraph(b.graph);
  index.groups.get(a.id)!.reference!.key = "no-longer-present";
  const node = index.groups.get(b.id)!.parameters[0].node;
  index.nodes.get(node)!.config!.copy_unmapped = false;
  save(b.graph, "Three references");
  const proposal = reviewPublication(readLibrary(), setParameter(graph, group.id, "Area", 0.8), group.id, asset);
  assert.equal(proposal.canvas, null);
  const [report] = proposal.workflows;
  assert.equal(report.compatible, false);
  assert.equal(report.instances.length, 3);
  assert.deepEqual(report.instances.find((ref) => ref.id === group.id)?.defaults, ["Area"]);
  assert.deepEqual(report.instances.find((ref) => ref.id === a.id)?.issues, [{ kind: "blocked", code: "missingVersion" }]);
  assert.deepEqual(report.instances.find((ref) => ref.id === b.id)?.issues, [{ kind: "blocked", code: "modified" }]);
});

test("port type and dataset changes and removed parameters are reported together", () => {
  const before = latest(fixture().asset).graph;
  const after = structuredClone(before);
  const port = after.nodes[0].inputs![0];
  port.artifact_type = "new/model";
  port.dataset_value = "new-set";
  root(after).parameters = [];
  assert.throws(() => checkUpgradeContract(before, after), (error) => {
    assert.ok(error instanceof UpgradeConflict);
    assert.deepEqual(error.issues.map((i) => i.kind === "port" ? i.reason : i.kind), ["artifact", "dataset", "parameter"]);
    return true;
  });
});

test("stale or unreadable workflow inventories cannot silently become a clean publication preview", () => {
  const { pinned, graph, group, asset } = fixture();
  const next = setParameter(graph, group.id, "Area", 0.8);
  const library = readLibrary();
  const preview = reviewPublication(library, next, group.id, asset);
  assert.deepEqual(preview.workflows, []);
  save(pinned, "Added during review");
  assert.throws(() => preview.commit(), /outdated/);
  storage.set(WORKBENCH_LOCAL_WORKFLOWS_KEY, "[{}]");
  assert.throws(() => reviewPublication(library, next, group.id, asset), /storage/);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), "[{}]");
  assert.equal(readLibrary().raw, library.raw);
});

test("batch comparison previews each effective instance, retaining overrides across skipped versions", () => {
  const { graph, group, asset, pinned, revise } = fixture();
  const extra = insertAsset(pinned, asset, "reference");
  const a = save(setParameter(extra.graph, extra.id, "Area", 0.42), "A");
  const b = save(pinned, "B");
  revise();
  const v3 = revise(setParameter(graph, group.id, "Area", 0.85));
  const { raw } = previewBatch(v3), library = readLibrary();
  const items = reviewBatch(library, asset.id, raw, [a]);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), raw);
  assert.equal(items.length, 2);
  const kept = items.find((item) => item.retained.length)!;
  const changed = items.find((item) => !item.retained.length)!;
  assert.deepEqual([kept.from, kept.to, kept.retained], [1, 3, ["Area"]]);
  assert.deepEqual(diffRevisions(kept.before, kept.after).changes, []);
  assert.equal(diffRevisions(changed.before, changed.after).changes[0].fields[0].after, 0.85);
  applyBatch(library, asset.id, raw, [a]);
  const actual = findStoredLocalWorkflow(a)!.graph;
  for (const [id, item] of [[group.id, changed], [extra.id, kept]] as const) {
    const result = definitionOf(actual, id);
    root(result).name = root(item.after).name;
    assert.deepEqual(result, item.after);
  }
  assert.throws(() => reviewBatch(library, asset.id, raw, [b]), /outdated/);
});

test("nested changes are projected onto leaf operators and reordered definition IDs are not rewires", () => {
  const { graph, group } = fixture();
  const wrapped = saveGroup(graph, prepareGroup(graph, ["narrow"], "Inner"));
  const before = definitionOf(wrapped, group.id);
  const moved = structuredClone(wrapped);
  moved.nodes.reverse();
  const after = definitionOf(moved, group.id);
  assert.deepEqual(diffRevisions(before, after).changes, []);
  const narrow = after.nodes.find((node) => node.kind === "transform")!;
  narrow.config!.copy_unmapped = false;
  const diff = diffRevisions(before, after);
  assert.equal(diff.changes.length, 1);
  assert.deepEqual([diff.changes[0].before, diff.changes[0].after], ["node0", "node1"]);
  assert.equal(diff.changes[0].fields[0].path, "config.copy_unmapped");
  assert.equal(diff.after.index.visible("node1", diff.after.scope), "node1");
  assert.equal(after.editor_subgraphs!.length, 2);
});

test("inserting a transform highlights only the new operator and the removed and added connections", () => {
  const { asset } = fixture();
  const before = latest(asset).graph;
  const after = structuredClone(before);
  const transform = structuredClone(after.nodes[0]);
  transform.id = "node2";
  after.nodes.push(transform);
  root(after).members.push(transform.id);
  const link = after.edges![0];
  after.edges!.push({ ...link, id: "edge1", from: { node: transform.id, port: "model" } });
  link.to = { node: transform.id, port: "model" };
  const diff = diffRevisions(before, after);
  assert.deepEqual(diff.changes.map((c) => [c.kind, c.status, c.before, c.after]), [
    ["node", "added", undefined, "node2"], ["wire", "removed", "edge0", undefined],
    ["wire", "added", undefined, "edge0"], ["wire", "added", undefined, "edge1"],
  ]);
  assert.equal(diff.changes[0].fields.find((f) => f.path === "config.rules.0.scale")?.after, 0.5);
  for (const side of ["before", "after"] as const) {
    const { graph, index, scope } = diff[side];
    const scene = layout(graph, index, scope);
    for (const change of diff.changes.filter((c) => c.kind === "wire" && c[side])) {
      assert.ok(scene.wires.some((wire) => wire.id === change[side]));
    }
  }
});

test("incoming priority changes are visible even with the same ports and reallocated edge IDs", () => {
  const before = latest(fixture().asset).graph;
  const [source, target] = before.nodes;
  const second = { ...source, id: "node2" };
  before.nodes.push(second);
  root(before).members.push(second.id);
  target.operator_id = "transform.first_available";
  target.kind = "transform";
  target.inputs!.push({ ...target.inputs![0], id: "fallback" });
  before.edges!.push({ ...before.edges![0], id: "edge1", from: { node: second.id, port: "model" },
    to: { node: target.id, port: "fallback" } });
  const after = structuredClone(before);
  after.edges!.reverse().forEach((edge, i) => { edge.id = "edge" + i; });
  const { changes } = diffRevisions(before, after);
  assert.deepEqual(changes.map((c) => [c.kind, c.status, c.before, c.after, c.fields[0].path,
    c.fields[0].before, c.fields[0].after]), [
    ["wire", "changed", "edge0", "edge1", "priority", 1, 2],
    ["wire", "changed", "edge1", "edge0", "priority", 2, 1],
  ]);
});

test("selective rollout updates only checked workflows; history, copies and unselected pins are stable", () => {
  const { graph, group, asset, pinned, revise } = fixture();
  const a = save(pinned, "Project A"), b = save(pinned, "Project B");
  const independent = save(insertAsset(graph, asset, "copy").graph, "Copy");
  saveStoredWorkflowDraft({ workflowId: a, workflowName: "A", graph: pinned });
  const draft = storage.get(WORKBENCH_WORKFLOW_DRAFTS_KEY);
  const originalB = findStoredLocalWorkflow(b), originalCopy = findStoredLocalWorkflow(independent);
  const v2 = revise();
  const preview = previewBatch(v2);
  assert.deepEqual(preview.rows.map((row) => row.id).sort(), [a, b].sort());
  assert.equal(findStoredLocalWorkflow(a)!.graph.editor_subgraphs![0].reference?.revision, 1);
  const catalog: string[] = [];
  const stop = subscribeLocalWorkflowChanges((items) => catalog.push(...items.map((item) => item.id)));
  applyBatch(readLibrary(), asset.id, preview.raw, [a]);
  stop();
  assert.deepEqual(catalog, [a]);
  const updated = findStoredLocalWorkflow(a)!.graph;
  assert.equal(updated.editor_subgraphs![0].reference?.revision, 2);
  assert.equal(parameterValue(updated, group.parameters[0]), 0.7);
  assert.deepEqual(updated.edges, graph.edges);
  assert.deepEqual(findStoredLocalWorkflow(b), originalB);
  assert.deepEqual(findStoredLocalWorkflow(independent), originalCopy);
  assert.equal(storage.get(WORKBENCH_WORKFLOW_DRAFTS_KEY), draft);
  assert.equal(previewBatch(v2).rows.find((row) => row.id === a)?.pending, false);
});

test("overrides survive skipped revisions and stay independent across instances", () => {
  const { pinned, graph, asset, group, revise } = fixture();
  const extra = insertAsset(pinned, asset, "reference");
  const override = setParameter(extra.graph, extra.id, "Area", 0.42);
  revise();
  const v3 = revise(setParameter(graph, group.id, "Area", 0.98));
  const { graph: result, kept } = updateReferences(override, v3);
  assert.equal(kept, 1);
  const groups = indexGraph(result).groups;
  assert.equal(parameterValue(result, groups.get(group.id)!.parameters[0]), 0.98);
  assert.equal(parameterValue(result, groups.get(extra.id)!.parameters[0]), 0.42);
  assert.equal(groups.get(extra.id)?.reference?.revision, 3);
  assert.equal(groups.get(group.id)?.reference?.revision, 3);
  assert.equal(parameterValue(override, group.parameters[0]), 0.5);
  const detached = detach(result, extra.id);
  assert.deepEqual(executionGraph(detached), executionGraph(result));
  assert.equal(previewGraph(detached, v3)?.count, 1);
});

test("a coinciding default does not erase an explicit parent override; defaults can be restored", () => {
  const { graph, group, pinned, revise } = fixture();
  const outer = prepareGroup(pinned, [group.id], "Wrapped");
  outer.parameters = [{ ...group.parameters[0], name: "Ratio" }];
  const adjusted = setParameter(saveGroup(pinned, outer), outer.id, "Ratio", 0.7);
  const matching = updateReferences(adjusted, revise()).graph;
  const v3 = revise(setParameter(graph, group.id, "Area", 0.9));
  const result = updateReferences(matching, v3);
  assert.equal(result.kept, 1);
  assert.equal(parameterValue(result.graph, outer.parameters[0]), 0.7);
  const reset = resetDefaults(result.graph, group.id, v3);
  assert.equal(parameterValue(reset, outer.parameters[0]), 0.9);
  assert.equal(indexGraph(reset).groups.get(group.id)?.reference?.overrides, undefined);
});

test("nested public paths survive compatible internal changes and outside wires preserve their order", () => {
  const { pinned, graph, group, revise } = fixture();
  const parent = prepareGroup(pinned, [group.id, "compare", "wide", "thick"], "Two branches");
  parent.parameters = [{ ...group.parameters[0], name: "Thin ratio" }];
  const outer = saveGroup(pinned, parent);
  const inner = prepareGroup(graph, ["narrow"], "Scale");
  const modified = saveGroup(setParameter(graph, group.id, "Area", 0.65), inner);
  const result = updateReferences(outer, revise(modified)).graph;
  assert.ok(validSubgraphs(result));
  assert.equal(indexGraph(result).ancestors("narrow").length, 3);
  assert.equal(parameterValue(result, parent.parameters[0]), 0.65);
  assert.deepEqual(result.edges, graph.edges);
  assert.equal(latest(readLibrary().assets[0]).graph.nodes.length, 2);
  assert.equal(latest(readLibrary().assets[0]).graph.edges?.length, 1);
});

test("changed port contracts and private edits prevent a partial rollout", () => {
  const { pinned, graph, group, revise } = fixture();
  const changed = structuredClone(pinned);
  changed.nodes.find((node) => node.id === "narrow")!.config!.copy_unmapped = false;
  const ok = save(pinned, "OK"), conflict = save(changed, "Conflict");
  const v2 = revise();
  const preview = previewBatch(v2);
  assert.equal(preview.rows.find((item) => item.id === conflict)?.error, "modified");
  assert.throws(() => applyBatch(readLibrary(), v2.id, preview.raw, [ok, conflict]), /modified/);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), preview.raw);
  const renamed = structuredClone(graph);
  root(renamed).outputs[0].name = "new_result";
  const v3 = revise(renamed);
  assert.throws(() => updateReferences(pinned, v3), /incompatible/);
  assert.equal(indexGraph(pinned).groups.get(group.id)?.reference?.revision, 1);
});

test("inserting and removing an internal transform retargets the external wire by public name", () => {
  const { graph, group, pinned, revise } = fixture();
  const expanded = structuredClone(graph);
  const transform = structuredClone(expanded.nodes.find((node) => node.id === "narrow")!);
  transform.id = "adjust";
  expanded.nodes.push(transform);
  root(expanded).members.push(transform.id);
  root(expanded).inputs[0].node = transform.id;
  const incoming = expanded.edges!.find((edge) => edge.to.node === "narrow")!;
  incoming.to.node = transform.id;
  expanded.edges!.push({ id: "extra", artifact_type: incoming.artifact_type,
    from: { node: transform.id, port: "model" }, to: { node: "narrow", port: "model" } });
  const v2 = revise(expanded);
  const changes = diffRevisions(v2.versions[0].graph, latest(v2).graph).changes;
  const inputWire = JSON.stringify(["inputs", root(expanded).inputs[0].name]);
  assert.ok(changes.some((c) => c.kind === "wire" && c.status === "removed" && c.before === inputWire));
  assert.ok(changes.some((c) => c.kind === "wire" && c.status === "added" && c.after === inputWire));
  assert.equal(changes.filter((c) => c.kind === "node" && c.status === "added").length, 1);
  const updated = updateReferences(pinned, v2).graph;
  const input = indexGraph(updated).groups.get(group.id)!.inputs[0];
  assert.notEqual(input.node, "narrow");
  assert.equal(updated.edges!.find((edge) => edge.id === incoming.id)?.to.node, input.node);
  assert.equal(updated.edges!.find((edge) => edge.to.node === "narrow")?.from.node, input.node);
  assert.equal(updated.nodes.length, graph.nodes.length + 1);
  const restored = updateReferences(updated, revise()).graph;
  assert.equal(restored.nodes.length, graph.nodes.length);
  assert.deepEqual(restored.edges, graph.edges);
  assert.equal(parameterValue(restored, group.parameters[0]), 0.7);
});

test("stale previews and quota errors never replace a saved graph", () => {
  const { pinned, revise } = fixture();
  const a = save(pinned, "A");
  const old = readLibrary();
  const v2 = revise();
  const preview = previewBatch(v2);
  assert.throws(() => applyBatch(old, v2.id, preview.raw, [a]), /outdated/);
  const current = readLibrary();
  failWrites = true;
  assert.throws(() => applyBatch(current, v2.id, preview.raw, [a]), /quota/);
  assert.equal(storage.get(WORKBENCH_LOCAL_WORKFLOWS_KEY), preview.raw);
  failWrites = false;
  save(pinned, "Another workflow");
  assert.throws(() => applyBatch(current, v2.id, preview.raw, [a]), /outdated/);
  storage.set(ASSET_LIBRARY, "broken");
  assert.throws(() => readLibrary(), /storage/);
  assert.equal(storage.get(ASSET_LIBRARY), "broken");
});

test("exported references are pinned offline and cannot silently bind to another revision", () => {
  const { pinned, group, asset } = fixture();
  const pkg = buildWorkflowPackage({ graph: pinned, workflow: {
    id: pinned.id, name: "Bars", summary: "", version: "1", graph: pinned, entry_inputs: [], output_artifacts: [],
  } });
  assert.ok(!pkg.workflow.graph.editor_subgraphs);
  removeAsset(readLibrary(), asset.id);
  const reopened = parseImportedWorkflowPayload(JSON.parse(JSON.stringify(pkg)))!.graph;
  assert.deepEqual(reopened, pinned);
  const wrong = structuredClone(asset);
  wrong.versions[0].key = "other";
  assert.throws(() => updateReferences(reopened, wrong), /missingVersion/);
  root(reopened).reference!.revision = 0;
  assert.ok(!validSubgraphs(reopened));
  assert.equal(root(pinned).id, group.id);
});
