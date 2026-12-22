import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Beam1dJobInput } from "../../src/lib/api/fem-1d.ts";
import {
  confirmBeamRecommendation, missionSample, runBeamMission, settleBeamRecord, type MissionProgress,
} from "../../src/lib/workbench/beam-mission-run.ts";
import { exportWinner, studyReadout } from "../../src/app/research/beam/report.ts";
import { governingJob, verifyGoverningJob } from "../../src/lib/workbench/beam-mission-receipt.ts";
import { parsePlaygroundModel, ReportInsteadOfModel } from "../../src/lib/models/model-import.ts";
import { reportImportHint } from "../../src/components/workbench/library/model-import-copy.ts";
import { applyLoadCase, loadCases } from "../../src/lib/workbench/load-cases.ts";
import { planBeamDesigns } from "../../src/lib/workbench/beam-design-plan.ts";
import { beamPilotPlan } from "../../src/lib/workbench/beam-pilot.ts";
import type { CaseResult, WithCaseSolver } from "../../src/lib/workbench/load-case-series.ts";

const sample = JSON.parse(readFileSync(new URL("../../public/models/cantilever-load-sweep.json", import.meta.url), "utf8"));
const point = (width_um: number, thickness_um: number) => ({ width_um, thickness_um });
const grid = (b: number, h: number) => ({
  a: point(b, h), b: point(b + 10, h), inside: point(b + 10, h - 25), control: point(b, h - 25),
});
const first = grid(12839, 5000), second = grid(18000, 5000);
const oracle = (id: number, m: Beam1dJobInput): CaseResult => {
  const { youngs_modulus: E, moment_of_inertia: I, section_modulus: W } = m.elements[1];
  const M = -m.nodes[2].load_y / 5;
  return { jobId: "job-" + id, workerId: "worker-" + id % 2, displacement: M / (75 * E * I), stress: M / W };
};

function setup(compactReview = false) {
  const model = missionSample(sample);
  const controller = new AbortController();
  const progress: MissionProgress[] = [];
  const inputs: Beam1dJobInput[] = [];
  const run = (decide: Parameters<typeof runBeamMission>[0]["decide"], rounds = 3,
    solve: (id: number, input: Beam1dJobInput) => Promise<CaseResult> = async (...args) => oracle(...args)) => {
    const withSolver: WithCaseSolver = (_, work) => work(async m => {
      const input = m as Beam1dJobInput;
      return solve(inputs.push(input), input);
    });
    return runBeamMission({ model, rounds, compactReview, signal: controller.signal, withSolver, decide, observe: p => progress.push(p) });
  };
  return { run, model, controller, progress, inputs };
}

test("study: a compact review is a strategy, not accepted geometry or an analytical result", async () => {
  const { run, inputs } = setup(true);
  const record = await run(async round => round === 1 ? second : { probe: round === 2 ? "boundary" : "reserve" });
  assert.equal(record.progress.phase, "done");
  assert.deepEqual(record.batches.map(b => b.probe), [undefined, "boundary", "reserve"]);
  assert.equal(record.batches[1].points.a.width_um, 12839);
  assert.equal(record.batches[1].points.control.width_um, 12838);
  assert.equal(record.batches[1].points.inside.width_um, 13034);
  assert.equal(record.winners[0].round, 2);
  assert.ok(Math.abs(record.winners[0].massG - 34.906464) < 1e-8);
  const checked = record.batches.flatMap(b => b.report.designs.map(d => [d.material.name, d.widthMm, d.thicknessMm].join("/")));
  assert.equal(new Set(checked).size, checked.length);
  assert.equal(inputs.length, 6 * checked.length);
  assert.equal(record.progress.jobs, inputs.length);
  assert.ok(studyReadout(record, "en").notes.some(n => n.includes("95%")));
});

