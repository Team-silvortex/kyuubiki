import assert from "node:assert/strict";
import test from "node:test";
import { generateRectangularPanelMesh, generateRectangularQuadPanelMesh } from "../../src/lib/models/modeler-generators.ts";
import { REFERENCE_PANEL, type PanelKind } from "../../src/lib/models/panel-convergence.ts";
import { createPanelEdgeBinding, savedPanelEdges, type PanelEdgeEdit, type PanelModel, type PanelSide } from "../../src/lib/models/panel-edge.ts";
import { editorPanelFamily } from "../../src/lib/models/panel-editor-refinement.ts";
import { buildStudyModelPayload } from "../../src/lib/models/modeler-export.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";

function apply(model: PanelModel, side: PanelSide, edit: PanelEdgeEdit) {
  const binding = createPanelEdgeBinding(model);
  binding.apply(side, binding.inspect(side).edgeToken, edit, next => { model = next; });
  return model;
}
const pin = { kind: "pointSupport", atM: -1, x: true, y: true } as const;
const roller = { kind: "pointSupport", atM: 2, x: false, y: true } as const;
function plate(kind: PanelKind) {
  const generate = kind === "plane_quad_2d" ? generateRectangularQuadPanelMesh : generateRectangularPanelMesh;
  const model = generate({ ...REFERENCE_PANEL, width: 4, height: 1, loadY: 0, divisionsX: 2, divisionsY: 1 });
  for (const n of model.nodes) { n.x = n.x === 2 ? -1 : n.x - 2; n.fix_x = n.fix_y = false; }
  return apply(model, "top", { kind: "totalLoad", x: 0, y: -10 });
}
for (const kind of ["plane_quad_2d", "plane_triangle_2d"] as const) {
  test(kind + ": point restraints remain at physical vertices after reopen and refinement", () => {
    const model = apply(apply(plate(kind), "bottom", pin), "bottom", roller);
    const data = buildStudyModelPayload(kind, { name: "Pin and roller", material: "70", youngsModulusGpa: 70, plane: model });
    const opened = parsePlaygroundModel(JSON.stringify(data));
    assert.ok(opened.kind === kind);
    const family = editorPanelFamily(opened.model, kind, 1024);
    for (const f of [1, 2, 4, 8]) {
      const mesh = family.mesh(f);
      assert.deepEqual(mesh.nodes.filter(n => n.fix_x || n.fix_y).map(n => [n.x,n.y,n.fix_x,n.fix_y]),
        [[-1,0,true,true], [2,0,false,true]]);
      assert.ok(Math.abs(mesh.nodes.reduce((s,n) => s + n.load_y, 0) + 10) < 1e-12);
    }
    const read = createPanelEdgeBinding(opened.model).inspect("bottom", -1);
    assert.deepEqual(read.declarations, [pin, roller]);
    assert.deepEqual(read.rangeM, [-2,2]);
    assert.equal(read.point?.fixedX, true);
    assert.equal(apply(model, "bottom", pin), model);
    const cleared = apply(model, "bottom", { ...pin, x: false, y: false });
    assert.deepEqual(createPanelEdgeBinding(cleared).inspect("bottom").declarations, [roller, { ...pin, x: false, y: false }]);
    assert.throws(() => editorPanelFamily(cleared, kind, 1024), /translate in X/);
  });
}
test("off-vertex, duplicate, contradictory and wrong-version point supports cannot be applied or imported", () => {
  const base = plate("plane_quad_2d");
  assert.equal(savedPanelEdges(base).panel_edge_conditions?.schema_version, "kyuubiki.panel-edge-conditions/v1");
  const binding = createPanelEdgeBinding(base);
  const token = binding.inspect("bottom").edgeToken;
  for (const atM of [-1.0000000000000002, 0, NaN, Infinity]) {
    assert.throws(() => binding.apply("bottom", token, { ...pin, atM }, () => assert.fail()), /no edge vertex|invalid edit/);
  }
  const model = apply(base, "bottom", pin);
  const data = buildStudyModelPayload("plane_quad_2d", { name: "Pin", material: "70", youngsModulusGpa: 70, plane: model });
  const attachment = savedPanelEdges(model).panel_edge_conditions!;
  assert.equal(attachment.schema_version, "kyuubiki.panel-edge-conditions/v2");
  for (const invalid of [
    { ...attachment, schema_version: "kyuubiki.panel-edge-conditions/v1" },
    { ...attachment, rules: [...attachment.rules, { edge: "bottom", edit: { ...pin, y: false } }] },
    { ...attachment, rules: [{ edge: "bottom", edit: { ...pin, atM: 0 } }] },
    { ...attachment, rules: [{ edge: "bottom", edit: { ...pin, y: false } }] },
  ]) assert.throws(() => parsePlaygroundModel(JSON.stringify({ ...data, panel_edge_conditions: invalid })), /panel_edge:/);
});
test("bounded declarations can be edited at capacity, without accumulating a rule per revision", () => {
  let model: PanelModel = generateRectangularQuadPanelMesh({ ...REFERENCE_PANEL, width: 32, divisionsX: 32, divisionsY: 1 });
  for (let atM = 0; atM < 32; atM++) model = apply(model, "bottom", { ...pin, atM });
  assert.throws(() => apply(model, "bottom", { ...pin, atM: 32 }), /maximum 32/);
  model = apply(model, "bottom", { ...pin, atM: 31, x: false });
  const read = createPanelEdgeBinding(model).inspect("bottom", 31);
  assert.equal(read.declarations.length, 32);
  assert.equal(read.point?.fixedX, false);
});
test("quad files accept zero and auxetic Poisson ratios but reject invalid coefficients", () => {
  const plane = plate("plane_quad_2d");
  const data = buildStudyModelPayload("plane_quad_2d", { name: "Auxetic", material: "70", youngsModulusGpa: 70, plane });
  for (const nu of [-0.22, 0, 0.49, null, false, "", -1, 0.5]) {
    const payload = { ...data, poisson_ratio: nu, elements: plane.elements.map(e => ({ ...e, poisson_ratio: nu })) };
    const open = () => parsePlaygroundModel(JSON.stringify(payload));
    if (typeof nu === "number" && nu > -1 && nu < 0.5) {
      const model = open();
      assert.ok(model.kind === "plane_quad_2d");
      assert.equal(model.model.elements[0].poisson_ratio, nu);
    } else assert.throws(open, /poisson_ratio/);
  }
});

