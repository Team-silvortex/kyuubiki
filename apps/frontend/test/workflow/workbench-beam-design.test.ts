import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
import { applyLoadCase, loadCases, savedLoadCases } from "../../src/lib/workbench/load-cases.ts";
import { createLoadCaseControls } from "../../src/lib/scripting/leselang-load-cases.ts";
import { exampleBeamDesignPlan, planBeamDesigns } from "../../src/lib/workbench/beam-design-plan.ts";
import { createBeamSweep } from "../../src/lib/workbench/beam-design-series.ts";
import { createCaseSeries, type WithCaseSolver } from "../../src/lib/workbench/load-case-series.ts";
import { beamDesignController } from "../../src/components/workbench/workbench-beam-design.ts";
import type { Beam1dJobInput } from "../../src/lib/api/fem-1d.ts";

const fixture = readFileSync(new URL("../../public/models/cantilever-load-sweep.json", import.meta.url), "utf8");
const source = { projectId: "lab", modelId: "beam", selectedVersionId: "v1" };
function beam() {
  const parsed = parsePlaygroundModel(fixture);
  assert.ok(parsed.kind === "beam_1d");
  return parsed.model;
}
function prepare(solve: WithCaseSolver, model = beam()) {
  const parent = createCaseSeries("beam_1d", model);
  const detach = parent.attach();
  const sweep = createBeamSweep(parent);
  return { model, parent, detach, ...beamDesignController(sweep, solve, source) };
}

test("beam design: exhaustive grid, independent formulas, binding override and portable candidate", async () => {
  const model = beam(), original = JSON.stringify(model);
  const calls: Beam1dJobInput[] = [];
  const api = prepare(async (_, run) => run(async input => {
    const beam = input as Beam1dJobInput;
    calls.push(beam);
    const id = calls.length;
    const { youngs_modulus: E, moment_of_inertia: I, section_modulus: W } = beam.elements[0];
    const force = -beam.nodes[2].load_y;
    if (id % 3 === 1) await tick();
    return { jobId: "job" + id, workerId: id % 2 ? "A" : "B", displacement: force * 0.2 ** 3 / (3 * E * I),
      stress: 0.2 * force / W, readFields() { throw new Error("unexpected viewport field cache"); } };
  }), model);
  const plan = exampleBeamDesignPlan();
  const preview = api.sweep.plan(plan);
  assert.equal(preview.lengthMm, 200);
  assert.equal(preview.jobs, 378);
  assert.equal(calls.length, 0);
  const work = api.start(plan, 4);
  plan.widthsMm.pop();
  plan.materials[1].modulusGPa = 1;
  const done = await work;
  const report = api.report(done.runId);
  assert.deepEqual(report.editor, source);
  assert.equal(report.completed, 378);
  assert.equal(calls.length, 378);
  assert.equal(report.designs.length, 126);
  assert.equal(report.outcome, "feasible");
  assert.equal(JSON.stringify(model), original);
  assert.equal(api.parent.getSnapshot().status, "idle");
  let pass = 0;
  const masses = [];
  let k = 0;
  for (const [E, rho] of [[69000, 2700], [200000, 7800]]) for (let b = 12; b <= 24; b += 2) {
    for (let h = 3; h <= 5; h += 0.25) {
      const d = report.designs[k++];
      assert.equal(d.widthMm, b);
      assert.equal(d.thicknessMm, h);
      assert.equal(d.massG, b * h * 200 * rho / 1e6);
      let feasible = true;
      for (let f = 1; f <= 3; f++) {
        const r = d.results[f - 1];
        assert.equal(r.name, "F ×" + f);
        const call = calls[Number(r.jobId!.slice(3)) - 1];
        assert.ok(call.elements.every(e => !e.material_id && e.youngs_modulus === E * 1e6));
        assert.equal(call.nodes[2].load_y, -f);
        assert.ok(!call.materials && !call.model_version_id);
        const mm = 4 * f * 200 ** 3 / (E * b * h ** 3);
        const mpa = 6 * f * 200 / (b * h ** 2);
        assert.ok(Math.abs(r.maxDisplacement! * 1e3 - mm) < 1e-12 && Math.abs(r.maxStress! / 1e6 - mpa) < 1e-12);
        feasible &&= mm <= 1 && mpa <= 15;
      }
      assert.equal(d.passed, feasible);
      if (feasible) { pass++; masses.push(d.massG); }
    }
  }
  assert.equal(pass, 63);
  assert.equal(report.feasibleCount, pass);
  assert.deepEqual(report.lightestIds, ["D9"]);
  assert.equal(Math.min(...masses), 32.4);
  const copy = parsePlaygroundModel(api.exportModel(done.runId, "D72"));
  assert.ok(copy.kind === "beam_1d");
  assert.deepEqual(savedLoadCases(copy.model), savedLoadCases(model));
  assert.equal(copy.model.elements[0].youngs_modulus, 200e9);
  assert.ok(!copy.model.elements[0].material_id);
  assert.throws(() => api.exportModel("stale", "D9"), /stale_run/);
  assert.throws(() => api.exportModel(done.runId, "D900"), /unavailable/);
});