test("study: a 95% target compares tested designs and identifies whether the model requested a reserve grid", async () => {
  const review = (record: Awaited<ReturnType<typeof runBeamMission>>) =>
    studyReadout(record, "en").notes.find(n => n.includes("≤ 95%"));
  const complete = await setup(true).run(async n => n === 1 ? second : { probe: n === 2 ? "boundary" : "reserve" });
  const note = review(complete)!;
  assert.match(note, /reserve grid tested/);
  assert.match(note, /3 · D9 · A · 13.513 × 5 mm/);
  assert.match(note, /36.735363 g .*\+1.828899 g/);
  assert.match(note, /0.949984 mm .*11.862 MPa/);
  assert.equal(complete.winners[0].widthMm, 12.839);
  assert.equal(complete.winners[0].round, 2);
  const early = await setup(true).run(async n => n === 1 ? second : { probe: "finish" });
  assert.match(review(early)!, /existing trials only/);
  assert.doesNotMatch(review(early)!, /13.513|36.735363/);
  const boundary = await setup(true).run(async n => n === 1 ? first : { probe: "finish" });
  assert.match(review(boundary)!, /B · 12.839 × 4.975 mm/);
  const stressBound = await setup(true).run(async n => n === 1 ? grid(12025, 4720) : { probe: "finish" });
  assert.equal(stressBound.winners[0].material, "B");
  assert.ok(stressBound.winners[0].stressMPa > 14.25 && stressBound.winners[0].displacementMm < 0.95);
  assert.match(review(stressBound)!, /None of the tested designs passed/);
  const failed = await setup(true).run(async n => n === 1 ? second : {});
  assert.equal(review(failed), undefined);
  assert.equal(review(await setup().run(async () => second, 1)), undefined);
});

test("study: compact reviews cannot supply raw dimensions, repeat or upgrade a failed review to a winner", async () => {
  for (const choice of [{ probe: "boundary", points: first }, second, { probe: "unknown" }, { finish: true }, null]) {
    const { run, inputs } = setup(true);
    const record = await run(async round => round === 1 ? first : choice);
    assert.equal(record.progress.reason, "proposal");
    assert.equal(inputs.length, 48);
    assert.deepEqual(record.winners, []);
  }
  const { run } = setup(true);
  const repeated = await run(async n => n === 1 ? first : { probe: "boundary" });
  assert.equal(repeated.progress.phase, "failed");
  assert.equal(repeated.batches.length, 2);
  assert.deepEqual(repeated.winners, []);
  const finish = await setup(true).run(async n => n === 1 ? first : { probe: "finish" });
  assert.equal(finish.progress.reason, "finish");
  assert.equal(finish.progress.jobs, 48);
  assert.equal(finish.untestedLighterGrid, undefined);
  const early = await setup(true).run(async n => n === 1 ? second : { probe: "finish" });
  assert.equal(early.untestedLighterGrid, true);
  assert.ok(studyReadout(early, "en").notes.some(n => n.includes("untested")));
  assert.equal(early.progress.jobs, 48);
  assert.ok(early.winners[0].widthMm >= 18);
});