const concentrated = { kind: "pointLoad", atM: -1, x: 3, y: -4 } as const;
for (const kind of ["plane_quad_2d", "plane_triangle_2d"] as const) {
  test(kind + ": eccentric force remains concentrated and preserves its moment after reopen", () => {
    const base = apply(apply(plate(kind), "bottom", pin), "bottom", roller);
    const mixed = apply(base, "top", concentrated);
    const payload = buildStudyModelPayload(kind, { name: "Eccentric", material: "70", youngsModulusGpa: 70, plane: mixed });
    const opened = parsePlaygroundModel(JSON.stringify(payload));
    assert.ok(opened.kind === kind);
    assert.equal(savedPanelEdges(opened.model).panel_edge_conditions?.schema_version, "kyuubiki.panel-edge-conditions/v3");
    assert.deepEqual(createPanelEdgeBinding(opened.model).inspect("top", -1).point,
      {nodeId: mixed.nodes.find(n => n.y === 1 && n.x === -1)!.id, xM: -1, yM: 1, fixedX: false, fixedY: false, loadX: 3, loadY: -9});
    for (const distributed of [-10, -2, 0]) {
      const mesh = apply(opened.model, "top", { kind: "totalLoad", x: 0, y: distributed });
      assert.equal(apply(mesh, "top", concentrated), mesh);
      const family = editorPanelFamily(mesh, kind, 1024);
      for (const factor of [1, 2, 4, 8]) {
        const fine = family.mesh(factor);
        assert.equal(fine.nodes.filter(n => n.load_x !== 0).length, 1);
        const p = fine.nodes.find(n => n.x === -1 && n.y === 1)!;
        assert.equal(p.load_x, 3);
        assert.equal(p.load_y, -4 + distributed / (factor * 2));
        assert.equal(fine.nodes.reduce((f, n) => f + n.load_y, 0), distributed - 4);
        assert.equal(fine.nodes.reduce((m, n) => m + n.x*n.load_y - n.y*n.load_x, 0), 1);
      }
    }
    const clear = apply(mixed, "top", { ...concentrated, x: 0, y: 0 });
    assert.deepEqual(clear.nodes, base.nodes);
    assert.deepEqual(savedPanelEdges(clear), savedPanelEdges(base));
    assert.equal(apply(clear, "top", { ...concentrated, x: 0, y: 0 }), clear);
  });
}

test("point loads cannot silently claim an existing force, snap coordinates or double-claim a corner", () => {
  const mesh = plate("plane_quad_2d");
  assert.throws(() => apply(mesh, "top", { ...concentrated, y: Number.MIN_VALUE }), /lost to rounding/);
  assert.throws(() => apply(mesh, "top", { ...concentrated, atM: -1.01 }), /no edge vertex/);
  const manual = structuredClone(mesh);
  assert.throws(() => apply(manual, "top", concentrated), /undeclared nodal force/);
  const corner = apply(mesh, "top", { ...concentrated, atM: -2 });
  assert.throws(() => apply(corner, "left", { ...concentrated, atM: 1 }), /one point load/);
  const payload = buildStudyModelPayload("plane_quad_2d", { name: "Corner", material: "70", youngsModulusGpa: 70, plane: corner });
  const attachment = savedPanelEdges(corner).panel_edge_conditions!;
  for (const invalid of [
    { ...attachment, schema_version: "kyuubiki.panel-edge-conditions/v2" },
    { ...attachment, rules: [...attachment.rules, { edge: "left", edit: { ...concentrated, atM: 1 } }] },
    { ...attachment, rules: [...attachment.rules, { edge: "top", edit: { ...concentrated, x: 0, y: 0 } }] },
    { ...attachment, rules: [{ edge: "top", edit: { ...concentrated, atM: -2 } }] },
  ]) assert.throws(() => parsePlaygroundModel(JSON.stringify({ ...payload, panel_edge_conditions: invalid })), /panel_edge:/);
  const virgin = structuredClone(mesh);
  for (const n of virgin.nodes) n.load_x = n.load_y = 0;
  const pure = apply(virgin, "left", { ...concentrated, atM: 1 });
  assert.deepEqual(savedPanelEdges(apply(pure, "left", { ...concentrated, atM: 1, x: 0, y: 0 })), {});
});
