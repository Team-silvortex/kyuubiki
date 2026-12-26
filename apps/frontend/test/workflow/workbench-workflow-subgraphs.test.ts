import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { WorkflowGraphDefinition as Graph } from "../../src/lib/api/workflow-types.ts";
import { executionGraph } from "../../src/lib/workbench/workflow-executable.ts";
import { createWorkflowBackendService, type WorkbenchWorkflowBackendTransport } from "../../src/lib/workbench/workflow-backend-service-core.ts";
import { asWorkflowGraphDefinition, normalizeImportedWorkflowGraph } from "../../src/components/workbench/workflow/workbench-workflow-builder-import.ts";
import { buildWorkflowPackage, asWorkflowPackage } from "../../src/components/workbench/workflow/workbench-workflow-package.ts";
import { buildExportedWorkflowPackage, parseImportedWorkflowPayload, subgraphLibrary } from "../../src/components/workbench/workflow/workbench-workflow-package-adapter.ts";
import { boxSelection, layout, selectionRect } from "../../src/components/workbench/workflow/subgraph/canvas-layout.ts";
import { indexGraph, interfaceOptions, parameterValue, parseParameterNumber, setParameter, validSubgraphs } from "../../src/components/workbench/workflow/subgraph/model.ts";
import { connect, instantiate, prepareGroup, saveGroup, ungroup } from "../../src/components/workbench/workflow/subgraph/operations.ts";

const ramp = () => JSON.parse(readFileSync(new URL(
  "../../../../sdks/rust/fixtures/load-ramp.workflow.json", import.meta.url,
), "utf8")).graph as Graph;

function nested(graph = ramp()) {
  const child = prepareGroup(graph, ["narrow", "thin"], "Section");
  child.inputs[0].name = "Load";
  child.outputs[0].name = "Displacement";
  child.parameters = [{ name: "Scale", node: "narrow", path: ["rules", "0", "scale"] }];
  const branch = saveGroup(graph, child);
  const parent = prepareGroup(branch, [child.id, "wide", "thick", "compare"], "Two bars");
  const options = interfaceOptions(branch, indexGraph(branch), parent.members);
  parent.parameters = [{ ...options.parameters.find((field) => field.name === "Scale")!, name: "Area multiplier" }];
  return { graph: saveGroup(branch, parent), child, parent };
}

function pack(graph: Graph) {
  return JSON.parse(JSON.stringify(buildWorkflowPackage({
    workflow: { id: graph.id, graph, name: "Load ramp", summary: "Three rounds", version: "1.0.0",
      entry_inputs: [], output_artifacts: [] }, graph,
  })));
}

test("reverse box selection skips project terminals, projects nested wires and keeps both branch inputs", () => {
  const { graph, parent, child } = nested();
  const index = indexGraph(graph);
  const root = layout(graph, index);
  assert.equal(root.tiles.some((tile) => tile.id === child.id), false);
  assert.deepEqual(parent.inputs.map((item) => item.name), ["Load", "model"]);
  assert.equal(root.wires.filter((wire) => wire.b === parent.id).length, 2);
  const inside = layout(graph, index, parent.id);
  assert.equal(inside.wires.length, 6);
  assert.deepEqual(inside.tiles.find((t) => t.boundary === "inputs")?.outputs, parent.inputs);
  assert.deepEqual(inside.tiles.find((t) => t.boundary === "outputs")?.inputs, parent.outputs);
  assert.deepEqual(inside.tiles.find((tile) => tile.id === child.id)?.outputs, child.outputs);
  const deep = layout(graph, index, child.id);
  assert.equal(deep.wires.length, 3);
  assert.deepEqual(boxSelection(deep.tiles, selectionRect({ x: deep.width, y: 230 }, { x: 0, y: 0 })), ["narrow", "thin"]);
  const all = boxSelection(root.tiles, { x: 0, y: 0, width: root.width, height: root.height });
  assert.ok(all.includes(parent.id));
  for (const id of ["start", "reached", "exhausted", "narrow"]) assert.ok(!all.includes(id));
});

