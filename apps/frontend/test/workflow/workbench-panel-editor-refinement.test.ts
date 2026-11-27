import assert from "node:assert/strict";
import test from "node:test";
import { createPanelEdgeBinding, type PanelModel, type PanelSide, type PanelEdgeEdit } from "../../src/lib/models/panel-edge.ts";
import { editorPanelFamily } from "../../src/lib/models/panel-editor-refinement.ts";
import { generateRectangularQuadPanelMesh, generateRectangularPanelMesh } from "../../src/lib/models/modeler-generators.ts";
import { createPanelMeshSeries, REFERENCE_PANEL } from "../../src/lib/models/panel-convergence.ts";

function declare(model: PanelModel, edge: PanelSide, edit: PanelEdgeEdit) {
  const binding = createPanelEdgeBinding(model);
  let next = model;
  binding.apply(edge, binding.inspect(edge).edgeToken, edit, m => { next = m; });
  return next;
}
const fixed = { kind: "supports", x: true, y: true } as const;
const force = { kind: "totalLoad", x: 2, y: -8 } as const;
const cfg = { ...REFERENCE_PANEL, width: 1, height: 1, divisionsX: 1, divisionsY: 1 };
for (const flipped of [false, true]) {
  test("triangles keep the parent diagonal and both material regions: flipped=" + flipped, () => {
    const base = generateRectangularPanelMesh(cfg);
    if (flipped) {
      Object.assign(base.elements[0], { node_i: 0, node_j: 1, node_k: 2 });
      Object.assign(base.elements[1], { node_i: 1, node_j: 3, node_k: 2 });
    }
    base.elements[1].thickness *= 2;
    const model = declare(declare(base, "left", fixed), "right", force);
    const family = editorPanelFamily(model, "plane_triangle_2d", 1024);
    for (const f of [1, 2, 4]) {
      const refined = family.mesh(f);
      assert.equal(refined.elements.length, 2 * f * f);
      for (const e of refined.elements) {
        const centroid = [e.node_i, e.node_j, e.node_k].map(i => refined.nodes[i]);
        const x = centroid.reduce((s,n) => s + n.x, 0) / 3, y = centroid.reduce((s,n) => s + n.y, 0) / 3;
        assert.equal(e.thickness, base.elements[(flipped ? x + y > 1 : y > x) ? 1 : 0].thickness);
      }
      const [left, right] = family.boundaries(refined);
      assert.equal(left.fixedY, f + 1);
      assert.deepEqual([right.totalX, right.totalY], [2, -8]);
      assert.equal(refined.nodes.reduce((s,n) => s + n.x * n.load_y - n.y * n.load_x, 0), -9);
    }
  });
}

test("declaration is not inferred from nodal equality or silently restored on import", () => {
  const src = generateRectangularQuadPanelMesh(cfg);
  const withLoad = declare(src, "right", force);
  assert.throws(() => editorPanelFamily(withLoad, "plane_quad_2d", 1024), /do not reproduce/);
  const model = declare(withLoad, "left", fixed);
  assert.deepEqual(model.nodes, withLoad.nodes);
  assert.notEqual(model, withLoad);
  assert.equal(declare(model, "left", fixed), model);
  assert.throws(() => editorPanelFamily(structuredClone(model), "plane_quad_2d", 1024), /declare the loaded/);
  assert.throws(() => editorPanelFamily(declare(model, "top", force), "plane_quad_2d", 1024), /shared corner/);
});

test("reversed connectivity and collapsed fine coordinates cannot dispatch even the coarse job", async () => {
  for (const reversed of [false, true]) {
    const src = generateRectangularQuadPanelMesh(cfg);
    if (reversed) Object.assign(src.elements[0], { node_j: 2, node_l: 1 });
    else for (const n of src.nodes) n.x = 1 + n.x * Number.EPSILON;
    const model = declare(declare(src, "left", fixed), "right", force);
    let calls = 0;
    await assert.rejects(async () => {
      const series = createPanelMeshSeries({ editor: model, kind: "plane_quad_2d", isCurrent: () => true,
        solve: async () => { calls++; return { displacement: 1, jobId: "unexpected" }; } });
      await series.advance(() => {});
    }, reversed ? /reversed/ : /collapses/);
    assert.equal(calls, 0);
  }
});

test("editor refinement does not drop unrecognized nodal constraints on the fine mesh", () => {
  const src = generateRectangularQuadPanelMesh(cfg);
  Object.assign(src.nodes[0], { prescribed_ux: 0.001 });
  const model = declare(declare(src, "left", fixed), "right", force);
  assert.throws(() => editorPanelFamily(model, "plane_quad_2d", 1024), /no refinement rule for node field: prescribed_ux/);
});
