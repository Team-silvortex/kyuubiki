import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Beam1dJobInput } from "../../src/lib/api/fem-1d.ts";
import { missionSample, runBeamMission, type MissionProgress } from "../../src/lib/workbench/beam-mission-run.ts";
import { settleBeamRecord } from "../../src/lib/scripting/beam-mission-port.ts";
import { exportWinner, studyReadout } from "../../src/app/research/beam/report.ts";
import { governingJob, verifyGoverningJob } from "../../src/components/workbench/model/beam-mission-receipt.ts";
import { parsePlaygroundModel } from "../../src/lib/models/model-import.ts";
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

function setup() {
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
    return runBeamMission({ model, rounds, signal: controller.signal, withSolver, decide, observe: p => progress.push(p) });
  };
  return { run, model, controller, progress, inputs };
}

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
