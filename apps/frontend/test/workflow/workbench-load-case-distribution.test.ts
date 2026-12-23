import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { resolveBeam1dJobInput, resolveThermalBeam1dJobInput, type Beam1dJobInput } from "../../src/lib/api/fem-1d.ts";
import { ensureBeamModelMaterials } from "../../src/lib/workbench/material-commands.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { buildStudyModelPayload } from "../../src/lib/models/modeler-export.ts";
import {
  editLoadCases, loadCases, maxSweepSize, planLoadSweep, reconcileLoadCases, restoreLoadCases, savedLoadCases,
} from "../../src/lib/workbench/load-cases.ts";
import { createCaseSeries, type CaseResult, type WithCaseSolver } from "../../src/lib/workbench/load-case-series.ts";
import { loadCaseReport } from "../../src/lib/workbench/load-case-report.ts";
import { loadCaseResult } from "../../src/lib/workbench/load-case-result.ts";
import { fitBeamViewport, fitTrussResult, toSvgPoint, VIEWPORT_CLIP } from "../../src/components/workbench/workbench-viewport-core.ts";

function beam(): Beam1dJobInput {
  return {
    nodes: ["clamp", "mid", "tip"].map((id, i) => ({
      id, x: i / 10, fix_y: !i, fix_rz: !i, load_y: i === 2 ? -1 : 0, moment_z: i === 1 ? 0.125 : 0,
    })),
    elements: [0, 1].map(i => ({
      id: "s" + i, node_i: i, node_j: i + 1, youngs_modulus: 69e9, moment_of_inertia: 1e-10,
      section_modulus: 5e-8, distributed_load_y: i === 1 ? -5 : 0,
    })),
  };
}

function sweep(factors: unknown, model = beam()) {
  return editLoadCases("beam_1d", model, { op: "sweep", name: "F", factors });
}

test("load cases: signed beam factors scale forces, moments and member loads, never geometry or restraints", () => {
  const base = beam();
  const mesh = sweep([1, -2, 0], base);
  assert.strictEqual(mesh.nodes, base.nodes);
  assert.strictEqual(mesh.elements, base.elements);
  assert.equal(loadCases(base).length, 0);
  const payload = buildStudyModelPayload("beam_1d", { name: "Beam", youngsModulusGpa: 69, material: "Al", beam: mesh });
  const loaded = parsePlaygroundModel(JSON.stringify(payload));
  assert.ok(loaded.kind === "beam_1d");
  assert.deepEqual(loadCases(loaded.model).map(c => c.name), ["F ×1", "F ×-2", "F ×0"]);
  const edited = { ...loaded.model,
    nodes: loaded.model.nodes.map(n => ({ ...n, x: n.x + 1, fix_rz: false, moment_z: 42 })),
    elements: loaded.model.elements.map(e => ({ ...e, distributed_load_y: 10, youngs_modulus: 70e9 })).reverse(),
  };
  for (const factor of [-2, 0, 1]) {
    const next = editLoadCases("beam_1d", edited, { op: "apply", name: "F ×" + factor });
    assert.deepEqual(next.nodes.map(n => n.load_y), [0, 0, -factor || 0]);
    assert.deepEqual(next.nodes.map(n => n.moment_z), [0, factor / 8, 0]);
    assert.deepEqual(next.nodes.map(n => n.fix_rz), [true, false, false]);
    assert.deepEqual(next.elements.map(e => e.distributed_load_y), [-5 * factor || 0, 0]);
    assert.ok(next.elements.every(e => e.youngs_modulus === 70e9));
    assert.equal(next.nodes[0].x, 1);
    assert.doesNotMatch(JSON.stringify(resolveBeam1dJobInput(next)), /load_cases|member_loads|fix_x|load_x|F ×/);
  }
});