test("workflow package keeps nested interfaces, but the complete multi-Agent execution graph is unchanged", () => {
  const original = ramp();
  const { graph, child, parent } = nested(original);
  const payload = pack(graph);
  assert.equal(Object.hasOwn(payload.workflow.graph, "editor_subgraphs"), false);
  assert.deepEqual(payload.workflow.graph, ramp());
  const parsed = parseImportedWorkflowPayload(payload);
  assert.ok(parsed?.importedPackage);
  assert.equal(parsed.error, undefined);
  const restored = normalizeImportedWorkflowGraph(parsed.graph).graph;
  assert.deepEqual(restored, graph);
  assert.deepEqual(executionGraph(restored), ramp());
  assert.deepEqual(ungroup(ungroup(restored, child.id), parent.id), ramp());
  payload.workflow.editor_subgraphs[0].inputs = [];
  assert.equal(asWorkflowPackage(payload), null);
  assert.equal(parseImportedWorkflowPayload(payload), null);
});

test("numeric parameter controls survive aliases, workflow packages and copies without entering the solver graph", () => {
  const { graph, child, parent } = nested();
  const range = { unit: "×", min: 0.25, max: 0.85 };
  const labelled = saveGroup(graph, { ...child, parameters: [{ ...child.parameters[0], numeric: range }] });
  const payload = pack(labelled);
  assert.deepEqual(payload.workflow.graph, ramp());
  const restored = subgraphLibrary(payload)!;
  assert.deepEqual(restored, labelled);
  const alias = indexGraph(restored).groups.get(parent.id)!.parameters[0];
  assert.deepEqual(alias.numeric, range);
  const copy = instantiate(restored, restored, parent.id);
  const local = indexGraph(copy.graph).groups.get(copy.id)!.parameters[0];
  assert.deepEqual(local.numeric, range);
  const changed = setParameter(copy.graph, copy.id, alias.name, 0.85);
  assert.equal(parameterValue(changed, local), 0.85);
  assert.equal(parameterValue(changed, alias), 0.5);
  assert.throws(() => setParameter(changed, copy.id, alias.name, 0.86), /parameter/);
  assert.throws(() => setParameter(restored, child.id, "Scale", 0.249), /parameter/);
  assert.deepEqual(executionGraph(restored), ramp());
  delete payload.workflow.editor_subgraphs[1].parameters[0].numeric;
  assert.equal(asWorkflowPackage(payload), null, "an outer binding cannot strip the limits");
});

test("parameter decimals distinguish explicit zero from underflow and an unfinished field", () => {
  for (const text of ["", " ", ".", "1e-", "0x10", "Infinity", "NaN", "1e309", "-1e-999", "1e-324"]) {
    assert.ok(Number.isNaN(parseParameterNumber(text)), text);
  }
  assert.equal(parseParameterNumber(" 0.000e-999 "), 0);
  assert.equal(parseParameterNumber("5e-324"), Number.MIN_VALUE);
  assert.equal(parseParameterNumber("-.25E+2"), -25);
});

test("reject invalid declarations before showing an imported numeric control", () => {
  const { graph } = nested();
  for (const numeric of [null, [], {}, { min: "0" }, { max: Infinity }, { min: 1, max: -1 },
    { min: 0.51 }, { max: 0.49 }, { unit: " " }, { unit: "mm\nN" }, { unit: "<img>" },
    { unit: "mm", command: "submit" }]) {
    const payload = pack(graph);
    for (const group of payload.workflow.editor_subgraphs) group.parameters[0].numeric = numeric;
    assert.equal(asWorkflowPackage(payload), null, JSON.stringify(numeric));
  }
  const payload = pack(graph);
  for (const group of payload.workflow.editor_subgraphs)
    Object.assign(group.parameters[0], { path: ["copy_unmapped"], numeric: { min: 0 } });
  assert.equal(asWorkflowPackage(payload), null, "not a number");
});

