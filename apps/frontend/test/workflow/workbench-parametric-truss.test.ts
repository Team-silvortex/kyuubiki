import assert from "node:assert/strict";
import test from "node:test";
import { generatePrattTruss, generateRectangularPanelMesh, generateRectangularQuadPanelMesh } from "../../src/lib/models/modeler-generators.ts";

const smallPanel = {
  width: 0.04023, height: 0.01537, thickness: 0.00035, divisionsX: 4, divisionsY: 3,
  youngsModulusGpa: 0.045, poissonRatio: -0.22, loadY: -12,
};

test("interactive generators reject invalid or unbounded inputs instead of repairing them", () => {
  for (const generate of [generateRectangularPanelMesh, generateRectangularQuadPanelMesh]) {
    for (const patch of [
      { divisionsX: Infinity }, { divisionsX: 10 ** 9 }, { divisionsY: 1.5 }, { divisionsY: 0 },
      { width: -1 }, { height: 0 }, { thickness: NaN }, { youngsModulusGpa: Number.MAX_VALUE },
      { poissonRatio: -1 }, { poissonRatio: 0.5 }, { poissonRatio: NaN }, { loadY: Infinity },
    ]) assert.throws(() => generate({ ...smallPanel, ...patch }), RangeError);
  }
  const truss = { bays: 3, span: 0.8, height: 0.2, area: 1e-4, youngsModulusGpa: 70, loadY: 0 };
  for (const patch of [{ bays: Infinity }, { bays: 1.5 }, { span: NaN }, { area: 0 }, { loadY: NaN }]) {
    assert.throws(() => generatePrattTruss({ ...truss, ...patch }), RangeError);
  }
  assert.equal(generatePrattTruss(truss, "70").materials?.[0]?.name, "Aluminum");
  assert.equal(generatePrattTruss(truss, "210").materials?.[0]?.name, "Custom");
});

for (const generate of [generateRectangularPanelMesh, generateRectangularQuadPanelMesh]) {
  test(`${generate.name} preserves SI dimensions, material, supports and applied load`, () => {
    for (const poissonRatio of [-0.22, 0]) {
      const mesh = generate({ ...smallPanel, poissonRatio });
      assert.equal(mesh.nodes.at(-1)?.x, smallPanel.width);
      assert.equal(mesh.nodes.at(-1)?.y, smallPanel.height);
      assert.equal(mesh.nodes[1].x, smallPanel.width / 4);
      let area = 0;
      for (const element of mesh.elements) {
        const ids = [element.node_i, element.node_j, element.node_k];
        if ("node_l" in element) ids.push(element.node_l as number);
        const signedArea = ids.reduce((sum, id, i) => {
          const a = mesh.nodes[id], b = mesh.nodes[ids[(i + 1) % ids.length]];
          return sum + a.x * b.y - a.y * b.x;
        }, 0) / 2;
        assert.ok(signedArea > 0);
        area += signedArea;
        assert.equal(element.thickness, smallPanel.thickness);
        assert.equal(element.youngs_modulus, 45e6);
        assert.equal(element.poisson_ratio, poissonRatio);
        const material = mesh.materials?.find((m) => m.id === element.material_id);
        assert.equal(material?.youngs_modulus, element.youngs_modulus);
        assert.equal(material?.poisson_ratio, poissonRatio);
      }
      assert.ok(Math.abs(area / (smallPanel.width * smallPanel.height) - 1) < 1e-14);
      for (const node of mesh.nodes) {
        assert.equal(node.fix_x, node.x === 0);
        assert.equal(node.fix_y, node.x === 0);
        assert.equal(node.load_y, node.x === smallPanel.width ? -3 : 0);
      }
    }
  });
}

test("small truss retains physical coordinates, section and stiffness after serialization", () => {
  const mesh = generatePrattTruss({ bays: 4, span: 0.04023, height: 0.00957, area: 6e-7, youngsModulusGpa: 0.045, loadY: -1 });
  const copy: typeof mesh = JSON.parse(JSON.stringify(mesh));
  assert.equal(copy.nodes[4].x, 0.04023);
  assert.equal(copy.nodes[5].x, 0.04023 / 8);
  assert.equal(copy.nodes[5].y, 0.00957);
  assert.equal(copy.elements[0].area, 6e-7);
  assert.equal(copy.elements[0].youngs_modulus, 45e6);
  assert.equal(copy.materials?.find((m) => m.id === copy.elements[0].material_id)?.youngs_modulus, 45e6);
});

function model(bays: number) {
  return generatePrattTruss({
    bays, span: 12, height: 2, area: 0.01, youngsModulusGpa: 210, loadY: -800,
  });
}

for (const bays of [2, 3, 4, 6, 8, 15, 32]) {
  test(`parametric truss with ${bays} bays has unique members and triangulates every bay`, () => {
    const mesh = model(bays);
    assert.equal(mesh.nodes.length, 2 * bays + 1);
    assert.equal(mesh.elements.length, 4 * bays - 1);
    const edges = new Set(mesh.elements.map(({ node_i, node_j }) =>
      [node_i, node_j].sort((a, b) => a - b).join(":"),
    ));
    assert.equal(edges.size, mesh.elements.length, "duplicated members leave missing restraints");
    for (let bay = 0; bay < bays; bay += 1) {
      const top = bays + 1 + bay;
      assert.ok(edges.has(`${bay}:${top}`));
      assert.ok(edges.has(`${bay + 1}:${top}`));
    }
    assert.equal(mesh.nodes.reduce((sum, node) => sum + (node.load_y ?? 0), 0), -800);
  });

  test(`parametric truss with ${bays} bays has positive-definite constrained stiffness`, () => {
    const mesh = model(bays);
    const free = mesh.nodes.flatMap((node, index) => [
      ...(!node.fix_x ? [2 * index] : []),
      ...(!node.fix_y ? [2 * index + 1] : []),
    ]);
    const positions = new Map(free.map((dof, index) => [dof, index]));
    const stiffness = Array.from({ length: free.length }, () => Array(free.length).fill(0));
    // Independently assemble axial element stiffness, then test for unconstrained mechanisms.
    for (const element of mesh.elements) {
      const a = mesh.nodes[element.node_i];
      const b = mesh.nodes[element.node_j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const directions = [-dx / length, -dy / length, dx / length, dy / length];
      const dofs = [2 * element.node_i, 2 * element.node_i + 1, 2 * element.node_j, 2 * element.node_j + 1];
      const scale = element.youngs_modulus * element.area / length;
      for (let i = 0; i < 4; i += 1) {
        const row = positions.get(dofs[i]);
        if (row === undefined) continue;
        for (let j = 0; j < 4; j += 1) {
          const col = positions.get(dofs[j]);
          if (col !== undefined) stiffness[row][col] += scale * directions[i] * directions[j];
        }
      }
    }
    const tolerance = Math.max(...stiffness.map((row, index) => row[index])) * 1e-12;
    const lower = Array.from({ length: free.length }, () => Array(free.length).fill(0));
    for (let row = 0; row < free.length; row += 1) {
      for (let col = 0; col <= row; col += 1) {
        let value = stiffness[row][col];
        for (let k = 0; k < col; k += 1) value -= lower[row][k] * lower[col][k];
        if (row === col) {
          assert.ok(Number.isFinite(value) && value > tolerance, `unstable free DOF ${free[row]}`);
          lower[row][col] = Math.sqrt(value);
        } else lower[row][col] = value / lower[col][col];
      }
    }
  });
}
