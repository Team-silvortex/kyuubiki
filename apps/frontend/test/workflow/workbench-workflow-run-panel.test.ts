import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { WorkflowGraphDefinition as Graph, WorkflowOperatorDescriptor as Descriptor } from "../../src/lib/api/workflow-types.ts";
import type { WorkflowRunRecord } from "../../src/components/workbench/workflow/workbench-workflow-types.ts";
import { indexGraph, interfaceOptions, setParameter } from "../../src/components/workbench/workflow/subgraph/model.ts";
import { prepareGroup, saveGroup } from "../../src/components/workbench/workflow/subgraph/operations.ts";
import { canPresent, panelOutcome, publicGroups, replacementInputs, runInputs, summarizeFields } from "../../src/components/workbench/workflow/run-panel/model.ts";
import { validateOperatorDescriptorContracts as validate } from "../../src/components/workbench/workflow/workbench-workflow-validation-operator-descriptor.ts";
import { buildWorkflowPackage } from "../../src/components/workbench/workflow/workbench-workflow-package.ts";
import { parseImportedWorkflowPayload } from "../../src/components/workbench/workflow/workbench-workflow-package-adapter.ts";
import { boundaryArtifacts } from "../../src/components/workbench/workflow/workbench-workflow-boundary.ts";
import { validateWorkflowGraphDefinition } from "../../src/components/workbench/workflow/workbench-workflow-builder-validation.ts";

const ramp = () => JSON.parse(readFileSync(new URL(
  "../../../../sdks/rust/fixtures/load-ramp.workflow.json", import.meta.url,
), "utf8")).graph as Graph;

for (const [name, inputs, parameters] of [
  ["bar-load-ramp", ["start"], 1],
  ["solid-adjacent-faces", ["seed"], 6],
] as const) {
  test("tutorial package is ready to run: " + name, () => {
    const raw = JSON.parse(readFileSync(new URL(
      "../../../../docs/assets/workflows/" + name + ".workflow-package.json", import.meta.url,
    ), "utf8"));
    const parsed = parseImportedWorkflowPayload(raw);
    assert.ok(parsed?.importedPackage && parsed.inputArtifactTexts);
    assert.deepEqual(parsed.diagnostics, []);
    const { graph } = parsed;
    assert.ok(canPresent(graph));
    assert.equal(publicGroups(graph).flatMap(group => group.parameters).length, parameters);
    assert.deepEqual(validateWorkflowGraphDefinition(graph, boundaryArtifacts(graph, "input"), boundaryArtifacts(graph, "output")), []);
    const initial = runInputs(graph, parsed.inputArtifactTexts);
    assert.equal(initial.missing, undefined);
    assert.deepEqual(Object.keys(initial.inputArtifacts), inputs);
    assert.equal(raw.workflow.graph.editor_subgraphs, undefined);
  });
}

test("a parent owns the public run surface, including a renamed nested parameter", () => {
  const graph = ramp();
  assert.equal(canPresent(graph), false);
  const child = prepareGroup(graph, ["narrow", "thin"], "Thin bar");
  child.parameters = [{ name: "Scale", node: "narrow", path: ["rules", "0", "scale"],
    numeric: { unit: "×", min: 0.25, max: 0.85 } }];
  const inner = saveGroup(graph, child);
  assert.ok(canPresent(inner));
  const parent = prepareGroup(inner, [child.id, "wide", "thick", "compare"], "Bars");
  const hidden = saveGroup(inner, parent);
  assert.equal(canPresent(hidden), false);
  assert.deepEqual(publicGroups(hidden), []);
  const fields = interfaceOptions(inner, indexGraph(inner), parent.members).parameters;
  parent.parameters = [{ ...fields.find(item => item.name === "Scale")!, name: "Round 1 area" }];
  const shown = saveGroup(inner, parent);
  assert.ok(canPresent(shown));
  assert.deepEqual(publicGroups(shown).map(group => group.parameters.map(field => field.name)), [["Round 1 area"]]);
  assert.throws(() => setParameter(shown, parent.id, "Round 1 area", 0.9));
  const broken = structuredClone(shown);
  broken.editor_subgraphs![0].members.push("absent");
  assert.equal(canPresent(broken), false);
});

