import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { WorkflowCatalogEntry, WorkflowGraphDefinition, WorkflowOperatorDescriptor, WorkflowPhysicalResource } from "../../src/lib/api/workflow-types.ts";
import { asWorkflowGraphDefinition, normalizeImportedWorkflowGraph } from "../../src/components/workbench/workflow/workbench-workflow-builder-import.ts";
import { applyAllWorkflowValidationFixes, validateWorkflowGraphDefinition } from "../../src/components/workbench/workflow/workbench-workflow-builder-validation.ts";
import {
  asWorkflowPackage,
  buildWorkflowPackage,
  buildWorkflowPackageContractManifest,
} from "../../src/components/workbench/workflow/workbench-workflow-package.ts";

function buildPackageFixture(resources?: WorkflowPhysicalResource[]) {
  const graph: WorkflowGraphDefinition = {
    schema_version: "kyuubiki.workflow-graph/v1",
    id: "workflow.package-boundary",
    nodes: [
      {
        id: "solve",
        kind: "solve",
        operator_id: "solve.heat_plane_quad_2d",
        ...(resources && { physical_resources: resources }),
        outputs: [{ id: "result", artifact_type: "artifact/result", dataset_value: "result" }],
      },
    ],
    edges: [],
    output_artifacts: [{ node_id: "solve", artifact_type: "artifact/result", description: "result" }],
    dataset_contract: {
      schema_version: "kyuubiki.workflow-dataset/v1",
      id: "package-boundary.dataset",
      version: "1.0.0",
      values: [{ id: "result", data_class: "result", element_type: "json_object", shape: {} }],
    },
  };
  const workflow: WorkflowCatalogEntry = {
    id: graph.id,
    name: "Package boundary",
    version: "1.0.0",
    summary: "Package parser fixture",
    graph,
    entry_inputs: [],
    output_artifacts: graph.output_artifacts ?? [],
  };
  return buildWorkflowPackage({
    workflow,
    graph,
    inputArtifactTexts: { model: "{}" },
    templateChainPreferences: {
      favoriteChainIds: ["chain.a"],
      favoriteChainAliases: { "chain.a": "Primary" },
    },
  });
}

test("workflow packages preserve bounded Orchestra parallelism and reject invalid limits", () => {
  for (const limit of [1, 2, 8, 0, 9, null, 1.5, "2", true]) {
    const value = JSON.parse(JSON.stringify(buildPackageFixture()));
    value.workflow.graph.defaults = { max_parallel_solves: limit };
    const parsed = asWorkflowPackage(value);
    if (limit === 1 || limit === 2 || limit === 8) {
      assert.equal(parsed?.workflow.graph.defaults?.max_parallel_solves, limit);
    } else {
      assert.equal(parsed, null);
    }
  }
});

