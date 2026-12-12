import test from "node:test";
import assert from "node:assert/strict";

import { rangeAfterMeshEdit } from "../../src/components/workbench/model/hierarchy-selection.ts";
import type { PlaneTriangle2dJobInput, Truss2dJobInput } from "../../src/lib/api/index.ts";
import {
  addCustomMaterialToTrussModel,
  addPresetMaterialToTrussModel,
  applyMaterialToModel,
  applyMaterialToPlaneModel,
  applyMaterialToTrussModel,
  nextMaterialId,
  updateMaterialInPlaneModel,
  updateMaterialInTrussModel,
} from "../../src/lib/workbench/material-commands.ts";

function trussModel(): Truss2dJobInput {
  return {
    nodes: [],
    elements: [
      {
        id: "member-1",
        node_i: 0,
        node_j: 1,
        area: 0.01,
        youngs_modulus: 70e9,
        material_id: "mat-1",
      },
    ],
    materials: [
      { id: "mat-1", name: "Aluminum", youngs_modulus: 70e9, poisson_ratio: 0.33 },
      { id: "mat-3", name: "Steel", youngs_modulus: 210e9, poisson_ratio: 0.3 },
    ],
  };
}

function planeModel(): PlaneTriangle2dJobInput {
  return {
    nodes: [],
    elements: [
      {
        id: "panel-1",
        node_i: 0,
        node_j: 1,
        node_k: 2,
        thickness: 0.01,
        youngs_modulus: 70e9,
        poisson_ratio: 0.33,
        material_id: "mat-1",
      },
    ],
    materials: [
      { id: "mat-1", name: "Aluminum", youngs_modulus: 70e9, poisson_ratio: 0.33 },
    ],
  };
}

test("material additions allocate an unused stable ID after sparse edits", () => {
  const model = trussModel();

  assert.equal(nextMaterialId(model.materials), "mat-2");
  const withPreset = addPresetMaterialToTrussModel(model, "116");
  const withCustom = addCustomMaterialToTrussModel(withPreset);
  const ids = withCustom.materials?.map((material) => material.id) ?? [];

  assert.deepEqual(ids, ["mat-1", "mat-3", "mat-2", "mat-4"]);
  assert.equal(new Set(ids).size, ids.length);
});

test("numeric material edits stay numeric in both material and element records", () => {
  const truss = updateMaterialInTrussModel(
    trussModel(),
    "mat-1",
    "youngs_modulus",
    "116000000000",
  );
  const plane = updateMaterialInPlaneModel(planeModel(), "mat-1", "poisson_ratio", "0.29");

  assert.equal(truss.materials?.[0]?.youngs_modulus, 116e9);
  assert.equal(typeof truss.materials?.[0]?.youngs_modulus, "number");
  assert.equal(truss.elements[0]?.youngs_modulus, 116e9);
  assert.equal(plane.materials?.[0]?.poisson_ratio, 0.29);
  assert.equal(typeof plane.materials?.[0]?.poisson_ratio, "number");
  assert.equal(plane.elements[0]?.poisson_ratio, 0.29);
});

test("invalid material numbers do not poison an otherwise valid model", () => {
  const truss = trussModel();
  const plane = planeModel();

  assert.strictEqual(
    updateMaterialInTrussModel(truss, "mat-1", "youngs_modulus", Number.NaN),
    truss,
  );
  assert.strictEqual(updateMaterialInPlaneModel(plane, "mat-1", "poisson_ratio", 0.5), plane);
});

test("unknown material IDs cannot create dangling element references", () => {
  const truss = trussModel();
  const plane = planeModel();

  assert.strictEqual(applyMaterialToTrussModel(truss, "missing", "all", null), truss);
  assert.strictEqual(applyMaterialToPlaneModel(plane, "missing", "all", null), plane);
  assert.equal(truss.elements[0]?.material_id, "mat-1");
  assert.equal(plane.elements[0]?.material_id, "mat-1");
});

