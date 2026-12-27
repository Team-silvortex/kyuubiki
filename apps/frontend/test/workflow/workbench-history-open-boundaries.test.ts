import test from "node:test";
import assert from "node:assert/strict";
import { applyHistoryJobPayload } from "../../src/components/workbench/workbench-history-result.ts";
import { historyEffects, historyInputs, historyResult } from "../support/history-result-fixture.ts";
import { WORKBENCH_STUDY_KINDS } from "../../src/components/workbench/workbench-study-kind-controller.ts";

const job = { job_id: "history-job", status: "completed", worker_id: "test", progress: 1 } as const;

test("history routing fixtures cover every Workbench study kind", () => {
  assert.deepEqual(Object.keys(historyInputs).sort(), [...WORKBENCH_STUDY_KINDS].sort());
});

for (const kind of Object.keys(historyInputs) as Array<keyof typeof historyInputs>) {
  test(`history opens ${kind} exactly once without falling through to another study`, () => {
    const result = historyResult(kind);
    const original = structuredClone(result);
    const { effects, writes } = historyEffects();
    applyHistoryJobPayload({ job, result }, effects);
    assert.equal(writes[0][0], "commitObservation", "only a validated history can replace the active observation");
    assert.equal(writes.filter(([key]) => key === "commitObservation").length, 1);
    assert.deepEqual(writes.filter(([key]) => key === "setStudyKind").map(([, value]) => value), [kind]);
    assert.equal(writes.filter(([key]) => key === "recordHistory").length, 1);
    assert.equal(writes.filter(([key]) => key === "detachSavedModel").length, 1);
    assert.equal(writes.filter(([key]) => key === "setResult").at(-1)?.[1], result);
    assert.deepEqual(result, original, "opening history must not mutate archived input");
    if (kind !== "axial_bar_1d") {
      const models = writes.filter(([key]) => /^set.*Model$/u.test(key));
      assert.equal(models.length, 1);
      assert.deepEqual(models[0][1], result.input, "archived material values must not be replaced by the current preset");
    }
  });
}

function reject(result: any, meta: Record<string, unknown> = {}) {
  const { effects, writes } = historyEffects();
  assert.throws(() => applyHistoryJobPayload({ job: { ...job, ...meta }, result }, effects), /HISTORY_RESULT_INVALID/u);
  assert.deepEqual(writes, [], "validation must precede poll invalidation, undo and project detachment");
}

for (const kind of Object.keys(historyInputs) as Array<keyof typeof historyInputs>) {
  test(`history verifies complete ${kind} output before touching the draft`, () => {
    const result = historyResult(kind);
    const summary = kind.startsWith("heat_") ? "max_heat_flux"
      : kind.startsWith("electrostatic_") ? "max_electric_field"
        : kind === "torsion_1d" ? "max_rotation" : "max_displacement";
    reject({ ...result, [summary]: undefined });
    reject({ ...result, nodes: result.nodes.slice(1) });
    reject({ ...result, elements: result.elements.slice(1) });
    reject({ ...result, nodes: [result.nodes[1], ...result.nodes.slice(1)] });
    reject({ ...result, elements: [{ ...result.elements[0], index: -1 }, ...result.elements.slice(1)] });
    const shuffled = { ...result, nodes: [...result.nodes].reverse(), elements: [...result.elements].reverse() };
    const before = structuredClone(shuffled);
    const { effects, writes } = historyEffects();
    applyHistoryJobPayload({ job, result: shuffled }, effects);
    const restored = writes.find(([key]) => key === "setResult")![1];
    assert.deepEqual(restored, result);
    assert.equal(restored.input, result.input);
    assert.deepEqual(shuffled, before, "reordering must not mutate the stored record");
  });
}

test("history rejects inconsistent node, member and physical fields, not just an invalid input", () => {
  const result = historyResult("truss_3d");
  for (const patch of [{ id: result.nodes[1].id }, { index: 0.5 }, { z: 99 }, { uz: null }, { ux: NaN }]) {
    reject({ ...result, nodes: [{ ...result.nodes[0], ...patch }, ...result.nodes.slice(1)] });
  }
  for (const patch of [{ id: "other" }, { node_i: result.elements[0].node_j }, { node_k: 0 },
    { axial_force: Infinity }, { stress: undefined }, { strain: null }]) {
    reject({ ...result, elements: [{ ...result.elements[0], ...patch }, ...result.elements.slice(1)] });
  }
});

for (const kind of ["axial_bar_1d", "truss_2d", "truss_3d", "thermal_bar_1d", "thermal_truss_2d", "thermal_truss_3d"] as const) {
  test(`history checks ${kind} member forces and extrema even when all values are finite`, () => {
    const result = historyResult(kind);
    const badMember = (patch: object) => reject({ ...result,
      elements: [{ ...result.elements[0], ...patch }, ...result.elements.slice(1)] });
    badMember({ axial_force: result.elements[0].axial_force + 1 });
    badMember({ stress: result.elements[0].stress + 1 });
    badMember(kind.startsWith("thermal_") ? { mechanical_strain: -1e-6 } : { strain: -1e-6 });
    reject({ ...result, max_displacement: result.max_displacement + 1e-6 });
    reject({ ...result, max_stress: result.max_stress + 5 });
    if (kind.startsWith("thermal_")) reject({ ...result, max_axial_force: 1 });
    if (kind !== "axial_bar_1d") {
      result.input.elements[0].area = "0.01";
      reject(result);
    }
  });
}