function adaptiveBars() {
  const url = new URL("../../../../sdks/rust/fixtures/adaptive-bars.workflow.json", import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

test("a compiled feedback pipeline keeps its model gates, three-way merge and separate exits", () => {
  const url = new URL("../../../../sdks/rust/fixtures/load-ramp.workflow.json", import.meta.url);
  const fixture = JSON.parse(readFileSync(url, "utf8"));
  const graph = asWorkflowGraphDefinition(fixture.graph);
  assert.ok(graph);
  const merge = {
    id: "transform.first_available",
    inputs: ["left", "right"].map((id) => ({ id, artifact_type: "artifact/json" })),
    outputs: [{ id: "merged", artifact_type: "artifact/json" }],
  } as WorkflowOperatorDescriptor;
  const imported = normalizeImportedWorkflowGraph(graph, [merge]);
  assert.deepEqual(imported.graph, fixture.graph);
  assert.deepEqual(validateWorkflowGraphDefinition(graph, [], []), []);
  assert.equal(applyAllWorkflowValidationFixes(imported.graph, [], [], [merge]).appliedCount, 0);
  graph.edges = graph.edges?.filter((edge) => edge.to.port !== "gate");
  assert.equal(asWorkflowGraphDefinition(graph), null);
});

test("adaptive SDK graph keeps branch ports and inputs through import, repair and package reopen", () => {
  const fixture = adaptiveBars();
  const graph = asWorkflowGraphDefinition(fixture.graph);
  assert.ok(graph);
  const solver = {
    id: "solve.bar_1d",
    inputs: [{ id: "model", artifact_type: "artifact/model" }],
    outputs: [{ id: "result", artifact_type: "artifact/result" }],
  } as WorkflowOperatorDescriptor;
  const imported = normalizeImportedWorkflowGraph(graph, [solver]);
  assert.deepEqual(imported.graph, fixture.graph);
  assert.deepEqual(imported.autoReconnectEdgeIds, []);
  assert.deepEqual(validateWorkflowGraphDefinition(graph, [], []), []);
  const fixed = applyAllWorkflowValidationFixes(imported.graph, [], [], [solver]);
  assert.equal(fixed.appliedCount, 0);
  assert.ok(fixed.graph);
  const inputs = Object.fromEntries(Object.entries(fixture.input_artifacts).map(([key, value]) => [key, JSON.stringify(value)]));
  const packed = buildWorkflowPackage({
    workflow: {
      id: graph.id, name: "Adaptive bars", version: "1.0.0", summary: "Two rounds",
      graph: fixed.graph, entry_inputs: [], output_artifacts: [],
    },
    graph: fixed.graph,
    inputArtifactTexts: inputs,
  });
  const reopened = asWorkflowPackage(JSON.parse(JSON.stringify(packed)));
  assert.ok(reopened);
  assert.deepEqual(reopened.workflow.input_artifact_texts, inputs);
  assert.deepEqual(normalizeImportedWorkflowGraph(reopened.workflow.graph).graph, fixture.graph);
});

test("mapped solves reject malformed limits, metric names and incomplete gate wiring", () => {
  for (const bad of [
    null, { max_cases: 0 }, { max_cases: 33 }, { max_cases: 2.5 }, { extra: true },
    { fields: [] }, { fields: ["id"] }, { fields: ["a", "a"] }, { fields: ["x".repeat(129)] },
  ]) {
    const { graph } = adaptiveBars();
    const solve = graph.nodes.find((node: { id: string }) => node.id === "solve_first");
    solve.config.map_cases = bad && { ...solve.config.map_cases, ...bad };
    assert.equal(asWorkflowGraphDefinition(graph), null);
  }
  for (const drop of ["e1", "e5", "e6"]) {
    const { graph } = adaptiveBars();
    graph.edges = graph.edges.filter((edge: { id: string }) => edge.id !== drop);
    assert.equal(asWorkflowGraphDefinition(graph), null);
  }
});

test("workflow packages round-trip physical usage without local prices or solver config", () => {
  const item = { resource_id: "lab.read", unit: "reading", quantity: 2, basis: "per_use" } as const;
  for (const resources of [undefined, [], [item]]) {
    const value = JSON.parse(JSON.stringify(buildPackageFixture(resources)));
    const parsed = asWorkflowPackage(value);
    assert.ok(parsed);
    assert.deepEqual(parsed.workflow.graph.nodes[0].physical_resources, resources);
    assert.equal(parsed.workflow.graph.nodes[0].config, undefined);
  }
  for (const invalid of [null, [item, { ...item, quantity: 3 }], [{ ...item, quantity: 0 }],
    [{ ...item, basis: "once" }], [{ ...item, unit_price_minor: 5 }], [{ ...item, unit: " " }]]) {
    const value = JSON.parse(JSON.stringify(buildPackageFixture()));
    value.workflow.graph.nodes[0].physical_resources = invalid;
    assert.equal(asWorkflowPackage(value), null);
  }
});

test("package contracts bind entry and output artifacts to ports in the correct direction", () => {
  const graph: WorkflowGraphDefinition = {
    schema_version: "kyuubiki.workflow/v1",
    id: "workflow.directional-contract",
    nodes: [
      {
        id: "transform",
        kind: "transform",
        inputs: [{ id: "in", artifact_type: "artifact/json", dataset_value: "input_value" }],
        outputs: [{ id: "out", artifact_type: "artifact/json", dataset_value: "output_value" }],
      },
    ],
    edges: [],
    entry_inputs: [{ node_id: "transform", artifact_type: "artifact/json", description: "input" }],
    output_artifacts: [{ node_id: "transform", artifact_type: "artifact/json", description: "output" }],
    dataset_contract: {
      schema_version: "kyuubiki.workflow-dataset/v1",
      id: "directional.dataset",
      version: "1",
      values: [
        { id: "input_value", data_class: "field", element_type: "scalar", shape: {} },
        { id: "output_value", data_class: "field", element_type: "scalar", shape: {} },
      ],
    },
  };

  const manifest = buildWorkflowPackageContractManifest(graph);

  assert.equal(manifest.entry_contracts[0]?.dataset_value, "input_value");
  assert.equal(manifest.output_contracts[0]?.dataset_value, "output_value");
});

test("workflow package parser rejects missing or fabricated required manifests", () => {
  const packageValue = buildPackageFixture();
  assert.ok(asWorkflowPackage(packageValue));

  assert.equal(asWorkflowPackage({ ...packageValue, exported_at: "not-a-date" }), null);
  assert.equal(asWorkflowPackage({ ...packageValue, search_index: undefined }), null);
  assert.equal(asWorkflowPackage({ ...packageValue, contract_manifest: undefined }), null);
  assert.equal(asWorkflowPackage({ ...packageValue, runtime_manifest: undefined }), null);
  assert.equal(
    asWorkflowPackage({
      ...packageValue,
      runtime_manifest: {
        ...packageValue.runtime_manifest,
        dispatch_policy: {
          ...packageValue.runtime_manifest.dispatch_policy,
          agent_library_replication: "allowed",
        },
      },
    }),
    null,
  );
});

test("workflow package parser rejects malformed required entries instead of dropping them", () => {
  const packageValue = buildPackageFixture();

  assert.equal(
    asWorkflowPackage({ ...packageValue, tags: ["thermal", 4] }),
    null,
  );
  assert.equal(
    asWorkflowPackage({
      ...packageValue,
      runtime_manifest: {
        ...packageValue.runtime_manifest,
        operator_fetch_plan: [...packageValue.runtime_manifest.operator_fetch_plan, { operator_id: "broken" }],
      },
    }),
    null,
  );
  assert.equal(
    asWorkflowPackage({
      ...packageValue,
      workflow: { ...packageValue.workflow, input_artifact_texts: { model: { invalid: true } } },
    }),
    null,
  );
});

test("workflow package build and parse results own their nested state", () => {
  const packageValue = buildPackageFixture();
  const parsed = asWorkflowPackage(packageValue);
  assert.ok(parsed);

  packageValue.workflow.graph.nodes[0]!.config = { mutated: true };
  packageValue.workflow.input_artifact_texts!.model = "mutated";

  assert.equal(parsed.workflow.graph.nodes[0]?.config, undefined);
  assert.equal(parsed.workflow.input_artifact_texts?.model, "{}");
});