test("member assignment is atomic, uses model indices and keeps thermal and section data", () => {
  const base = trussModel();
  const model = {
    ...base,
    elements: [0, 1, 2, 3].map(i => ({
      ...base.elements[0], id: "bar-" + i, area: 1 + i, thermal_expansion: 1.2e-5, delta_temperature: i * 12,
    })),
  };
  const indices = new Set([3, 0, 3]);
  const next = applyMaterialToTrussModel(model, "mat-3", "selected", indices);
  assert.equal(next.nodes, model.nodes);
  assert.equal(next.materials, model.materials);
  assert.deepEqual(next.elements.map(member => member.material_id), ["mat-3", "mat-1", "mat-1", "mat-3"]);
  assert.equal(next.elements[1], model.elements[1]);
  assert.equal(next.elements[2], model.elements[2]);
  assert.deepEqual(next.elements[3], { ...model.elements[3], material_id: "mat-3", youngs_modulus: 210e9 });
  assert.equal(applyMaterialToModel(next, "mat-3", "selected", indices), next);
  for (const bad of [-1, 1.2, 4, Infinity, NaN]) {
    assert.equal(applyMaterialToModel(model, "mat-3", "selected", new Set([0, bad])), model);
  }
  assert.equal(applyMaterialToModel(model, "mat-3", "selected", null), model);
  assert.equal(applyMaterialToModel(model, "mat-3", "selected", new Set()), model);
  assert.equal(model.elements[0].material_id, "mat-1");
});

test("a plane batch transfers Poisson ratio only on the selected panels", () => {
  const model = planeModel();
  model.materials = trussModel().materials;
  model.elements = [0, 1, 2].map(i => ({ ...model.elements[0], id: "panel-" + i }));
  const next = applyMaterialToPlaneModel(model, "mat-3", "selected", new Set([2, 0]));
  assert.deepEqual(next.elements.map(e => e.poisson_ratio), [0.3, 0.33, 0.3]);
  assert.equal(next.elements[1], model.elements[1]);
  assert.equal(next.elements[2].thickness, 0.01);
  for (const bad of [{ poisson_ratio: 0.5 }, { youngs_modulus: 0 }, { youngs_modulus: NaN }]) {
    const invalid = { ...model, materials: [{ ...trussModel().materials![1], ...bad }] };
    assert.equal(applyMaterialToPlaneModel(invalid, "mat-3", "selected", new Set([1, 2])), invalid);
  }
});

test("a material edit keeps only the same member identities, never the old pending choice", () => {
  const panel = planeModel().elements[0];
  const before = {
    nodes: [0, 1, 2, 3, 4].map(i => ({ id: "n" + i, x: i })),
    elements: [{ ...panel, node_l: 3 }, { ...panel, id: "panel-2", node_l: 4 }],
  };
  const range = { kind: "member" as const, indices: [1, 0], selected: new Set([1, 0]) };
  const changed = { ...before, elements: before.elements.map(e => ({ ...e, youngs_modulus: 95e9 })) };
  const kept = rangeAfterMeshEdit(range, before, changed);
  assert.notEqual(kept, range);
  assert.equal(kept?.selected, range.selected);
  assert.deepEqual(kept?.indices, [1, 0]);
  for (const replacement of [
    { ...before, nodes: [...before.nodes] },
    { ...before, elements: [...before.elements].reverse() },
    { ...before, elements: before.elements.slice(1) },
    { ...before, elements: before.elements.map(e => ({ ...e, node_l: 3 })) },
    { ...before, elements: before.elements.map(e => ({ ...e, id: e.id + "-new" })) },
    null,
  ]) {
    assert.equal(rangeAfterMeshEdit(range, before, replacement), null);
  }
  const nodes = { ...range, kind: "node" as const };
  assert.equal(rangeAfterMeshEdit(nodes, before, changed), null);
  const moved = { ...before, nodes: before.nodes.map(n => ({ ...n, x: n.x + 1 })) };
  assert.equal(rangeAfterMeshEdit(nodes, before, moved)?.selected, nodes.selected);
  assert.equal(rangeAfterMeshEdit(nodes, before, { ...moved, nodes: [...moved.nodes].reverse() }), null);
});