test("file replacement supplies every input exactly once; stale editor keys never reach the job", () => {
  const graph = ramp();
  const value = { start: { force: 160, extra: null } };
  const texts = replacementInputs(graph, value)!;
  assert.deepEqual(runInputs(graph, { ...texts, stale: "old" }), { inputArtifacts: value, missing: undefined });
  for (const file of [[], {}, { start: null }, { ...value, old: 3 }, { start: [Infinity] }, Object.create(value)]) {
    assert.equal(replacementInputs(graph, file), null);
  }
  for (const text of ["", "null", "1e999", "???", '{"nested":1e999}']) {
    assert.equal(runInputs(graph, { start: text }).missing, "start");
  }
  graph.nodes.push({ id: "second", kind: "input" });
  assert.equal(replacementInputs(graph, value), null);
  assert.equal(runInputs(graph, texts).missing, "second");
  assert.ok(replacementInputs(graph, { ...value, second: 0 }));
});

test("a face-load bridge needs its operator but does not ship a second mesh", () => {
  const graph = JSON.parse(readFileSync(new URL(
    "../../../../sdks/rust/fixtures/solid-tetra-adjacent-faces.workflow.json", import.meta.url,
  ), "utf8")) as Graph;
  assert.ok(graph.name && graph.version);
  const workflow = { id: graph.id, name: graph.name, version: graph.version, graph,
    summary: "", entry_inputs: [], output_artifacts: [] };
  const pack = buildWorkflowPackage({ workflow, graph });
  const manifest = pack.runtime_manifest;
  const bridge = "bridge.solid_tetra_face_loads";
  assert.deepEqual(manifest.required_operator_ids, [bridge, "solve.solid_tetra_3d"]);
  assert.ok(manifest.operator_fetch_plan?.some(item => item.operator_id === bridge));
  assert.equal(manifest.bridge_seed_summaries.length, 0);
  assert.deepEqual(parseImportedWorkflowPayload(pack)?.diagnostics, []);
  manifest.bridge_seed_summaries.push({ operator_id: bridge, node_count: 0, element_count: 0 });
  assert.ok(parseImportedWorkflowPayload(pack)?.diagnostics?.some(issue =>
    issue.message === "Invalid bridge seed summary for " + bridge));

  const faces = graph.nodes.find(node => node.id === "faces")!;
  faces.operator_id = "bridge.electrostatic_field_to_heat_quad_2d";
  faces.config = { seed_model: { nodes: [{}, {}], elements: [{}] } };
  const embedded = buildWorkflowPackage({ workflow, graph }).runtime_manifest.bridge_seed_summaries;
  assert.deepEqual(embedded.map(row => [row.operator_id, row.node_count, row.element_count]), [[faces.operator_id, 2, 1]]);
});

const templates = () => [
  ...["normalize_summary_fields", "pass_when", "merge_summary_pair", "first_available"].map(name => ({
    id: "transform." + name, origin: "built_in", kind: "transform",
    inputs: [{ id: "value", artifact_type: "artifact/json", dataset_value: "value" }],
    outputs: [{ id: "result", artifact_type: "artifact/json", dataset_value: "result" }],
  })),
  { id: "solve.bar_1d", kind: "solver", origin: "built_in",
    inputs: [{ id: "model", artifact_type: "model/bar_1d", dataset_value: "model" }],
    outputs: [{ id: "result", artifact_type: "result/bar_1d", dataset_value: "result" }] },
] as Descriptor[];

test("SDK operator bindings specialize only built-in generic ports with complete compatible wires", () => {
  assert.deepEqual(validate(ramp(), templates()), []);
  const external = templates();
  external[0].origin = "external_local";
  assert.ok(validate(ramp(), external).some(issue => issue.id.startsWith("operator:missing-port:ramp:")));
  const wired = ramp();
  wired.edges = wired.edges!.filter(e => e.to.node !== "target__carry2" || e.to.port !== "gate");
  assert.ok(validate(wired, templates()).some(issue => issue.id.includes(":target__carry2:")));
  const wrong = ramp();
  const from = wrong.nodes.find(n => n.id === "narrow")!.outputs![0];
  const to = wrong.nodes.find(n => n.id === "thin")!.inputs![0];
  const edge = wrong.edges!.find(e => e.to.node === "thin")!;
  from.artifact_type = to.artifact_type = edge.artifact_type = "study_model/heat_bar_1d";
  assert.ok(validate(wrong, templates()).some(issue => issue.id === "operator:artifact:thin:inputs:model"));
  const dataset = ramp();
  dataset.nodes.find(n => n.id === "thin")!.inputs![0].dataset_value = "not-model";
  assert.ok(validate(dataset, templates()).some(issue => issue.id === "operator:dataset:thin:inputs:model"));
});