test("instances preserve internal wires and Agent placement, never overwrite downstream inputs", () => {
  const base = ramp();
  base.nodes.find((node) => node.id === "thin")!.placement_tags = ["machine-a"];
  base.operator_fetch_plan = [{ node_id: "thin", operator_id: "solve.bar_1d", version: "1" }];
  const { graph, parent } = nested(base);
  const cloned = instantiate(graph, graph, parent.id);
  const copy = cloned.graph.editor_subgraphs!.find((group) => group.id === cloned.id)!;
  assert.equal(cloned.graph.nodes.length, graph.nodes.length + 5);
  assert.equal(cloned.graph.edges!.length, graph.edges!.length + 6);
  const solver = cloned.graph.operator_fetch_plan!.at(-1)!;
  assert.notEqual(solver.node_id, "thin");
  assert.deepEqual(cloned.graph.nodes.find((node) => node.id === solver.node_id)?.placement_tags, ["machine-a"]);
  const next = setParameter(cloned.graph, cloned.id, "Area multiplier", 0.75);
  assert.equal(parameterValue(next, copy.parameters[0]), 0.75);
  assert.equal(parameterValue(next, parent.parameters[0]), 0.5);
  assert.equal(parameterValue(cloned.graph, copy.parameters[0]), 0.5);
  assert.throws(() => setParameter(next, cloned.id, "Area multiplier", "0.2"), /parameter/);
  assert.throws(() => setParameter(next, cloned.id, "Area multiplier", Infinity), /parameter/);
  const target = indexGraph(next).ports("target", "inputs")[0];
  assert.equal(next.edges!.find((e) => e.to.node === "target")!.from.node, "compare");
  const patched = connect(next, copy.outputs[0], target);
  assert.equal(patched.edges!.find((e) => e.to.node === "target")!.from.node, copy.outputs[0].node);
  assert.deepEqual(patched.edges!.map((e) => e.id), cloned.graph.edges!.map((e) => e.id));
  assert.throws(() => connect(next, copy.outputs[0], parent.inputs[0]), /type/);
  assert.ok(!connect(patched, null, target).edges!.some((edge) => edge.to.node === "target"));
});

test("reusing a package inserts just the chosen tree, without its upstream input data", () => {
  const { graph, parent } = nested();
  const imported = parseImportedWorkflowPayload(pack(graph))!.graph;
  const destination = ramp();
  const copy = instantiate(destination, imported, parent.id);
  assert.equal(copy.graph.nodes.length, destination.nodes.length + 5);
  assert.equal(copy.graph.edges!.length, destination.edges!.length + 4);
  assert.deepEqual(copy.graph.entry_nodes, destination.entry_nodes);
  assert.deepEqual(copy.graph.output_nodes, destination.output_nodes);
  assert.deepEqual(executionGraph(graph), ramp());
  const model = imported.nodes.find((node) => node.id === "narrow")!.inputs![0];
  model.dataset_value = "geometry";
  assert.throws(() => instantiate(destination, imported, parent.id), /dataset/);
});

test("a foreign graph uses its own SDK terminals, and only subtree import omits project reading warnings", () => {
  const { graph } = nested();
  const exported = buildExportedWorkflowPackage({
    workflow: { id: "old-project", name: "Old project", summary: "", version: "1.0.0",
      entry_inputs: [{ node_id: "input.source", artifact_type: "study.result", description: "previous input" }],
      output_artifacts: [] },
    graph, inputArtifactTexts: { start: "" },
  });
  assert.deepEqual(exported.runtime_manifest.sample_input_node_ids, ["start"]);
  assert.deepEqual(exported.contract_manifest.output_contracts.map((item) => item.node_id), ["reached", "exhausted"]);
  assert.ok(!exported.workflow.input_artifact_contract_warnings?.["input.source"]);
  exported.workflow.input_artifact_contract_warnings = { start: ["missing input"] };
  assert.match(parseImportedWorkflowPayload(exported)!.error!, /missing input/);
  assert.deepEqual(subgraphLibrary(exported), graph);
  exported.runtime_manifest.required_operator_ids = [];
  assert.equal(subgraphLibrary(exported), null);
});