test("study: re-read a winner from its own batch, not the last job or an unrelated stored result", async () => {
  const { run, inputs } = setup();
  const record = await run(async n => n === 1 ? first : second, 2);
  const ref = governingJob(record);
  assert.ok(Number(ref.jobId.slice(4)) <= 48);
  const input = inputs[Number(ref.jobId.slice(4)) - 1];
  const reply = {
    job: { job_id: ref.jobId, project_id: record.jobGroup, worker_id: ref.workerId, progress: 1, status: "completed", has_result: true },
    result: { input, nodes: input.nodes.map((n, i) => ({ ...n, uy: i === 2 ? -ref.displacement : 0 })),
      elements: input.elements, max_displacement: ref.displacement, max_stress: ref.stress },
  };
  const read = (r: typeof reply) => verifyGoverningJob(record, sample, r as unknown as Parameters<typeof verifyGoverningJob>[2]);
  const data = read(reply);
  assert.equal(data.forceN, -3.3);
  assert.equal(data.tipMm, -record.winners[0].displacementMm);
  assert.equal(data.stressMPa, record.winners[0].stressMPa);
  assert.ok(studyReadout(record, "en").facts.some(([, value]) => value === ref.jobId));
  const confirmed = await confirmBeamRecommendation(record, async () => read(reply), () => true);
  assert.deepEqual(confirmed.savedJob, data);
  assert.equal(confirmed.batches.length, 2);
  assert.deepEqual(confirmed.batches.map(b => b.points), [first, second]);
  const printed = studyReadout(confirmed, "en");
  assert.equal(printed.facts.length, 10);
  assert.equal(printed.notes.filter(n => n.startsWith("AI")).length, 2);
  assert.ok(printed.facts.some(([, value]) => value.includes("Uy = -") && value.includes("mm⁴")));
  const missing = await confirmBeamRecommendation(record, async () => { throw Error("transport"); }, () => true);
  assert.equal(missing.progress.reason, "unconfirmed");
  assert.equal(missing.progress.jobs, 96);
  assert.equal(missing.savedJob, undefined);
  assert.deepEqual(missing.winners, []);
  let live = true;
  const stopped = await confirmBeamRecommendation(record, async () => {
    live = false;
    return read(reply);
  }, () => live);
  assert.equal(stopped.progress.phase, "stopped");
  assert.deepEqual(stopped.winners, []);
  assert.equal(stopped.savedJob, undefined);
  assert.equal(stopped.progress.jobs, 96);
  assert.equal(settleBeamRecord(confirmed, undefined, false).savedJob, undefined);
  for (const delta of [{ worker_id: "other" }, { project_id: "other" }, { job_id: "other" }, { status: "running" },
    { has_result: false }, { model_version_id: "other" }]) {
    assert.throws(() => read({ ...reply, job: { ...reply.job, ...delta } }), /receipt_mismatch/);
  }
  const shifted = structuredClone(reply);
  shifted.result.input.nodes[2].load_y = -3;
  assert.throws(() => read(shifted), /result_mismatch/);
  const softer = structuredClone(reply);
  softer.result.input.elements[0].youngs_modulus *= 0.99;
  assert.throws(() => read(softer), /result_mismatch/);
  const flipped = structuredClone(reply);
  flipped.result.nodes[2].uy *= -1;
  assert.throws(() => read(flipped), /receipt_mismatch/);
  const stale = structuredClone(reply);
  stale.result.max_stress *= 1.01;
  assert.throws(() => read(stale), /receipt_mismatch/);
  // A solver can echo the right EI while the summary carries the wrong
  // human-readable dimensions, density or mass. Do not certify such a report.
  for (const field of ["width", "thickness", "modulus", "density", "mass", "nominal", "seeds", "stress-limit"]) {
    const mixed = structuredClone(record);
    const winner = mixed.winners[0];
    const batch = mixed.batches[winner.round - 1];
    const design = batch.report.designs.find(d => d.id === winner.id)!;
    const envelope = design.envelope!;
    if (field === "width") envelope.adverse.widthMm += 0.001;
    if (field === "thickness") envelope.adverse.thicknessMm -= 0.001;
    if (field === "modulus") envelope.adverse.material.modulusGPa = 69;
    if (field === "density") design.material.densityKgM3 += 50;
    if (field === "mass") winner.massG = envelope.maxMassG -= 0.05;
    if (field === "nominal") winner.widthMm = design.widthMm += 0.001;
    if (field === "seeds") batch.points = second;
    if (field === "stress-limit") batch.report.plan.maxStressMPa = 25;
    const checked = await confirmBeamRecommendation(mixed,
      async () => verifyGoverningJob(mixed, sample, reply as unknown as Parameters<typeof verifyGoverningJob>[2]), () => true);
    assert.equal(checked.progress.reason, "mismatch", field);
    assert.equal(checked.savedJob, undefined);
    assert.deepEqual(checked.winners, []);
  }
});

test("study: nominal file and checked adverse result must describe the same load family", async () => {
  const output = await setup().run(async () => first, 1);
  for (const field of ["force", "support", "member-load", "order", "missing", "row", "length", "upper"]) {
    const edited = structuredClone(output);
    const batch = edited.batches[0].report;
    const cases = batch.loadCases;
    const design = batch.designs.find(d => d.id === edited.winners[0].id)!;
    if (field === "force") cases[1].conditions.find(c => c.id === "tip")!.load_y = -2.2;
    if (field === "support") cases[2].conditions.find(c => c.id === "clamp")!.fix_rz = false;
    if (field === "member-load") cases[0].member_loads = [{ id: "span-0", distributed_load_y: -1 }];
    if (field === "order") batch.loadCases = [...cases].reverse();
    if (field === "missing") cases[1].missing = 1;
    if (field === "row") design.results[1].tipForceN = -2.2;
    if (field === "length") batch.lengthMm = 201;
    if (field === "upper") design.envelope!.upperWidthMm += 0.001;
    assert.throws(() => exportWinner(edited, sample), /receipt_mismatch/, field);
  }
});