test("beam design: verify both fine-grid winners against every admissible integer-micron width", async () => {
  // Independent oracle for the 200 mm cantilever. For each b, the thinnest
  // admissible h is also the lightest; both constraints are monotone in h.
  function optimum(eMPa: number) {
    const E = BigInt(eMPa), F = BigInt(3), L = BigInt(200);
    const deflection = BigInt(4) * F * L * L * L * BigInt(1e12); // b*h^3 in µm^4; u <= 1 mm
    const stress = BigInt(6) * F * L * BigInt(1e9); // b*h^2 in µm^3; sigma <= 15 MPa
    let best = Infinity;
    let sizes: number[][] = [];
    for (let b = 12000; b <= 24000; b++) {
      let lo = 3000, hi = 5001;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        const h = BigInt(mid), z = BigInt(b) * h * h;
        if (BigInt(15) * z >= stress && E * z * h >= deflection) hi = mid;
        else lo = mid + 1;
      }
      if (lo > 5000 || b * lo > best) continue;
      if (b * lo < best) sizes = [];
      best = b * lo;
      sizes.push([b / 1000, lo / 1000]);
    }
    return sizes;
  }
  let id = 0;
  const api = prepare(async (_, run) => run(async input => {
    const { nodes, elements } = input as Beam1dJobInput;
    const e = elements[0], force = -nodes[2].load_y;
    return { jobId: String(++id), displacement: force * 0.2 ** 3 / (3 * e.youngs_modulus * e.moment_of_inertia),
      stress: 0.2 * force / e.section_modulus };
  }));
  const done = await api.start({ ...exampleBeamDesignPlan(),
    widthsMm: [12, 12.001, 12.002, 12.003, 12.004, 12.007, 12.01, 12.02],
    thicknessesMm: [4.47, 4.471, 4.472, 4.473, 4.875, 4.876, 4.877, 4.88, 4.9, 5],
  }, 4);
  const report = api.report(done.runId);
  assert.equal(report.completed, 480);
  assert.equal(report.feasibleCount, 107);
  assert.deepEqual(report.lightestIds, ["D26"]);
  for (const { name, modulusGPa } of report.plan.materials) {
    const pass = report.designs.filter(d => d.material.name === name && d.passed);
    const mass = Math.min(...pass.map(d => d.massG));
    assert.deepEqual(pass.filter(d => d.massG === mass).map(d => [d.widthMm, d.thicknessMm]), optimum(modulusGPa * 1000));
  }
  const winner = report.designs[25];
  assert.equal(winner.massG, 31.60174608);
  assert.ok(winner.margins!.displacement > 0 && winner.margins!.displacement < 1e-7);
  assert.ok(report.designs[24].margins!.displacement < 0);
});

const small = () => ({ ...exampleBeamDesignPlan(), widthsMm: [12], thicknessesMm: [4] });