test("boundary validation rejects private exports, invalid names, alias bypass and hidden cycles", () => {
  const { graph, child, parent } = nested();
  assert.throws(() => saveGroup(graph, { ...child, parameters: [] }), /private/);
  assert.throws(() => saveGroup(graph, { ...parent, inputs: [] }), /boundary/);
  assert.throws(() => saveGroup(graph, { ...parent, inputs: parent.inputs.map((port) => ({ ...port, name: "x" })) }), /name/);
  assert.throws(() => saveGroup(graph, { ...parent, parameters: [{ name: "Private", node: "narrow", path: ["copy_unmapped"] }] }), /private/);
  const flat = ramp();
  assert.throws(() => saveGroup(flat, prepareGroup(flat, ["thin", "ramp"], "bad")), /cycle/);
  assert.throws(() => saveGroup(flat, prepareGroup(flat, ["start"], "bad")), /members/);
  assert.throws(() => saveGroup(graph, prepareGroup(graph, [child.id, "ramp"], "bad")), /members/);
  assert.equal(asWorkflowGraphDefinition({ ...graph, editor_subgraphs: [child, child] }), null);
  assert.equal(validSubgraphs({ ...graph, editor_subgraphs: [{ ...parent, members: [parent.id] }] }), false);
  assert.equal(validSubgraphs({ ...graph, nodes: graph.nodes.filter((node) => node.id !== "thin") }), false);
});

test("grouping from inside an existing group forwards the parent's public parameters", () => {
  const { graph, child, parent } = nested();
  const inner = prepareGroup(graph, ["narrow"], "Area adjustment");
  const result = saveGroup(graph, inner);
  assert.equal(inner.parameters.length, 1);
  assert.deepEqual(indexGraph(result).ancestors("narrow"), [inner.id, child.id, parent.id]);
  assert.deepEqual(executionGraph(result), ramp());
  assert.equal(parameterValue(setParameter(result, parent.id, "Area multiplier", 1.1), inner.parameters[0]), 1.1);
});

test("a detached operator cannot bypass the depth limit and missing internal sockets block import", () => {
  let graph: Graph = { ...ramp(), nodes: [ramp().nodes.find((node) => node.id === "thin")!], edges: [] };
  let member = "thin";
  for (let i = 0; i < 16; i++) {
    const wrapper = prepareGroup(graph, [member], "level-" + i);
    graph = saveGroup(graph, wrapper);
    member = wrapper.id;
  }
  assert.throws(() => saveGroup(graph, prepareGroup(graph, [member], "too deep")), /depth/);
  const invalid = nested().graph;
  invalid.nodes.find((node) => node.id === "narrow")!.outputs = [];
  assert.equal(asWorkflowGraphDefinition(invalid), null);
});

test("preflight and submit see the same flattened graph, while the editable graph keeps its groups", async () => {
  const { graph, parent } = nested();
  const draft = setParameter(graph, parent.id, "Area multiplier", 0.6);
  const seen: Graph[] = [];
  const transport: Partial<WorkbenchWorkflowBackendTransport> = {
    async preflightWorkflow({ workflow }) {
      seen.push(workflow.graph!);
      return { schema_version: "v1", workflow_id: workflow.id, ok: true, status: "ready", issues: [] };
    },
    async submitGraphJob(request) {
      seen.push(request);
      throw new Error("recorded");
    },
  };
  const service = createWorkflowBackendService(transport as WorkbenchWorkflowBackendTransport);
  await service.preflightWorkflow({ workflow: { id: draft.id, graph: draft, name: "Bars", summary: "",
    version: "1", entry_inputs: [], output_artifacts: [] } });
  await assert.rejects(service.submitWorkflow({ workflowId: draft.id, graph: draft, inputArtifacts: {} }), /recorded/);
  const expected = executionGraph(draft);
  assert.deepEqual(seen, [expected, expected]);
  assert.equal(parameterValue(seen[1], parent.parameters[0]), 0.6);
  assert.equal(draft.editor_subgraphs?.length, 2);
});
