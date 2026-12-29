import test from "node:test";
import assert from "node:assert/strict";

import { validateOperatorDescriptorContracts } from "../../src/components/workbench/workflow/workbench-workflow-validation-operator-descriptor.ts";
import { resolveBridgeContractForOperator } from "../../src/lib/workbench/workflow-bridge-contract.ts";

test("validateOperatorDescriptorContracts reports missing descriptor ports and mismatched datasets", () => {
  const graph = {
    nodes: [
      {
        id: "bundle",
        kind: "transform",
        operator_id: "transform.compose_diagnostics_bundle",
        inputs: [{ id: "electrostatic", artifact_type: "artifact/json", dataset_value: "wrong_value" }],
        outputs: [],
      },
    ],
  };
  const operatorDescriptors = [
    {
      id: "transform.compose_diagnostics_bundle",
      inputs: [
        { id: "electrostatic", artifact_type: "artifact/json", dataset_value: "electrostatic_diagnostics" },
        { id: "thermal", artifact_type: "artifact/json", dataset_value: "thermal_diagnostics" },
      ],
      outputs: [{ id: "result", artifact_type: "artifact/json", dataset_value: "diagnostics_bundle" }],
    },
  ];

  const issues = validateOperatorDescriptorContracts(graph as never, operatorDescriptors as never);

  assert.ok(issues.some((issue) => issue.id === "operator:dataset:bundle:inputs:electrostatic"));
  assert.ok(issues.some((issue) => issue.id === "operator:missing-port:bundle:inputs:thermal"));
  assert.ok(issues.some((issue) => issue.id === "operator:missing-port:bundle:outputs:result"));
});

test("typed catalog ports specialize generic slots only on the original wired built-in signature", () => {
  const model = { id: "model", artifact_type: "study_model/heat", dataset_value: "hot" };
  const result = { id: "result", artifact_type: "result/heat", dataset_value: "thermal_result" };
  const graph = {
    schema_version: "kyuubiki.workflow-graph/v1", id: "heat", version: "1",
    nodes: [
      { id: "a", kind: "input", outputs: [model] },
      { id: "b", kind: "solve", operator_id: "solve.heat", inputs: [model], outputs: [result] },
      { id: "c", kind: "output", inputs: [result] },
    ],
    edges: [
      { id: "ab", from: { node: "a", port: "model" }, to: { node: "b", port: "model" },
        artifact_type: model.artifact_type, dataset_value: "hot" },
      { id: "bc", from: { node: "b", port: "result" }, to: { node: "c", port: "result" },
        artifact_type: result.artifact_type, dataset_value: "thermal_result" },
    ],
    dataset_contract: { id: "d", version: "1", values: [model, result].map(port =>
      ({ id: port.dataset_value, semantic_type: port.artifact_type })) },
  };
  const solver = {
    id: "solve.heat", kind: "solver", origin: "built_in",
    inputs: [{ id: "model", artifact_type: "model/heat", dataset_value: "model" }],
    outputs: [{ id: "result", artifact_type: "result/heat", dataset_value: "result" }],
  };
  function check(draft = graph, descriptor = solver, catalog: object[] = [{ graph }]) {
    return validateOperatorDescriptorContracts(structuredClone(draft) as never, [descriptor] as never, catalog as never);
  }
  assert.deepEqual(check(), []);
  assert.ok(check(graph, solver, []).length);
  assert.ok(check(graph, solver, [{ graph, local: { storage_id: "x" } }]).length);
  assert.ok(check(graph, { ...solver, origin: "external_remote" }).length);
  assert.ok(check(graph, { ...solver, inputs: [{ ...solver.inputs[0], dataset_value: "cold" }] }).length);
  assert.ok(check({ ...graph, version: "2" }).length);
  assert.ok(check({ ...graph, edges: graph.edges.slice(1) }).length);
  const renumbered = structuredClone(graph);
  renumbered.edges[0].dataset_value = "thermal_result";
  assert.ok(check(renumbered).length);
  const retyped = structuredClone(graph);
  retyped.nodes[1].inputs![0].dataset_value = "other";
  assert.ok(check(retyped).length);
  const changed = structuredClone(graph);
  changed.dataset_contract.values[0].semantic_type = "study_model/electric";
  assert.ok(check(changed, solver, [{ graph: changed }]).length);
});

test("bridge editing preserves the nonzero temperature reference declared by the workflow", () => {
  const contract = resolveBridgeContractForOperator("bridge.temperature_field_to_thermo_quad_2d", {
    contract: { version: "kyuubiki.bridge-contract/v1", transform: { reference_temperature: 20 } },
  });
  assert.equal(contract?.transform.reference_temperature, 20);
});