test("study: verified observations drive the next decision; a later heavier grid cannot erase the winner", async () => {
  const { run, inputs, progress } = setup();
  const calls: unknown[] = [];
  const output = await run(async (n, feedback) => {
    calls.push(feedback);
    return n === 1 ? first : n === 2 ? second : { finish: true };
  });
  assert.equal(output.progress.phase, "done");
  assert.equal(output.progress.reason, "finish");
  assert.equal(output.progress.jobs, 96);
  assert.equal(output.progress.completed, 48);
  assert.equal(output.batches.length, 2);
  assert.equal(calls.length, 3);
  assert.equal(calls[0], undefined);
  assert.equal((calls[1] as number[][]).length, 8);
  assert.deepEqual((calls[1] as number[][]).map(x => x.slice(0, 3)).sort(),
    [0, 1].flatMap(m => [12839, 12849].flatMap(b => [4975, 5000].map(h => [m, b, h]))).sort());
  assert.doesNotMatch(JSON.stringify(calls), /job-|worker-/);
  assert.deepEqual(output.progress.workers, { "worker-0": 48, "worker-1": 48 });
  assert.equal(output.winners.length, 1);
  const best = output.winners[0];
  assert.equal(best.round, 1);
  assert.equal(best.material, "A");
  assert.ok(Math.abs(best.massG - 34.906464) < 1e-7);
  assert.ok(best.displacementMm <= 1 && best.stressMPa <= 15);
  assert.equal(inputs.length, 96);
  assert.equal(Math.max(...progress.map(p => p.active)), 4);
  assert.ok(progress.some(p => p.phase === "solving" && p.round === 2 && p.completed > 0));
  assert.equal(progress.find(p => p.phase === "solving" && p.round === 2)?.latest, undefined);
});

test("study: live dimensions follow verified jobs, including an out-of-order adverse load", async () => {
  const { run, progress } = setup();
  let resume!: () => void;
  const hold = new Promise<void>(resolve => { resume = resolve; });
  const output = await run(async () => first, 1, async (id, input) => {
    if (id === 1) await hold;
    if (id === 5) resume();
    // Deliver each callback on a separate event-loop turn (like network replies).
    // Synchronous completions may legitimately collapse into one progress frame.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    return oracle(id, input);
  });
  assert.equal(output.progress.phase, "done");
  const samples = new Map(progress.filter(p => p.latest).map(p => [p.jobs, p.latest!]));
  assert.equal(samples.size, 48);
  const cases = new Set<string>();
  for (const latest of samples.values()) {
    const { widthMm, thicknessMm, material, adverse, forceN, stressMPa, id } = latest;
    const design = output.batches[0].report.designs.find(d => d.id === id)!;
    assert.equal(material, design.material.name);
    assert.equal(widthMm, Math.round(design.widthMm * 1000 - (adverse ? 25 : 0)) / 1000);
    assert.equal(thicknessMm, Math.round(design.thicknessMm * 1000 - (adverse ? 25 : 0)) / 1000);
    assert.ok(Math.abs(1200 * forceN / (widthMm * thicknessMm ** 2) - stressMPa) < 1e-8);
    cases.add([id, adverse, forceN].join("/"));
  }
  assert.equal(cases.size, 48);
  assert.ok(samples.get(1)!.forceN > 1);
});

test("study: a fixed 4695 µm adverse section has one binary64 inertia across browsers", () => {
  const plan = beamPilotPlan({ ...grid(12000, 4720), inside: point(12025, 4695) });
  const { designs } = planBeamDesigns(missionSample(sample), plan);
  const design = designs.find(d => d.widthMm === 12 && d.thicknessMm === 4.72)!;
  assert.equal(design.envelope!.adverse.thicknessMm, 4.695);
  assert.equal(design.envelope!.adverse.inertiaM4, 1.0327639403671876e-10);
  assert.equal(design.envelope!.adverse.sectionModulusM3, 4.399420406250001e-8);
});