function controlled() {
  const series = createCaseSeries("beam_1d", sweep([1, 2, 3, 4]));
  const detach = series.attach();
  const sent: number[] = [];
  let leased = false;
  const jobs = Array.from({ length: 4 }, (_, index) => {
    let resolve!: (value: CaseResult) => void, fail!: (error: Error) => void;
    const result = new Promise<CaseResult>((done, reject) => { resolve = done; fail = reject; });
    const finish = (jobId = "job" + index) => resolve({
      jobId, workerId: index % 2 ? "peer" : "host", displacement: index + 1, stress: index * 100,
    });
    return { result, finish, fail };
  });
  const dispatch: WithCaseSolver = async (_, run) => {
    leased = true;
    try {
      await run(model => {
        const index = -model.nodes[2].load_y - 1;
        sent.push(index);
        return jobs[index].result;
      });
    } finally { leased = false; }
  };
  return { series, jobs, sent, dispatch, detach, leased: () => leased };
}

test("load cases: bounded parallelism fills a free slot immediately but rows retain declaration order and worker", async () => {
  const { series, dispatch, jobs, sent } = controlled();
  const run = series.compare(dispatch, 2);
  assert.deepEqual(sent, [0, 1]);
  jobs[1].finish();
  await tick();
  assert.deepEqual(sent, [0, 1, 2]);
  assert.deepEqual(series.getSnapshot().active, ["F ×1", "F ×3"]);
  assert.deepEqual(series.getSnapshot().rows.map(row => row.name), ["F ×2"]);
  jobs[2].finish();
  await tick();
  jobs[3].finish();
  jobs[0].finish();
  const result = await run;
  assert.equal(result.status, "completed");
  assert.deepEqual(result.active, []);
  assert.deepEqual(result.rows.map(row => [row.name, row.jobId, row.workerId]), [
    ["F ×1", "job0", "host"], ["F ×2", "job1", "peer"], ["F ×3", "job2", "host"], ["F ×4", "job3", "peer"],
  ]);
});

test("load cases: a stop admits no more work and holds the lease until both outstanding results finish", async () => {
  const { series, dispatch, jobs, sent, leased } = controlled();
  const run = series.compare(dispatch, 2);
  assert.equal(series.stop().status, "stopping");
  jobs[1].finish();
  await tick();
  assert.equal(leased(), true);
  assert.equal(series.getSnapshot().status, "stopping");
  await assert.rejects(series.compare(dispatch), /busy/);
  jobs[0].finish();
  const progress = await run;
  assert.equal(progress.status, "stopped");
  assert.equal(leased(), false);
  assert.deepEqual(progress.rows.map(row => row.name), ["F ×1", "F ×2"]);
  assert.deepEqual(sent, [0, 1]);
});

test("load cases: a failure drains its peer and preserves the failing identity and confirmed rows", async () => {
  const { series, dispatch, jobs, sent, leased } = controlled();
  const run = series.compare(dispatch, 2);
  jobs[1].fail(new Error("peer refused the job"));
  await tick();
  assert.equal(leased(), true);
  assert.equal(series.getSnapshot().status, "stopping");
  assert.deepEqual(series.getSnapshot().active, ["F ×1"]);
  jobs[0].finish();
  await assert.rejects(run, /peer refused/);
  assert.equal(leased(), false);
  assert.deepEqual(sent, [0, 1]);
  assert.equal(series.getSnapshot().status, "failed");
  assert.equal(series.getSnapshot().current, "F ×2");
  assert.deepEqual(series.getSnapshot().rows.map(row => row.workerId), ["host"]);
});

test("load cases: invalid parallelism is rejected before dispatch; superseded jobs never publish or refill", async () => {
  const { series, dispatch, jobs, sent, detach } = controlled();
  for (const n of [0, -1, 5, 1.25, "2", null, true, NaN, Infinity]) {
    await assert.rejects(series.compare(dispatch, n), /invalid_parallelism/);
  }
  assert.deepEqual(sent, []);
  const run = series.compare(dispatch, 2);
  detach();
  jobs[0].finish();
  jobs[1].finish();
  await assert.rejects(run, /stale_model/);
  assert.deepEqual(sent, [0, 1]);
  assert.deepEqual(series.getSnapshot().rows, []);
});

