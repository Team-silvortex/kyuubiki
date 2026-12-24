import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { buildStudyModelPayload } from "../../src/lib/models/modeler-export.ts";
import { resolveTruss2dJobInput } from "../../src/lib/api/fem-2d-line.ts";
import { sameTrussInput, trussInput } from "../../src/lib/models/truss-study-proof.ts";
import { SAMPLE_LIBRARY } from "../../src/lib/models/sample-library.ts";

const legacyAxialPayload = {
  name: "legacy axial bar",
  length: 1,
  area: 0.01,
  elements: 4,
  tip_force: 1000,
  material: "steel",
  youngs_modulus_gpa: 210,
};

function trussPayload(overrides: Record<string, unknown> = {}) {
  return {
    kind: "truss_2d",
    name: "imported truss",
    material: "steel",
    youngs_modulus_gpa: 210,
    nodes: [
      { id: "node-1", x: 0, y: 0, fix_x: true, fix_y: true },
      { id: "node-2", x: 1, y: 0 },
    ],
    elements: [
      {
        id: "element-1",
        node_i: 0,
        node_j: 1,
        area: 0.01,
        youngs_modulus: 210e9,
        material_id: "mat-1",
      },
    ],
    materials: [
      { id: "mat-1", name: "Steel", youngs_modulus: 210e9, poisson_ratio: 0.3 },
    ],
    ...overrides,
  };
}

test("model import rejects an explicit unknown study kind", () => {
  assert.throws(
    () => parsePlaygroundModel(JSON.stringify({ ...legacyAxialPayload, kind: "axial_bra_1d" })),
    /unsupported model kind: axial_bra_1d/,
  );
});

test("model import rejects a malformed explicit study kind", () => {
  assert.throws(
    () => parsePlaygroundModel(JSON.stringify({ ...legacyAxialPayload, kind: 42 })),
    /kind must be a non-empty string/,
  );
});

test("model import rejects a non-object document root", () => {
  assert.throws(() => parsePlaygroundModel("null"), /model payload must be an object/);
});

test("model import preserves legacy kind inference when the field is absent", () => {
  const imported = parsePlaygroundModel(JSON.stringify(legacyAxialPayload));

  assert.equal(imported.kind, "axial_bar_1d");
  assert.equal(imported.name, "legacy axial bar");
});

test("model import rejects out-of-range element node references", () => {
  const payload = trussPayload({
    elements: [
      {
        id: "element-1",
        node_i: 0,
        node_j: 2,
        area: 0.01,
        youngs_modulus: 210e9,
        material_id: "mat-1",
      },
    ],
  });

  assert.throws(() => parsePlaygroundModel(JSON.stringify(payload)), /elements\[0\]\.node_j references missing node 2/);
});

test("model import rejects duplicate entity IDs", () => {
  const nodes = [
    { id: "node-1", x: 0, y: 0, fix_x: true, fix_y: true },
    { id: "node-1", x: 1, y: 0 },
  ];

  assert.throws(() => parsePlaygroundModel(JSON.stringify(trussPayload({ nodes }))), /duplicate nodes id: node-1/);
});

test("truss reload preserves independent moduli and only binds matching legacy defaults", () => {
  const first = { ...trussPayload().elements[0], material_id: undefined };
  const second = { ...first, id: "element-2", youngs_modulus: 72.5e9 };
  for (const legacy of [false, true]) {
    const payload = trussPayload({ elements: [first, second], ...(legacy ? { materials: undefined } : {}) });
    const imported = parsePlaygroundModel(JSON.stringify(payload));
    assert.equal(imported.kind, "truss_2d");
    const { elements, materials } = imported.model;
    assert.equal(elements[0].material_id, legacy ? materials?.[0].id : undefined);
    assert.equal(elements[1].material_id, undefined);
    assert.equal(elements[1].youngs_modulus, 72.5e9);
  }
});

test("a saved Lese truss keeps its own stiffness and identity when reopened without a palette", () => {
  const input = trussInput({
    nodes: [[0, 0], [1000, 0], [500, 150]], pin: 0, roller: 1, loadNode: 2,
    bars: [[0, 1, 10], [0, 2, 10], [1, 2, 10]], modulusGPa: 69,
  }, [0, -140]);
  const payload = buildStudyModelPayload("truss_2d", {
    name: "Support", truss: input, material: "69", youngsModulusGpa: 69,
  });
  assert.equal(payload.model_schema_version, "kyuubiki.model/v1");
  assert.equal(payload.materials, undefined);
  const imported = parsePlaygroundModel(JSON.stringify(payload));
  assert.equal(imported.kind, "truss_2d");
  const { model } = imported;
  assert.deepEqual(JSON.parse(JSON.stringify(model.elements)), input.elements);
  assert.ok(sameTrussInput(model, input));
  // Changing the editor's default must not change a recovered design.
  assert.ok(model.materials?.length);
  const changed = model.materials.map(m => ({ ...m, youngs_modulus: 210e9 }));
  assert.deepEqual(resolveTruss2dJobInput({ ...model, materials: changed }), input);
});

test("model import rejects dangling material references", () => {
  const elements = [
    {
      id: "element-1",
      node_i: 0,
      node_j: 1,
      area: 0.01,
      youngs_modulus: 210e9,
      material_id: "mat-missing",
    },
  ];

  assert.throws(
    () => parsePlaygroundModel(JSON.stringify(trussPayload({ elements }))),
    /elements\[0\]\.material_id references missing material: mat-missing/,
  );
});

test("model import rejects non-finite material Poisson ratios", () => {
  const materials = [
    { id: "mat-1", name: "Steel", youngs_modulus: 210e9, poisson_ratio: "not-a-number" },
  ];

  assert.throws(
    () => parsePlaygroundModel(JSON.stringify(trussPayload({ materials }))),
    /materials\[0\]\.poisson_ratio must be a finite number between -1 and 0.5/,
  );
});

test("every visible Workbench sample has a complete import mapping", async () => {
  for (const sample of SAMPLE_LIBRARY) {
    const sampleUrl = new URL(`../../public${sample.href}`, import.meta.url);
    const imported = parsePlaygroundModel(await readFile(sampleUrl, "utf8"));
    assert.equal(imported.kind, sample.kind, sample.id);
  }
});