test("study: report JSON cannot become an untyped bar or promise an unavailable nominal file", () => {
  const bar = { length: 1, area: 0.0001, elements: 2, youngs_modulus_gpa: 69 };
  assert.equal(parsePlaygroundModel(JSON.stringify(bar)).kind, "axial_bar_1d");
  const mission = { format: "kyuubiki.beam-mission/v1", winners: [{ id: "D1" }], progress: { phase: "done" } };
  const wrong = (data: object, expected: boolean) => {
    assert.throws(() => parsePlaygroundModel(JSON.stringify({ ...bar, ...data })),
      (err: unknown) => err instanceof ReportInsteadOfModel && err.hasNominalModel === expected);
  };
  wrong(mission, true);
  wrong({ ...mission, winners: [] }, false);
  wrong({ ...mission, progress: { phase: "failed" } }, false);
  for (const kind of ["beam-editor", "load-case-report", "beam-design-sweep", "beam-design-envelope"]) {
    wrong({ ...mission, format: "kyuubiki." + kind + "/v1" }, false);
  }
  assert.match(reportImportHint("en", true), /Hub → Export nominal model/);
  assert.match(reportImportHint("zh", true), /Hub → 导出名义模型/);
  assert.match(reportImportHint("zh-TW", true), /Hub → 匯出標稱模型/);
  assert.match(reportImportHint("pt-BR", true), /Hub → Exportar modelo nominal/);
  assert.doesNotMatch(reportImportHint("en", false), /Hub/);
});

test("study: distinguish the dimensions actually sampled from the number of jobs", async () => {
  const narrow = {
    a: point(12000, 5000), b: point(12000, 3999),
    inside: point(12025, 4000), control: point(12000, 3000),
  };
  const single = await setup().run(async () => narrow, 1);
  assert.equal(single.progress.jobs, 96);
  assert.equal(single.progress.candidates.length, 16);
  assert.ok(studyReadout(single, "en").notes[0].includes(
    "width (n=2): 12 / 12.025 mm · thickness (n=4): 3 / 3.999 / 4 / 5 mm"));
  const more = await setup().run(async n => [narrow, first, second][n - 1]);
  const report = studyReadout(more, "zh");
  assert.ok(report.notes[0].includes("宽度 (n=6): 12 … 18.01 mm · 厚度 (n=5): 3 … 5 mm"));
  assert.ok(report.notes.length <= 10);
  const invalid = await setup().run(async n => n === 1 ? narrow : {});
  assert.ok(!studyReadout(invalid, "en").notes.some(n => n.includes("(n=")));
});

test("study: printable explanation and reimported nominal model match the verified batch", async () => {
  const output = await setup().run(async () => first, 1);
  const best = output.winners[0];
  const reopened = parsePlaygroundModel(exportWinner(output, sample));
  assert.ok(reopened.kind === "beam_1d");
  const cases = loadCases(reopened.model);
  const chosen = output.batches[0].report.designs.find(d => d.id === best.id)!;
  assert.deepEqual(cases.map(c => applyLoadCase("beam_1d", reopened.model, c).nodes[2].load_y), [-1, -2, -3]);
  for (const element of reopened.model.elements) {
    assert.equal(element.youngs_modulus, 69e9);
    assert.equal(element.moment_of_inertia, chosen.inertiaM4);
    assert.equal(element.section_modulus, chosen.sectionModulusM3);
  }
  for (const language of ["en", "zh", "ja", "es"]) {
    const report = studyReadout(output, language);
    assert.ok(report.facts.some(([, value]) => value === "12.839 × 5 mm"));
    assert.ok(report.facts.some(([, value]) => value === "≤ 34.906464 g"));
    assert.ok(report.facts.some(([label, value]) => label.includes("JSON") && value === "69 GPa · -1 / -2 / -3 N"));
    assert.match(report.caution!, /0\.0481/);
  }
});