test("load cases: the entire sweep is rejected on collisions, bad scales, numeric range loss or no applied force", () => {
  const model = sweep([1, 2]);
  for (const factors of [null, {}, [1], [1, "2"], [-0, 0], [NaN, 1], [Infinity, 0], new Array(3),
    Array.from({ length: maxSweepSize + 1 }, (_, i) => i)]) {
    assert.throws(() => sweep(factors), /invalid_factors/);
  }
  assert.throws(() => sweep([3, 1], model), /duplicate_name/);
  assert.throws(() => planLoadSweep(model, " f ", [0, 2]), /duplicate_name/);
  assert.throws(() => sweep([3, Number.MAX_VALUE], model), /scale_out_of_range/);
  assert.throws(() => sweep([3, Number.MIN_VALUE], model), /scale_out_of_range/);
  assert.deepEqual(loadCases(model).map(item => item.name), ["F ×1", "F ×2"]);
  const blank = editLoadCases("beam_1d", sweep([1, 0]), { op: "apply", name: "F ×0" });
  assert.throws(() => sweep([3, 4], blank), /no_load/);
});

test("load cases: a missing loaded member remains missing after ID reuse; invalid archives never restore a prefix", () => {
  const mesh = sweep([0, 1]);
  const cut = reconcileLoadCases(mesh, { ...mesh, elements: mesh.elements.slice(0, 1) });
  const reused = reconcileLoadCases(cut, { ...cut, elements: mesh.elements });
  assert.deepEqual(loadCases(reused).map(item => item.missing), [0, 1]);
  assert.throws(() => editLoadCases("beam_1d", reused, { op: "apply", name: "F ×1" }), /incomplete/);
  const archive = savedLoadCases(mesh).load_cases!;
  const [first, second] = archive.entries;
  const load = second.member_loads![0];
  for (const invalid of [undefined, [load, load], [{ ...load, id: "retired" }],
    [{ ...load, distributed_load_y: Infinity }], [{ ...load, other: 0 }]]) {
    const blank = beam();
    assert.throws(() => restoreLoadCases("beam_1d", blank, {
      ...archive, entries: [first, { ...second, member_loads: invalid }],
    }), /load_case:/);
    assert.equal(loadCases(blank).length, 0);
  }
});

test("load cases: reject a wrong beam echo even if IDs and topology agree; pack only complete nodal fields", () => {
  const model = beam();
  const result = {
    input: structuredClone(model), max_displacement: 0.002, max_stress: 700,
    nodes: model.nodes.map(({ id, x }, index) => ({ id, x, index, uy: -0.001 * index })),
    elements: model.elements.map(({ id, node_i, node_j }, index) => ({
      id, index, node_i, node_j, max_bending_stress: index ? 0 : 700,
    })),
  };
  const read = () => loadCaseResult("beam_1d", model, "job", result);
  const row = read();
  const fields = row.readFields(64)!;
  assert.equal(row.readFields(63), null);
  assert.equal(fields.displacement[4], 0);
  assert.equal(fields.displacement[5], -0.002);
  assert.equal(fields.stress[0], 700);
  result.elements[0].max_bending_stress = -700;
  assert.equal(read().readFields(64), null);
  result.input.elements[1].distributed_load_y++;
  assert.throws(read, /result_mismatch:job/);
  result.input = structuredClone(model);
  result.input.nodes[1].moment_z = 0;
  assert.throws(read, /result_mismatch:job/);
});

test("load cases: sub-metre and translated beams fit the same view, including ordinary deformed results", () => {
  for (const x of [0, -5, 100]) {
    const nodes = [{ x, uy: 0 }, { x: x + 0.2, uy: -0.001449275362 }];
    const { bounds, scale } = fitBeamViewport(nodes)!;
    const start = toSvgPoint({ x, y: 0 }, bounds);
    const end = toSvgPoint({ x: nodes[1].x, y: nodes[1].uy * scale }, bounds);
    assert.ok(Math.abs(start.y - 230) < 1e-10);
    assert.ok(Math.abs((start.x + end.x) / 2 - 490) < 1e-8);
    assert.ok(end.x - start.x > 600);
    assert.ok(end.y > start.y && end.y < VIEWPORT_CLIP.y + VIEWPORT_CLIP.height);
  }
  assert.equal(fitBeamViewport([]), null);
  assert.equal(fitBeamViewport([{ x: 0, uy: 0 }]), null);
});