test("beam design: all loads must pass unrounded, exact limits pass, equal masses tie", async () => {
  let i = 0;
  const api = prepare(async (_, run) => run(async () => ({
    jobId: "result" + ++i, displacement: i % 3 === 1 ? 0.001 : 0, stress: i % 3 === 2 ? 15e6 : 0,
  })));
  const plan = { ...small(), materials: small().materials.slice(0, 1), widthsMm: [12, 16], thicknessesMm: [4, 3] };
  // Exclude the smallest area with an earlier load; the other two sections of area 48 tie.
  let j = 0;
  const other = prepare(async (_, run) => run(async () => ({
    jobId: "tag" + ++j, displacement: j === 4 ? 0.001000000000001 : 0.001, stress: 15e6,
  })));
  const tied = other.report((await other.start(plan)).runId);
  assert.deepEqual(tied.lightestIds, ["D1", "D4"]);
  assert.equal(tied.designs[1].passed, false);
  assert.deepEqual(tied.designs[0].margins, { displacement: 0, stress: 0 });
  assert.ok(tied.designs[1].margins!.displacement < 0);
  const close = api.report((await api.start({ ...plan, maxStressMPa: 15 - 1e-12 })).runId);
  assert.equal(close.feasibleCount, 0);
  assert.equal(close.outcome, "infeasible");
  assert.deepEqual(close.lightestIds, []);
  assert.equal(close.designs[0].peakDisplacement?.caseName, "F ×1");
  assert.equal(close.designs[0].peakStress?.caseName, "F ×2");
  const equal = api.report((await api.start(plan)).runId);
  assert.deepEqual(equal.lightestIds, ["D2"]);
});

test("beam design: a stop drains, never ranks a partial run; resume reuses IDs; a late stop is rejected", async () => {
  let count = 0, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const api = prepare(async (_, run) => run(async () => {
    const jobId = "job" + ++count;
    await gate;
    return { jobId, displacement: 0.0001, stress: 3 };
  }));
  const work = api.start(small(), 2);
  const id = api.sweep.summary().runId;
  assert.throws(() => api.start(small()), /busy/);
  assert.throws(() => api.report(id), /not_ready/);
  assert.throws(() => api.sweep.stop(null), /stale_run/);
  api.sweep.stop(id);
  assert.equal(api.sweep.summary().status, "stopping");
  release();
  await work;
  assert.equal(count, 2);
  const partial = api.report(id);
  assert.equal(partial.outcome, "incomplete");
  assert.equal(partial.feasibleCount, null);
  assert.deepEqual(partial.lightestIds, []);
  assert.equal(partial.designs[0].passed, null);
  assert.equal(partial.designs[0].margins, null);
  assert.equal(partial.designs[0].peakDisplacement, null);
  assert.equal(partial.designs[0].results[2].status, "not_dispatched");
  assert.throws(() => api.exportModel(id, "D1"), /unavailable/);
  const resumed = api.resume(id, 4);
  assert.throws(() => api.sweep.stop(id), /stale_run/);
  const next = api.report((await resumed).runId);
  assert.deepEqual(next.lightestIds, ["D1"]);
  assert.equal(count, 6);
  assert.equal(next.resumedFrom, id);
  assert.deepEqual(next.designs[0].results.slice(0, 2), partial.designs[0].results.slice(0, 2));
  assert.throws(() => api.report(id), /stale_run/);
});

test("beam design: a retained read grant cannot combine completed progress with a missing decision", async () => {
  for (const feasible of [true, false]) {
    let jobs = 0;
    const api = prepare(async (_, run) => run(async () => {
      const jobId = "job" + ++jobs;
      await tick();
      return { jobId, displacement: feasible ? 0.0001 : 0.01, stress: 3 };
    }));
    const host = {
      surface: "workbench" as const,
      state: () => ({ beamDesignBatch: api.sweep.summary() }),
      async invoke() { throw new Error("observation must not dispatch"); },
    };
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const work = i ? api.resume(ids[i - 1], 2) : api.start(small(), 2);
      const runId = api.sweep.summary().runId!;
      ids.push(runId);
      const controls = await createLoadCaseControls(host, { action: "observe", scope: "design", runId });
      const read = () => JSON.parse(controls.case_report.read().value);
      assert.equal(read().status, "running");
      assert.equal(read().selection, undefined);
      if (i < 2) api.sweep.stop(runId);
      await work;
      const observed = read();
      if (i < 2) {
        assert.equal(observed.status, "stopped");
        assert.equal(observed.selection, undefined);
        continue;
      }
      assert.equal(observed.status, "completed");
      assert.equal(observed.selection.outcome, feasible ? "feasible" : "infeasible");
      assert.deepEqual(observed.selection.lightestIds, api.report(runId).lightestIds);
      assert.deepEqual(observed.selection.lineage, {
        runs: 3, inherited: 4, counts: Object.fromEntries(ids.map(id => [id, 2])),
      });
      api.sweep.summary().selection!.lightestIds.push("invalid");
      assert.deepEqual(read(), observed);
      assert.equal(jobs, 6);
      const replaced = api.start(small(), 2);
      assert.throws(read, /stale_run/);
      await replaced;
    }
  }
});