test("study: even a full solver batch still needs the matching live Hub grant to publish", async () => {
  const result = await setup().run(async () => first, 1);
  const usage = [{ round: 1, ms: 212, tokens: { input: 25, output: 41, note: "private" }, raw: "private" }];
  const ack = { phase: "done", jobs: result.progress.jobs, usage };
  assert.ok(result.winners.length);
  for (const bad of [undefined, { ...ack, phase: "failed" }, { ...ack, jobs: ack.jobs - 1 }]) {
    const denied = settleBeamRecord(result, bad, false);
    assert.equal(denied.progress.phase, "failed");
    assert.equal(denied.winners.length, 0);
  }
  assert.equal(settleBeamRecord(result, ack, true).winners.length, 0);
  const stopped = settleBeamRecord(result, { ...ack, phase: "stopped" }, true);
  assert.equal(stopped.progress.phase, "stopped");
  assert.equal(stopped.winners.length, 0);
  assert.equal(stopped.batches.length, 1);
  const accepted = settleBeamRecord(result, ack, false);
  assert.deepEqual(accepted.winners, result.winners);
  assert.deepEqual(accepted.modelCalls, [{ round: 1, ms: 212, tokens: { input: 25, output: 41 } }]);
});

test("study: stop at budget, skip identical grids and distinguish infeasible from invalid", async () => {
  const one = await setup().run(async () => first, 1);
  assert.equal(one.progress.reason, "budget");
  assert.ok(one.winners.length);
  const repeat = await setup().run(async () => first);
  assert.equal(repeat.progress.reason, "repeated");
  assert.equal(repeat.progress.jobs, 48);
  const thin = await setup().run(async () => grid(12050, 3050), 1);
  assert.equal(thin.progress.phase, "done");
  assert.equal(thin.winners.length, 0);
  for (const bad of [{ finish: true }, {}, { ...first, start: "arbitrary" }, grid(13000, 5100)]) {
    const rejected = await setup().run(async () => bad);
    assert.equal(rejected.progress.reason, "proposal");
    assert.equal(rejected.progress.jobs, 0);
  }
  for (const limit of [0, -1, 4, 1.5, NaN]) await assert.rejects(setup().run(async () => first, limit));
});

test("study: invalid second call, changed sample or late plan cannot dispatch or claim a recommendation", async () => {
  const later = await setup().run(async n => n === 1 ? first : { finish: true, retry: true });
  assert.equal(later.progress.phase, "failed");
  assert.equal(later.progress.jobs, 48);
  assert.deepEqual(later.winners, []);
  const edit = setup();
  const changed = await edit.run(async () => { edit.model.nodes[2].load_y = -4; return first; });
  assert.equal(changed.progress.reason, "sample");
  assert.equal(edit.inputs.length, 0);
  assert.equal(edit.model.nodes[2].load_y, -4);
  assert.equal(sample.nodes[2].load_y, -1);
  const late = setup();
  const discarded = await late.run(async () => { late.controller.abort(); return first; });
  assert.equal(discarded.progress.phase, "stopped");
  assert.equal(late.inputs.length, 0);
});

test("study: stop drains the initial lanes and saves those receipts, without a second model request", async () => {
  const { run, inputs, progress, controller } = setup();
  const result = await run(async n => { assert.equal(n, 1); return first; }, 3, async (i, m) => {
    if (i === 4) controller.abort();
    return oracle(i, m);
  });
  assert.equal(result.progress.phase, "stopped");
  assert.equal(result.progress.jobs, 4);
  assert.equal(inputs.length, 4);
  assert.ok(progress.some(p => p.phase === "draining"));
  assert.equal(result.batches[0].report.completed, 4);
  assert.deepEqual(result.winners, []);
});

test("study: failed or reused receipts stop admission, retaining sibling evidence and withholding ranking", async () => {
  for (const error of ["stress", "displacement", "job", "unknown"]) {
    const { run, inputs } = setup();
    const outcome = await run(async n => n === 1 ? first : second, 2, async (i, m) => {
      const value = oracle(i, m);
      if (i !== 49) return value;
      if (error === "unknown") throw Error("transport");
      if (error === "job") value.jobId = "job-1";
      else value[error as "stress" | "displacement"] *= 1.01;
      return value;
    });
    assert.equal(outcome.progress.reason, error === "unknown" ? "unconfirmed" : "mismatch");
    assert.equal(outcome.progress.phase, "failed");
    assert.equal(inputs.length, 52);
    assert.equal(outcome.progress.jobs, 51);
    assert.equal(outcome.batches[1].report.completed, 3);
    assert.equal(outcome.batches[1].report.outcome, "incomplete");
    assert.deepEqual(outcome.batches[1].report.lightestIds, []);
    assert.deepEqual(outcome.winners, []);
  }
});
