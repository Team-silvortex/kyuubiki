import assert from "node:assert/strict";
import test from "node:test";
import { createPanelEdgeBinding, panelRules, type PanelModel } from "../../src/lib/models/panel-edge.ts";
import { generateRectangularPanelMesh, generateRectangularQuadPanelMesh } from "../../src/lib/models/modeler-generators.ts";
import { REFERENCE_PANEL } from "../../src/lib/models/panel-convergence.ts";
import { applyMeshProperties, describeMeshProperties } from "../../src/lib/workbench/mesh-property-commands.ts";

const members = { kind: "member", indices: [2, 0] } as const;
const frame = {
  nodes: [0, 1, 2, 3].map(x => ({ id: "n" + x, x, y: 0, fix_x: x === 0 })),
  elements: [0, 1, 2].map(i => ({
    id: "e" + i, node_i: i, node_j: i + 1, area: (i + 1) * 0.01, section_modulus: 1e-4,
    moment_of_inertia: 4e-6, material_id: "alu", distributed_load_y: -2 * i, temperature_gradient_y: 3,
  })),
};

test("frame range exposes mixed values; changing two section fields preserves per-member areas", () => {
  assert.deepEqual(describeMeshProperties(frame, members), [
    { field: "area", min: 0.01, max: 0.03 },
    { field: "moment_of_inertia", min: 4e-6, max: 4e-6 },
    { field: "section_modulus", min: 1e-4, max: 1e-4 },
  ]);
  const patch = { section_modulus: 2e-4, moment_of_inertia: 8e-6 };
  const edited = applyMeshProperties(frame, members, patch);
  assert.equal(edited.nodes, frame.nodes);
  assert.equal(edited.elements[1], frame.elements[1]);
  for (const i of members.indices) assert.deepEqual(edited.elements[i], { ...frame.elements[i], ...patch });
  assert.equal(applyMeshProperties(edited, members, patch), edited);
});

test("invalid or stale patches are rejected as a unit; no partial updates or new properties", () => {
  const before = structuredClone(frame);
  for (const patch of [{ area: 1, moment_of_inertia: 0 }, { area: -1 }, { area: NaN }, { area: 1, thickness: 1 },
    { section_modulus: Infinity }, { x: 2 }, {}, { area: 1, node_i: 1 }]) {
    assert.throws(() => applyMeshProperties(frame, members, patch), /invalid_properties/);
  }
  for (const indices of [[0, 0], [0, 3], [1, -1], [0, 0.2]]) {
    assert.throws(() => applyMeshProperties(frame, { ...members, indices }, { area: 1 }));
  }
  const nodes = { kind: "node", indices: [1, 2] } as const;
  assert.throws(() => applyMeshProperties(frame, nodes, { z: 1 }), /invalid_properties/);
  assert.throws(() => applyMeshProperties(frame, nodes, { x: -1 }, true), /degenerate_member/);
  assert.deepEqual(frame, before);
});

test("overlapping node selections translate only once; missing axes and loads stay intact", () => {
  const selected = { kind: "node", indices: [1, 2, 1] } as const;
  const next = applyMeshProperties(frame, selected, { x: 2, y: -1 }, true);
  assert.deepEqual(next.nodes.map(n => [n.x, n.y]), [[0, 0], [3, -1], [4, -1], [3, 0]]);
  assert.equal(next.elements, frame.elements);
  assert.equal(next.nodes[0], frame.nodes[0]);
  assert.equal(next.nodes[3], frame.nodes[3]);
  assert.equal(applyMeshProperties(next, selected, { y: -1 }), next);
  assert.throws(() => applyMeshProperties(frame, { kind: "node", indices: [0, 2] }, { x: 1e-16 }, true), /invalid_number/);
  const far = { ...frame, nodes: frame.nodes.map(n => ({ ...n, x: Number.MAX_VALUE })) };
  assert.throws(() => applyMeshProperties(far, selected, { x: Number.MAX_VALUE }, true), /invalid_number/);
});

for (const quad of [true, false]) {
  test(`moving a ${quad ? "quad" : "triangle"} mesh preserves declared forces or refuses the edit`, () => {
    const generate = quad ? generateRectangularQuadPanelMesh : generateRectangularPanelMesh;
    let plate: PanelModel = generate({ ...REFERENCE_PANEL, width: 1, height: 1, divisionsX: 1, divisionsY: 2 });
    const binding = createPanelEdgeBinding(plate);
    const force = { kind: "totalLoad", x: 0, y: -8 } as const;
    binding.apply("right", binding.inspect("right").edgeToken, force, model => { plate = model; });
    const original = structuredClone(plate);
    const right = { kind: "node", indices: [1, 3, 5] } as const;
    const wider = applyMeshProperties(plate, right, { x: 2 });
    assert.deepEqual(panelRules(wider), [{ edge: "right", edit: force }]);
    assert.deepEqual(wider.nodes.map(n => n.load_y), plate.nodes.map(n => n.load_y));
    assert.equal(createPanelEdgeBinding(wider).inspect("right").totalY, -8);
    const middle = { kind: "node", indices: [2, 3] } as const;
    assert.throws(() => applyMeshProperties(plate, middle, { y: 0.25 }), /boundary_changed/);
    assert.throws(() => applyMeshProperties(plate, right, { x: -0.5 }), /degenerate_member/);
    assert.deepEqual(plate, original);
    assert.deepEqual(panelRules(plate), [{ edge: "right", edit: force }]);
  });
}