test("beam design: unavailable or incomplete paths never imply a winner", async () => {
  const api = prepare(async (_, run) => run(async () => { throw new Error("no receipt"); }));
  await assert.rejects(api.start(small()), /no receipt/);
  const report = api.report(api.sweep.summary().runId);
  assert.equal(report.status, "failed");
  assert.equal(report.outcome, "incomplete");
  assert.ok(report.designs.every(d => d.results.every(r => r.passed === null && r.status === "unconfirmed")));
  await assert.rejects(api.resume(report.runId), /not_resumable/);
  let jobs = 0;
  const handoff = prepare(async (_, run) => run(async () => {
    jobs++;
    await tick();
    return { jobId: "old", displacement: 0.0001, stress: 3 };
  }));
  const pending = handoff.start(small());
  handoff.sweep.dispose();
  handoff.detach();
  await assert.rejects(pending, /stale_model/);
  assert.equal(jobs, 1);
  assert.throws(() => handoff.start(small()), /stale_model/);
});

test("beam design: validate the entire grid before submitting; no gaps or overlapping members", () => {
  const api = prepare(async () => assert.fail("invalid input was dispatched"));
  const plan = small();
  const a = plan.materials[0];
  for (const patch of [
    { widthsMm: [] }, { widthsMm: [1, 1] }, { thicknessesMm: [1.00001] }, { thicknessesMm: [NaN] },
    { materials: [a, { ...a, name: " a " }] }, { materials: [{ ...a, densityKgM3: 0 }] },
    { materials: [{ ...a, modulusGPa: Infinity }] }, { materials: [{ ...a, densityKgM3: "2700" }] },
    { maxStressMPa: 0 }, { maxDisplacementMm: -2 },
    { widthsMm: Array.from({ length: 32 }, (_, i) => i + 1), thicknessesMm: [1, 2, 3, 4, 5] },
  ]) assert.throws(() => api.start({ ...plan, ...patch }), /beam_design:/);
  assert.equal(api.sweep.summary().runId, null);
  assert.throws(() => api.start(plan, 5), /invalid_parallelism/);
  const copy = beam();
  copy.elements[1].node_i = 0;
  assert.throws(() => planBeamDesigns(copy, plan), /invalid_span/);
  const incomplete = beam();
  loadCases(incomplete)[0].missing = 1;
  assert.throws(() => planBeamDesigns(incomplete, plan), /incomplete/);
});

const uncertainty = () => ({ widthMm: 0.025, thicknessMm: 0.025, modulusPct: [3, 5], loadPct: 10 });

