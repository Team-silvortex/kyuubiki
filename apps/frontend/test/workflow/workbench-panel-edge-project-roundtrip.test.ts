import assert from "node:assert/strict";
import test from "node:test";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { buildStudyModelPayload } from "../../src/lib/models/modeler-export.ts";
import { editorPanelFamily } from "../../src/lib/models/panel-editor-refinement.ts";
import { createPanelEdgeBinding, panelRules, type PanelModel, type PanelRule } from "../../src/lib/models/panel-edge.ts";
import { generateRectangularPanelMesh, generateRectangularQuadPanelMesh } from "../../src/lib/models/modeler-generators.ts";
import { REFERENCE_PANEL } from "../../src/lib/models/panel-convergence.ts";
import { resolvePlaneTriangle2dJobInput } from "../../src/lib/api/fem-2d-surface.ts";

const fixed: PanelRule = { edge: "left", edit: { kind: "supports", x: true, y: true } };
const load: PanelRule = { edge: "right", edit: { kind: "totalLoad", x: 0, y: -1 } };
type Kind = "plane_triangle_2d" | "plane_quad_2d";
function make(kind: Kind, rules = [fixed, load]) {
  const gen = kind === "plane_quad_2d" ? generateRectangularQuadPanelMesh : generateRectangularPanelMesh;
  let model: PanelModel = gen({ ...REFERENCE_PANEL, divisionsX: 2, divisionsY: 2, loadY: 0 });
  model.materials = [{ id: "m", name: "M", youngs_modulus: 22e9, poisson_ratio: null }];
  model.elements.forEach((e, i) => {
    e.material_id = i % 2 ? undefined : "m"; e.poisson_ratio = 0.21 + i / 100;
  });
  for (const {edge, edit} of rules) {
    const bind = createPanelEdgeBinding(model);
    bind.apply(edge, bind.inspect(edge).edgeToken, edit, next => { model = next; });
  }
  return { model, data: buildStudyModelPayload(kind, { name: "Plate", material: "70", youngsModulusGpa: 70, plane: model }) };
}
function reopen(data: unknown) {
  const opened = parsePlaygroundModel(JSON.stringify(data));
  if (opened.kind !== "plane_quad_2d" && opened.kind !== "plane_triangle_2d") throw new Error("expected a plate");
  return opened.model;
}
for (const kind of ["plane_triangle_2d","plane_quad_2d"] as const) {
  test(kind + ": same declarations and solver inputs after model serialization", () => {
    const { model, data } = make(kind);
    const target = reopen(data);
    assert.deepEqual(panelRules(target), [fixed, load]);
    for (const f of [1, 2, 4]) {
      const mesh = (source: PanelModel) => resolvePlaneTriangle2dJobInput(editorPanelFamily(source, kind, 1024).mesh(f));
      assert.deepEqual(mesh(target), mesh(model));
    }
    const old = { ...data };
    delete old.panel_edge_conditions;
    assert.deepEqual(panelRules(reopen(old)), []);
    assert.throws(() => editorPanelFamily(reopen(old), kind, 1024), /declare/);
  });
}
test("partial and overlapping declarations survive in order without acquiring new intent", () => {
  const top: PanelRule = { edge: "top", edit: { kind: "supports", x: false, y: true } };
  const { data } = make("plane_quad_2d", [fixed, top]);
  const result = reopen(data);
  assert.deepEqual(panelRules(result), [fixed, top]);
  assert.deepEqual(result.nodes.filter(n => n.x === 0).map(n => n.fix_x), [true, true, false]);
  assert.throws(() => editorPanelFamily(result, "plane_quad_2d", 1024), /nonzero declared edge load/);
});
test("malformed, contradictory and unsupported declarations fail instead of modifying a saved model", () => {
  const {data} = make("plane_quad_2d");
  const schema_version = "kyuubiki.panel-edge-conditions/v1";
  for (const panel_edge_conditions of [null, { schema_version: "v2", rules: [load] },
    { schema_version, rules: [] }, { schema_version, rules: [fixed, fixed] },
    { schema_version, rules: [{ edge: "middle", edit: load.edit }] },
    { schema_version, rules: [{ edge: "left", edit: { kind: "supports", x: 1, y: true } }] },
    { schema_version, rules: [{ edge: "right", edit: { kind: "totalLoad", x: 0, y: 2 } }] }]) {
    assert.throws(() => reopen({ ...data, panel_edge_conditions }), /panel_edge:/);
  }
  const bad = structuredClone(data);
  (bad.nodes as Record<string, unknown>[])[0].fix_x = "true";
  assert.throws(() => reopen(bad), /invalid or unsupported saved node/);
});