test("truss result: keep every displaced joint inside the frame without changing vector direction", () => {
  // Five-joint stand, fourth load. The previous fixed 10000x overlay clipped N3.
  const sample = [
    [0, 0, 0, 0], [0.72, 0, 1.23793e-5, 0], [0.36, 0.22, -8.38872e-5, -1.8976e-4],
    [0.18, 0.145, -2.10259e-6, -3.86043e-4], [0.54, 0.145, -2.10259e-6, -9.99168e-6],
  ];
  for (const factor of [0, 1, 1e-8, 1e4]) for (const rotate of [false, true]) {
    const nodes = sample.map(([x, y, a, b]) => rotate
      ? { x: 35 - y, y: 11 + x, ux: -factor * b, uy: factor * a }
      : { x, y, ux: factor * a, uy: factor * b });
    const { bounds, scale } = fitTrussResult(nodes)!;
    assert.ok(Number.isFinite(scale) && scale > 0);
    if (!factor) assert.equal(scale, 1);
    for (const node of nodes) {
      const a = toSvgPoint(node, bounds);
      const b = toSvgPoint({ x: node.x + node.ux * scale, y: node.y + node.uy * scale }, bounds);
      assert.ok(Math.abs((b.x - a.x) * node.uy + (b.y - a.y) * node.ux) < 1e-9);
      for (const point of [a, b]) {
        assert.ok(point.x > VIEWPORT_CLIP.x && point.x < VIEWPORT_CLIP.x + VIEWPORT_CLIP.width);
        assert.ok(point.y > VIEWPORT_CLIP.y && point.y < VIEWPORT_CLIP.y + VIEWPORT_CLIP.height);
      }
    }
  }
  assert.equal(fitTrussResult([]), null);
  assert.equal(fitTrussResult([{ x: 0, y: 0, ux: 0, uy: 0 }]), null);
});

const context = { projectId: "lab", modelId: "beam", selectedVersionId: "reference" };

test("load cases: resume in multiple passes; preserve origins, report and field budget without readmitting a job", async () => {
  const { series, dispatch, jobs, sent } = controlled();
  const budgets: number[] = [];
  const packed: WithCaseSolver = (current, run) => dispatch(current, solve => run(async model => ({
    ...await solve(model),
    readFields(limit: number) {
      budgets.push(limit);
      return { displacement: new Float64Array(6), stress: new Float64Array(2) };
    },
  })));
  const start = series.compare(packed);
  assert.throws(() => loadCaseReport(series, context), /report_not_ready/);
  const first = series.stop().runId;
  jobs[0].finish();
  await start;
  assert.ok(first);
  const firstFields = series.fieldsFor("job0");
  const firstReport = loadCaseReport(series, context);
  assert.equal(firstReport.cases[1].status, "not_dispatched");
  await assert.rejects(series.compare(packed, 1, { runId: null }), /stale_run/);
  const more = series.compare(packed, 2, { runId: first });
  const second = series.stop().runId;
  assert.ok(second && second !== first);
  assert.throws(() => series.assertScope({ runId: first }), /stale_run/);
  jobs[2].finish();
  jobs[1].finish();
  await more;
  const last = series.compare(packed, 2, { runId: second });
  jobs[3].finish();
  const done = await last;
  assert.equal(done.status, "completed");
  assert.deepEqual(sent, [0, 1, 2, 3]);
  assert.deepEqual(budgets, [0, 1, 2, 3].map(n => 64 * 1024 * 1024 - 64 * n));
  assert.equal(series.fieldsFor("job0"), firstFields);
  const report = loadCaseReport(series, context);
  assert.equal(report.completed, 4);
  assert.deepEqual(report.editor, context);
  assert.deepEqual(report.cases.map(row => row.sourceRunId), [first, second, second, done.runId]);
  assert.deepEqual(report.cases[0], firstReport.cases[0]);
  assert.equal(firstReport.completed, 1);
  assert.doesNotMatch(JSON.stringify(report), /previewable|conditions|fields|token|model_version_id/);
  await assert.rejects(series.compare(packed, 1, { runId: done.runId }), /not_resumable/);
  series.assertScope({ runId: done.runId });
  assert.throws(() => series.assertScope({ contextId: "other" }), /stale_model/);
});