const receipt = (): WorkflowRunRecord => ({
  jobId: "job-b", workflowId: "load-ramp", status: "completed", progress: 1,
  result: { workflow_id: "load-ramp", completed_nodes: ["compare", "target", "reached"],
    skipped_nodes: ["target__r2", "target__r3", "exhausted"],
    branch_decisions: [{ node_id: "target", predicate_result: true, chosen_output: "if_true" }],
    artifacts: { "reached.pair": { thin_tip_displacement: 8e-8, thick_tip_displacement: 4e-8, count: 2 } } },
});

test("the panel only shows this submission's confirmed, non-conflicting outputs", () => {
  const attempt = { id: "job-b", settled: true, graph: ramp() };
  const old = { ...receipt(), jobId: "job-a" };
  assert.equal(panelOutcome({ ...attempt, settled: false }, [old]).phase, "pending");
  assert.equal(panelOutcome(attempt, [old]).phase, "unconfirmed");
  const expected = panelOutcome(attempt, [old, receipt()]);
  assert.equal(expected.phase, "completed");
  assert.equal(expected.sections?.[0].name, "reached.pair");
  assert.equal(expected.sections?.[0].pair?.rows[0].left.number, 8e-8);
  assert.equal(expected.sections?.[0].pair?.rows[0].right.number, 4e-8);
  assert.deepEqual(expected.sections?.[0].fields.map(row => row.key), ["count"]);
  const result = receipt().result!;
  for (const patch of [
    { workflowId: "older" }, { pollingState: "detached" as const }, { progress: NaN }, { result: undefined },
    { result: { ...result, workflow_id: "different" } },
    { result: { ...result, branch_decisions: [] } },
    { result: { ...result, branch_decisions: [{ node_id: "target", predicate_result: true, chosen_output: "if_false" }] } },
    { result: { ...result, artifacts: {} } },
    { result: { ...result, skipped_nodes: ["reached", "exhausted"] } },
    { result: { ...result, skipped_nodes: [] } },
    { result: { ...result, artifacts: { ...result.artifacts, "exhausted.pair": { surprise: 42 } } } },
    { result: { ...result, artifacts: { "reached.pair": { payload: { a: 2 }, port_id: "wrong" } } } },
  ]) assert.deepEqual(panelOutcome(attempt, [{ ...receipt(), ...patch }]), { phase: "unconfirmed" });
  assert.equal(panelOutcome(attempt, [{ ...receipt(), status: "failed", result: undefined }]).phase, "failed");
});

test("the run preview bounds field and mesh work and avoids guessing a comparison", () => {
  const mesh = new Array(1_000_000);
  Object.defineProperty(mesh, 0, { get() { throw Error("cannot read mesh"); } });
  const summary = summarizeFields("mesh", { mesh, ...Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i + "k", i])) });
  assert.equal(summary.fields[0].value, "[1000000]");
  assert.equal(summary.fields.length, 64);
  assert.ok(summary.more);
  const noise = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [i, null]));
  Object.defineProperty(noise, "beyond", { enumerable: true, get() { throw Error("over budget"); } });
  const preview = summarizeFields("output", { noise, force: [16, -6, 2], energy: 1e-9 });
  assert.deepEqual(preview.fields[0].vector, [16, -6, 2]);
  assert.equal(preview.fields[1].number, 1e-9);
  assert.ok(preview.more);
  const attempt = { id: "job-b", settled: true, graph: ramp() };
  const run = receipt();
  run.result!.completed_nodes = ["target", "reached"];
  const section = panelOutcome(attempt, [run]).sections![0];
  assert.equal(section.pair, undefined);
  assert.equal(section.fields.length, 3);
});
