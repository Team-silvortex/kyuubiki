import test from "node:test";
import assert from "node:assert/strict";
import { createPanelMeshSeries, REFERENCE_PANEL, type MeshLevel, type PanelKind } from "../../src/lib/models/panel-convergence.ts";
import { createPanelCheckSession } from "../../src/lib/models/panel-check-session.ts";

for (const kind of ["plane_triangle_2d", "plane_quad_2d"] as const) {
  test(`${kind} refines only the mesh, holding supports, material and nodal forces fixed`, async () => {
    const rows: MeshLevel[] = [];
    const series = createPanelMeshSeries({ kind, parameters: REFERENCE_PANEL, isCurrent: () => true,
      solve: async mesh => {
        const loads = mesh.nodes.filter(n => n.load_y !== 0);
        assert.deepEqual(loads.map(n => [n.x, n.y, n.load_y]),
          [0, 1, 2, 3].map(i => [REFERENCE_PANEL.width, REFERENCE_PANEL.height * (i / 3), -0.00025]));
        assert.ok(mesh.nodes.every(n => n.fix_x === (n.x === 0) && n.fix_y === (n.x === 0)));
        assert.ok(mesh.elements.every(e => e.thickness === REFERENCE_PANEL.thickness && e.poisson_ratio === -0.22 && e.youngs_modulus === 45e6));
        return { displacement: [0.8, 1.01, 1.015, 1.02][rows.length], jobId: String(rows.length) };
      } });
    const record = (row: MeshLevel) => rows.push(row);
    assert.equal(await series.advance(record), "unstable");
    assert.equal(await series.advance(record), "stable");
    await assert.rejects(series.advance(record), /cannot be advanced/);
    assert.deepEqual(rows.map(r => r.nodes), [20, 63, 221, 825]);
    assert.deepEqual(rows.map(r => r.elements), kind === "plane_quad_2d" ? [12, 48, 192, 768] : [24, 96, 384, 1536]);
    assert.equal(rows[0].change, null);
    assert.equal(rows[1].change, Math.abs(1.01 - 0.8) / 1.01);
  });
}

const noop = () => {};
const defaults = { kind: "plane_triangle_2d" as PanelKind, parameters: REFERENCE_PANEL, isCurrent: () => true };

test("an observation cannot launch twice, outlive its workspace or leak late results into a replacement", async () => {
  const session = createPanelCheckSession(defaults.kind, REFERENCE_PANEL);
  const detach = session.attach();
  const { contextId, revision } = session.getSnapshot();
  const start = { contextId, revision, source: "reference" };
  let releaseGate!: () => void;
  const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
  let jobs = 0;
  const check = (_: unknown, signal: AbortSignal) => createPanelMeshSeries({ ...defaults, isCurrent: () => !signal.aborted,
    solve: async () => { jobs++; await gate; return { displacement: 1, jobId: "late" }; } });
  const pending = session.invoke("model/checkPanelMeshes", start, check);
  assert.throws(() => session.invoke("model/checkPanelMeshes", start, check), /stale/);
  assert.throws(() => session.invoke("model/checkPanelMeshes", { ...start, revision: session.getSnapshot().revision }, check), /running/);
  detach();
  const other = createPanelCheckSession(defaults.kind, REFERENCE_PANEL);
  assert.throws(() => other.invoke("model/checkPanelMeshes", start, check), /stale/);
  releaseGate();
  await assert.rejects(pending, /superseded/);
  assert.equal(jobs, 1);
  assert.deepEqual(other.getSnapshot().rows, []);
  assert.equal(session.getSnapshot().status, "idle");
});
for (const values of [[1, 2, 2], [1, 1, 2]]) {
  test(`one small change cannot qualify: ${values}`, async () => {
    let i = 0;
    assert.equal(await createPanelMeshSeries({ ...defaults, solve: async () => ({ displacement: values[i++], jobId: "test" }) }).advance(noop), "unstable");
  });
}

test("invalid inputs and oversized refinement submit no jobs", async () => {
  for (const override of [{ loadY: 0 }, { loadY: NaN }, { divisionsX: 1.2 }, { divisionsY: 128 }, { width: -1 }]) {
    await assert.rejects(createPanelMeshSeries({ ...defaults, parameters: { ...REFERENCE_PANEL, ...override },
      solve: async () => assert.fail("no job should be submitted") }).advance(noop), RangeError);
  }
});

test("lost ownership or an invalid result cannot publish a level or submit another job", async () => {
  for (const scenario of ["superseded", "nan", "zero", "infinite", "failure"]) {
    let current = true, submissions = 0;
    await assert.rejects(createPanelMeshSeries({ ...defaults, isCurrent: () => current,
      solve: async () => {
        submissions++;
        if (scenario === "failure") throw new Error("solver failed");
        if (scenario === "superseded") current = false;
        const invalid: Record<string, number> = { zero: 0, nan: NaN, infinite: Infinity };
        return { displacement: invalid[scenario] ?? 1, jobId: "test" };
      } }).advance(() => assert.fail("no valid observation")), /solver failed|finite|superseded/);
    assert.equal(submissions, 1);
  }
});

test("an exhausted series refuses the next job without replaying earlier levels", async () => {
  let jobs = 0;
  const series = createPanelMeshSeries({ ...defaults, solve: async () => ({ displacement: ++jobs, jobId: String(jobs) }) });
  assert.equal(await series.advance(noop), "unstable");
  assert.deepEqual(series.nextGrid, { nx: 32, ny: 24, nodes: 825, allowed: true });
  assert.equal(await series.advance(noop), "unstable");
  assert.deepEqual(series.nextGrid, { nx: 64, ny: 48, nodes: 3185, allowed: false });
  await assert.rejects(series.advance(noop), /budget/);
  assert.equal(jobs, 4);
});

test("two small changes can finish the initial check; a first small change on the final level cannot", async () => {
  for (const values of [[1, 1.01, 1.015], [3.890558, 4.699446, 4.978719, 5.074111]]) {
    let jobs = 0;
    const series = createPanelMeshSeries({ ...defaults, solve: async () => ({ displacement: values[jobs++], jobId: String(jobs) }) });
    const verdict = await series.advance(noop);
    if (values.length === 3) assert.equal(verdict, "stable");
    else {
      assert.equal(verdict, "unstable");
      assert.equal(await series.advance(noop), "unstable");
      assert.equal(series.nextGrid.allowed, false);
    }
    assert.equal(jobs, values.length);
  }
});

test("changing targets between rounds dispatches nothing; an interrupted fourth job cannot be replayed", async () => {
  for (const interrupt of [false, true]) {
    let current = true, jobs = 0;
    const rows: MeshLevel[] = [];
    const series = createPanelMeshSeries({ ...defaults, isCurrent: () => current, solve: async () => {
      if (++jobs === 4) current = false;
      return { displacement: jobs, jobId: String(jobs) };
    } });
    const record = (row: MeshLevel) => rows.push(row);
    await series.advance(record);
    current = interrupt;
    const advancing = series.advance(record);
    await assert.rejects(series.advance(record), /cannot be advanced/);
    await assert.rejects(advancing, /superseded/);
    current = true;
    await assert.rejects(series.advance(record), /cannot be advanced/);
    assert.equal(jobs, interrupt ? 4 : 3);
    assert.deepEqual(rows.map(r => r.jobId), ["1", "2", "3"]);
  }
});