test("beam envelope: governing cases, old winner rejection, one micron boundary and both round trips", async () => {
  const original = beam();
  const before = JSON.stringify({ ...original, ...savedLoadCases(original) });
  const jobs = new Map<string, Beam1dJobInput>();
  const api = prepare(async (_, run) => run(async input => {
    const jobId = "agent-" + jobs.size;
    const model = input as Beam1dJobInput;
    jobs.set(jobId, model);
    const e = model.elements[0], force = Math.abs(model.nodes[2].load_y);
    return { jobId, displacement: force * 0.2 ** 3 / (3 * e.youngs_modulus * e.moment_of_inertia),
      stress: 0.2 * force / e.section_modulus };
  }), original);
  const plan = { ...small(), widthsMm: [12.001, 12.002, 12.838, 12.839, 13.033, 13.034],
    thicknessesMm: [4.72, 4.876, 4.975, 5], uncertainty: uncertainty() };
  const preview = api.sweep.plan(plan);
  assert.equal(preview.jobs, 288);
  const pending = api.start(plan, 4);
  plan.uncertainty.modulusPct[0] = 99;
  const report = api.report((await pending).runId);
  assert.equal(report.format, "kyuubiki.beam-design-envelope/v1");
  assert.equal(report.objective, "min_upper_mass");
  assert.deepEqual(report.plan.uncertainty, uncertainty());
  assert.equal(jobs.size, 288);
  const pick = (m: string, b: number, h: number) =>
    report.designs.find(d => d.material.name === m && d.widthMm === b && d.thicknessMm === h)!;
  const winner = pick("A", 12.839, 5);
  assert.deepEqual(report.lightestIds, [winner.id]);
  assert.equal(winner.massG, 34.6653);
  assert.equal(winner.envelope?.maxMassG, 34.906464);
  assert.equal(winner.envelope?.upperWidthMm, 12.864);
  assert.equal(winner.envelope?.upperThicknessMm, 5.025);
  assert.equal(winner.envelope?.upperModulusGPa, 71.07);
  assert.equal(winner.envelope?.adverse.widthMm, 12.814);
  assert.equal(winner.peakDisplacement?.tipForceN, -3.3);
  assert.ok(Math.abs(winner.peakDisplacement!.value * 1000 - 0.999951919249166) < 1e-12);
  assert.ok(Math.abs(winner.peakStress!.value - 12.48602775854436e6) < 1e-6);
  const old = pick("A", 12.002, 4.876);
  assert.equal(old.nominalPassed, true);
  assert.equal(old.passed, false);
  assert.ok(old.margins!.displacement < 0 && old.margins!.stress > 0);
  assert.ok(pick("A", 12.838, 5).margins!.displacement < 0);
  assert.ok(pick("A", 13.033, 4.975).margins!.displacement < 0);
  assert.ok(pick("A", 13.034, 4.975).passed);
  assert.ok(pick("B", 12.001, 4.72).margins!.stress < 0);
  assert.ok(pick("B", 12.002, 4.72).passed);
  for (const scenario of ["nominal", "adverse"] as const) {
    const copy = parsePlaygroundModel(api.exportModel(report.runId, winner.id, scenario));
    assert.ok(copy.kind === "beam_1d");
    assert.equal(loadCases(copy.model).length, 3);
    const rows = winner.results.filter(r => r.scenario === scenario);
    assert.equal(copy.model.nodes[2].load_y, rows[0].tipForceN);
    for (const [i, row] of rows.entries()) {
      const sent = jobs.get(row.jobId!)!;
      const applied: Beam1dJobInput = applyLoadCase("beam_1d", copy.model, loadCases(copy.model)[i]);
      assert.deepEqual(applied.nodes, sent.nodes);
      assert.deepEqual(JSON.parse(JSON.stringify(applied.elements)), sent.elements);
    }
  }
  assert.throws(() => api.exportModel(report.runId, winner.id, "typo"), /unavailable/);
  assert.equal(JSON.stringify({ ...original, ...savedLoadCases(original) }), before);
});

test("beam design: a candidate opens on a solved case, not untested working loads", async () => {
  for (const bounds of [undefined, uncertainty()]) {
    const original = beam();
    original.nodes[2].load_y = -97;
    original.nodes[1].moment_z = 0.75;
    original.elements[0].distributed_load_y = -12;
    const before = JSON.stringify({ ...original, ...savedLoadCases(original) });
    const solved: Beam1dJobInput[] = [];
    const api = prepare(async (_, run) => run(async input => {
      solved.push(input as Beam1dJobInput);
      return { jobId: "job-" + solved.length, displacement: 0.0005, stress: 1e6 };
    }), original);
    const { runId } = await api.start({ ...small(), uncertainty: bounds });
    for (const mode of bounds ? ["nominal", "adverse"] : ["nominal"]) {
      const copy = parsePlaygroundModel(api.exportModel(runId, "D1", mode));
      assert.ok(copy.kind === "beam_1d");
      const first = solved[mode === "adverse" ? 3 : 0];
      assert.equal(copy.model.nodes[2].load_y, first.nodes[2].load_y);
      assert.deepEqual(copy.model.nodes, first.nodes);
      assert.deepEqual(JSON.parse(JSON.stringify(copy.model.elements)), first.elements);
      assert.equal(loadCases(copy.model).length, 3);
    }
    assert.equal(JSON.stringify({ ...original, ...savedLoadCases(original) }), before);
  }
});

