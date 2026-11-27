import assert from "node:assert/strict";
import test from "node:test";
import { createPanelEdgeBinding, preparePanelEdge } from "../../src/lib/models/panel-edge.ts";
import { generateRectangularPanelMesh, generateRectangularQuadPanelMesh } from "../../src/lib/models/modeler-generators.ts";
import { REFERENCE_PANEL } from "../../src/lib/models/panel-convergence.ts";

for (const generate of [generateRectangularPanelMesh, generateRectangularQuadPanelMesh]) {
  test(generate.name + ": straight edges, nonuniform force, supports, and unchanged off-edge state", () => {
    const model = generate({ ...REFERENCE_PANEL, width: 1, height: 4, divisionsX: 2, divisionsY: 2, loadY: 0 });
    model.nodes.forEach(n => { if (n.y === 2) n.y = 1; });
    assert.equal(preparePanelEdge(model, "left").before.fixedX, 3);
    assert.equal(preparePanelEdge(model, "top").before.lengthM, 1);
    assert.equal(preparePanelEdge(model, "bottom").before.fixedY, 1);
    const loaded = preparePanelEdge(model, "right").edit({ kind: "totalLoad", x: 4, y: -8 });
    assert.deepEqual(loaded.model.nodes.filter(n => n.x === 1).map(n => [n.load_x,n.load_y]), [[0.5,-1],[2,-4],[1.5,-3]]);
    assert.equal(loaded.after.totalX, 4); assert.equal(loaded.after.totalY, -8);
    assert.equal(loaded.model.elements, model.elements); assert.equal(loaded.model.nodes[0], model.nodes[0]);
    assert.equal(model.nodes.at(-1)?.load_y, 0);
    const fixed = preparePanelEdge(loaded.model, "right").edit({ kind: "supports", x: false, y: true });
    assert.equal(fixed.after.fixedY, 3); assert.equal(fixed.after.fixedX, 0); assert.equal(fixed.after.totalY, -8);
    assert.equal(preparePanelEdge(fixed.model, "right").edit({ kind: "supports", x: false, y: true }).model, fixed.model);
  });
}

test("isolated points, gaps, repeated boundary segments and nonrepresentable shares never produce a patch", () => {
  const model = generateRectangularQuadPanelMesh({ ...REFERENCE_PANEL, divisionsX: 1, divisionsY: 3 });
  assert.throws(() => preparePanelEdge({ ...model, elements: [model.elements[0], model.elements[2]] }, "right"), /disconnected/);
  assert.throws(() => preparePanelEdge({ ...model, elements: [...model.elements, model.elements[0]] }, "right"), /ambiguous/);
  assert.throws(() => preparePanelEdge({ ...model, nodes: model.nodes.map((n,i) => i === 1 ? { ...n, x: 1 } : n) }, "right"), /no axis-aligned/);
  const op = preparePanelEdge(model, "right");
  assert.throws(() => op.edit({ kind: "totalLoad", x: Number.MIN_VALUE, y: 0 }), /underflow/);
  assert.throws(() => op.edit({ kind: "totalLoad", x: NaN, y: 0 }), /invalid edit/);
});

test("edge observation cannot be replayed against another side, model or unmounted workspace", () => {
  const model = generateRectangularQuadPanelMesh(REFERENCE_PANEL);
  const binding = createPanelEdgeBinding(model);
  const token = binding.inspect("right").edgeToken;
  const edit = { kind: "totalLoad" as const, x: 0, y: -3 };
  let writes = 0;
  const commit = () => { writes++; };
  assert.throws(() => binding.apply("left", token, edit, commit), /mismatched/);
  assert.throws(() => createPanelEdgeBinding(model).apply("right", token, edit, commit), /stale/);
  assert.equal(binding.apply("right", token, edit, commit).changed, true);
  assert.throws(() => binding.apply("right", token, edit, commit), /stale/);
  const other = createPanelEdgeBinding(model);
  const observed = other.inspect("left");
  other.attach()();
  assert.throws(() => other.apply("left", observed.edgeToken, edit, commit), /stale/);
  assert.equal(writes, 1);
});