test("load cases: a peer failure is not a manual stop, and unconfirmed rows are not zero results", async () => {
  const { series, dispatch, jobs, sent } = controlled();
  const pending = series.compare(dispatch, 2);
  jobs[0].fail(new Error("transport lost"));
  jobs[1].finish();
  await assert.rejects(pending, /transport lost/);
  const report = loadCaseReport(series, context);
  assert.deepEqual(report.cases.map(row => row.status), ["unconfirmed", "completed", "unconfirmed", "unconfirmed"]);
  assert.equal(report.cases[1].jobId, "job1");
  assert.ok(!("maxStress" in report.cases[0]));
  assert.doesNotMatch(JSON.stringify(report), /transport lost/);
  await assert.rejects(series.compare(dispatch, 1, { runId: report.runId }), /not_resumable/);
  assert.deepEqual(sent, [0, 1]);
});

test("load cases: a local modulus survives presets, export and import beside a linked member, including thermal beams", () => {
  const model = ensureBeamModelMaterials(beam(), "210");
  assert.deepEqual(resolveBeam1dJobInput(model).elements.map(e => e.youngs_modulus), [69e9, 69e9]);
  assert.equal(model.elements[0].material_id, undefined);
  const mixed = { ...model, elements: model.elements.map((e, index) =>
    index ? { ...e, material_id: model.materials![0].id } : e) };
  const thermal = {
    ...mixed, elements: mixed.elements.map(e => ({
      ...e, thermal_expansion: 23e-6, temperature_gradient_y: 5, section_depth: 0.004,
    })),
  };
  for (const kind of ["beam_1d", "thermal_beam_1d"] as const) {
    const imported = parsePlaygroundModel(JSON.stringify(buildStudyModelPayload(kind, {
      name: "Unbound and linked", material: "210", youngsModulusGpa: 210, beam: mixed, thermalBeam: thermal,
    })));
    assert.equal(imported.kind, kind);
    const job = imported.kind === "thermal_beam_1d"
      ? resolveThermalBeam1dJobInput(ensureBeamModelMaterials(imported.model, "70"))
      : imported.kind === "beam_1d" ? resolveBeam1dJobInput(ensureBeamModelMaterials(imported.model, "70")) : null;
    assert.deepEqual(job?.elements.map(e => e.youngs_modulus), [69e9, 210e9]);
  }
  const dangling = beam();
  dangling.elements[1].material_id = "mat-1";
  const library = ensureBeamModelMaterials(dangling, "210");
  assert.notEqual(library.materials![0].id, "mat-1");
  assert.equal(resolveBeam1dJobInput(library).elements[1].youngs_modulus, 69e9);
});

test("Member metadata describes effective stiffness without changing bindings or inferring an alloy", () => {
  const unlinked = ensureBeamModelMaterials(beam(), "210");
  const saved = (model: typeof unlinked, material: string) =>
    buildStudyModelPayload("beam_1d", {name: "Sensing arm", material, youngsModulusGpa: 210, beam: model});
  const payload = saved(unlinked, "210");
  assert.equal(payload.material, "custom");
  assert.equal(payload.youngs_modulus_gpa, 69);
  assert.equal(unlinked.materials![0].youngs_modulus, 210e9);
  const old = { ...payload, material: "210", youngs_modulus_gpa: 210 };
  const restored = parsePlaygroundModel(JSON.stringify(old));
  assert.ok(restored.kind === "beam_1d");
  assert.equal(restored.material, "custom");
  assert.equal(restored.youngsModulusGpa, 69);
  assert.deepEqual(resolveBeam1dJobInput(restored.model).elements.map(e => e.youngs_modulus), [69e9,69e9]);

  const linked = { ...unlinked, elements: unlinked.elements.map(e => ({...e, material_id: unlinked.materials![0].id})) };
  assert.equal(saved(linked, "210").material, "210");
  assert.equal(saved(linked, "210").youngs_modulus_gpa, 210);
  assert.equal(saved(linked, "custom").material, "custom");
  const mixed = { ...linked, elements: [linked.elements[0],unlinked.elements[1]] };
  assert.equal(saved(mixed, "210").material, "custom");
  assert.equal(saved(mixed, "210").youngs_modulus_gpa, 210);
  const read = parsePlaygroundModel(JSON.stringify(saved(mixed, "210")));
  assert.ok(read.kind === "beam_1d");
  assert.deepEqual(resolveBeam1dJobInput(read.model).elements.map(e => e.youngs_modulus), [210e9,69e9]);
});