test("beam envelope: mass ceiling can reverse nominal order; partial failures cannot win", async () => {
  let i = 0;
  const api = prepare(async (_, run) => run(async () => ({
    jobId: "q" + ++i, displacement: i === 6 ? 0.002 : 0.0005, stress: 1e6,
  })));
  const plan = { ...small(), materials: small().materials.slice(0, 1), widthsMm: [4, 8], thicknessesMm: [0.99, 2],
    uncertainty: { widthMm: 0.2, thicknessMm: 0.2, loadPct: 0, modulusPct: [0] } };
  const report = api.report((await api.start(plan)).runId);
  assert.equal(report.nominalFeasibleCount, 4);
  assert.equal(report.feasibleCount, 3);
  assert.deepEqual(report.lightestByNominalMassIds, ["D3"]);
  assert.deepEqual(report.lightestIds, ["D2"]);
  let calls = 0;
  const fail = prepare(async (_, run) => run(async () => {
    if (++calls === 4) throw new Error("adverse job lost");
    return { jobId: String(calls), displacement: 0, stress: 0 };
  }));
  await assert.rejects(fail.start(plan), /adverse job lost/);
  const partial = fail.report(fail.sweep.summary().runId);
  assert.deepEqual(partial.lightestIds, []);
  assert.deepEqual(partial.lightestByNominalMassIds, []);
  assert.equal(partial.nominalFeasibleCount, null);
  assert.equal(partial.outcome, "incomplete");
  assert.throws(() => fail.exportModel(partial.runId, "D1", "adverse"), /unavailable/);
});

test("beam envelope: validate bands before dispatch, preserve sign, require an actual tip-loaded cantilever", () => {
  const api = prepare(async () => assert.fail("must not dispatch invalid bounds"));
  const plan = { ...small(), uncertainty: uncertainty() };
  for (const patch of [{ widthMm: -1 }, { thicknessMm: 0.0001 }, { thicknessMm: 4 }, { widthMm: 13 },
    { widthMm: "0.025" }, { loadPct: 100 }, { modulusPct: [1] }, { modulusPct: [2, 100] },
    { modulusPct: [1, NaN] }, { modulusPct: [0, 0, 0] }, { loadPct: Infinity }, { load: 5 }]) {
    assert.throws(() => api.start({ ...plan, uncertainty: { ...plan.uncertainty, ...patch } }), /beam_design:/);
  }
  assert.throws(() => api.start({ ...plan, uncertainty: null }), /invalid_uncertainty/);
  assert.throws(() => api.start({ ...plan, widthsMm: Array.from({ length: 13 }, (_, i) => 12 + i),
    thicknessesMm: [1, 2, 3, 4, 5] }), /too_many/);
  const zero = { widthMm: 0, thicknessMm: 0, modulusPct: [0, 0], loadPct: 0 };
  assert.deepEqual(api.sweep.plan({ ...plan, uncertainty: zero }).spec, small());
  assert.equal(api.sweep.plan(plan).jobs, 12);
  const model = beam(), entry = loadCases(model)[0];
  entry.conditions[1].load_y = 1;
  assert.equal(planBeamDesigns(model, plan).scenarios[3].tipForceN, 1.1);
  entry.member_loads = [{ id: "span-0", distributed_load_y: 1 }];
  assert.throws(() => planBeamDesigns(model, plan), /tip_load_required/);
  entry.member_loads = [];
  entry.conditions[1].moment_z = 1;
  assert.throws(() => planBeamDesigns(model, plan), /tip_load_required/);
  entry.conditions[1].moment_z = 0;
  entry.conditions[0].fix_rz = false;
  assert.throws(() => planBeamDesigns(model, plan), /tip_load_required/);
  entry.conditions[0].fix_rz = true;
  entry.conditions[1].id = "mid";
  assert.throws(() => planBeamDesigns(model, plan), /tip_load_required/);
  assert.equal(planBeamDesigns(model, small()).jobs, 6);
  assert.equal(api.sweep.summary().runId, null);
});