test("history checks the uniform axial grid, signed reaction and tip independently of row order", () => {
  const result = historyResult("axial_bar_1d");
  reject({ ...result, reaction_force: -result.reaction_force });
  reject({ ...result, tip_displacement: -result.tip_displacement });
  reject({ ...result, nodes: result.nodes.with(1, { ...result.nodes[1], x: 3 }) });
  reject({ ...result, elements: result.elements.with(1, { ...result.elements[1], x1: 9 }) });
  reject({ ...result, input: { ...result.input, nodes: null } });
  reject({ ...result, input: { ...result.input, nodes: [] } });
});

test("history accepts compressive thermal stress from mechanical rather than total strain", () => {
  const result = historyResult("thermal_truss_3d");
  const { area, youngs_modulus } = result.input.elements[0];
  const stress = -youngs_modulus * 1e-5;
  Object.assign(result.elements[0], { mechanical_strain: -1e-5, thermal_strain: 1e-5,
    total_strain: 0, stress, axial_force: stress * area });
  result.max_stress = -stress;
  result.max_axial_force = -stress * area;
  const { effects, writes } = historyEffects();
  applyHistoryJobPayload({ job, result }, effects);
  assert.equal(writes.find(([key]) => key === "setResult")![1], result);
  result.elements[0].axial_force *= -1;
  reject(result);
});

test("history rejects a contradictory result envelope before replacing the draft", () => {
  const result = historyResult("thermal_bar_1d");
  reject(result, { status: "solving" });
  reject(result, { has_result: false });
  reject(null, { has_result: true });
  reject(false);
  reject({ ...result, input: { ...result.input, job_id: "other-job" } });
  reject({ ...result, input: { ...result.input, simulation_case_id: "other-case" } },
    { simulation_case_id: "current-case" });
  result.input.model_version_id = "other-version";
  reject(result, { model_version_id: "current-version" });
  result.input.project_id = "other-project";
  reject(result, { project_id: "current-project" });
});

test("history without a result clears the previous result without replacing the working model", () => {
  const { effects, writes } = historyEffects();
  applyHistoryJobPayload({ job: { ...job, status: "failed" } }, effects);
  assert.equal(writes[0][0], "commitObservation");
  assert.deepEqual(writes.filter(([key]) => key === "setResult"), [["setResult", null]]);
  assert.equal(writes.some(([key]) => key === "setStudyKind" || key === "detachSavedModel"), false);
});

for (const failure of ["unknown", "null-node", "null-result-node", "null-result-element", "mixed-dimension", "mixed-arity", "conflicting-physics"]) {
  test(`history rejects ${failure} before changing any workspace state`, () => {
    const result = historyResult("heat_plane_triangle_2d");
    if (failure === "unknown") delete result.input;
    if (failure === "null-node") result.input.nodes[0] = null;
    if (failure === "null-result-node") result.nodes[0] = null;
    if (failure === "null-result-element") result.elements[0] = null;
    if (failure === "mixed-dimension") result.input.nodes[0].z = 0;
    if (failure === "mixed-arity") result.input.elements[0].node_l = 3;
    if (failure === "conflicting-physics") result.input.elements[0].stiffness = 12;
    const { effects, writes } = historyEffects();
    assert.throws(() => applyHistoryJobPayload({ job, result }, effects), /HISTORY_RESULT_INVALID/u);
    assert.deepEqual(writes, []);
  });
}

test("history uses archived inline material values without adopting their old project or version", () => {
  const result = historyResult("truss_2d");
  const context = { project_id: "old-project", model_version_id: "old-version", job_id: job.job_id,
    simulation_case_id: "old-case", control_mode: "mesh", requested_agent_id: "old-agent",
    orch_id: "old-orchestra", orch_session_id: "old-session", cluster_id: "old-cluster",
    requested_capability: "old-capability", tags: ["old-tag"] };
  Object.assign(result.input, context);
  delete result.input.materials;
  result.input.elements.forEach((element: any) => { delete element.material_id; element.youngs_modulus = 123e9; });
  const original = structuredClone(result);
  const { effects, writes } = historyEffects();
  applyHistoryJobPayload({ job, result }, effects);
  const input = writes.find(([key]) => key === "setTrussModel")![1];
  for (const key of Object.keys(context)) assert.equal(key in input, false, key);
  assert.equal(input.materials, undefined);
  assert.equal(input.nodes, result.input.nodes, "do not deep-copy immutable mesh arrays");
  assert.equal(input.elements, result.input.elements);
  assert.deepEqual(result, original);
});
