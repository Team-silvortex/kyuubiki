import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { testPeer } from "../../../tests/integration/fixtures/macos-hub-study/peer.mjs";
import { startGuidedSession } from "../ui/hub-guided-beam.js";
import { createBeamAdvisor } from "../ui/hub-beam-advisor.js";
import { startResearchSession } from "../ui/hub-research-session.js";
import { beamApprovalActive, beamMission, guidedBeam, guidedBeamDecision, guidedBeamMessages } from "../ui/shared/beam-mission.js";

// mm, N, MPa. With b=12 mm the moment of inertia in mm^4 is h^3.
const reading = (fy = -3, h = 4) => ({
  tipMm: fy * 200 ** 3 / (3 * 69000 * h ** 3), peakStressMPa: Math.abs(fy) * 100 / h ** 2,
});

test("every approved load has one acceptable 0.1 mm depth, not just any passing size", () => {
  for (const [force, best] of [[-2, 4.3], [-3, 4.9], [-5, 5.8]]) {
    const first = reading(force);
    for (let n = 40; n <= 70; n++) {
      const depth_mm = n / 10;
      const decide = () => guidedBeamDecision(JSON.stringify({ depth_mm }), first, force);
      if (best === depth_mm) assert.deepEqual(decide(), { depth_mm });
      else assert.throws(decide, /invalid_proposal/);
    }
    assert.throws(() => guidedBeamMessages(first, force === -2 ? -3 : -2), /reading_mismatch/);
  }
  const reply = content => guidedBeamDecision(content, reading(), -3);
  for (const bad of ['{"depth_mm":4.9,"run":true}', '{"depth_mm":"4.9"}', '{"depth_mm":4.91}',
    '{"depth_mm":1e400}', '{"depth_mm":5}', '4.9', 'null', '[]', 'x'.repeat(257)]) {
    assert.throws(() => reply(bad), /invalid_proposal/);
  }
  assert.throws(() => guidedBeamMessages(reading(), -4), /invalid_load/);
  assert.throws(() => guidedBeamMessages({ ...reading(), tipMm: NaN }, -3), /reading_mismatch/);
  assert.throws(() => guidedBeamMessages({ ...reading(), project: "private" }, -3), /invalid_proposal/);
});

test("an editor grant authorizes exactly one typed request after a verified V1", async () => {
  for (const protocol of ["chat", "responses", "ollama"]) {
    const calls = [], usage = [];
    const advise = createBeamAdvisor({
      editor: true, connection: { protocol }, goal: "not part of this grant", forceN: -3, rounds: 1,
      signal: new AbortController().signal, isCurrent: () => true, record: row => usage.push(row),
      async request({ messages, responseSchema, onResponse, onUsage }) {
        calls.push(messages);
        assert.deepEqual(responseSchema.required, ["depth_mm"]);
        assert.equal(responseSchema.additionalProperties, false);
        onResponse(200);
        onUsage({ input: 80, output: 10 });
        return '{"depth_mm":4.9}';
      },
    });
    await assert.rejects(advise({ round: 1, feedback: reading(-2) }), /reading_mismatch/);
    await assert.rejects(advise({ round: 2, feedback: reading() }), /scope/);
    assert.equal(calls.length, 0);
    assert.deepEqual(await advise({ round: 1, feedback: reading() }), { depth_mm: 4.9 });
    await assert.rejects(advise({ round: 1, feedback: reading() }), /scope/);
    assert.equal(calls.length, 1);
    assert.doesNotMatch(JSON.stringify(calls), /not part|project|job_id|worker_id/);
    assert.equal(usage.length, 1);
    assert.equal(usage[0].status, 200);
    assert.deepEqual(usage[0].tokens, { input: 80, output: 10 });
  }
});

function channel(t, decide, batch = false, { verifiedVersions = true, verifyWinner, onPause, usage = [], approvedAt = Date.now() } = {}) {
  const before = globalThis.window;
  const win = globalThis.window = new EventTarget();
  const controller = new AbortController();
  let peer, grant;
  const frame = { contentWindow: { postMessage(data, origin, ports) {
    assert.equal(origin, "http://127.0.0.1:3000");
    if (data.operation === "begin") {
      grant = data;
      if (!batch) assert.equal(data.observePause, onPause ? true : undefined);
      peer = ports[0];
    }
  } } };
  t.after(() => {
    controller.abort();
    peer?.close();
    if (before) globalThis.window = before;
    else delete globalThis.window;
  });
  const start = batch ? startResearchSession : startGuidedSession;
  const end = start({ frame: testPeer(frame), language: "zh", forceN: -3, rounds: 1, signal: controller.signal,
    current: () => true, decide, progress() {}, onPause, usage, approvedAt });
  const ready = { type: (batch ? beamMission : guidedBeam).protocol, operation: "ready", verifiedVersions, verifyWinner };
  const send = (source, origin) => win.dispatchEvent(Object.assign(new Event("message"), { data: ready, source, origin }));
  send({}, "http://127.0.0.1:3000");
  send(frame.contentWindow, "https://example.invalid");
  assert.equal(peer, undefined);
  send(frame.contentWindow, "http://127.0.0.1:3000");
  return { peer, end, controller, grant };
}

function proof(v = 1) {
  const depthMm = v === 1 ? 4 : 4.9;
  return { projectId: "p", modelId: "m", versionId: "v" + v, jobId: "job" + v, depthMm,
    strainEnergyJ: -3 * reading(-3, depthMm).tipMm / 2000 };
}

function firstSolve(peer, beforeAdvice) {
  const decision = guidedBeam.stages.indexOf("decision");
  for (let index = 0; index <= decision; index++) {
    peer.postMessage({ type: "step", index, phase: "working" });
    if (index < decision) peer.postMessage({ type: "step", index, phase: "confirmed",
      reading: guidedBeam.stages[index] === "result" ? reading() : undefined,
      proof: guidedBeam.stages[index] === "result" ? proof() : undefined });
  }
  beforeAdvice?.();
  peer.postMessage({ type: "decide" });
}

test("pause is observation only, not permission to advance or ask for a model", { timeout: 4000 }, async t => {
  for (const reason of ["duplicate", "bad-value", "unsolicited", "next-step", "model"]) {
    await t.test(reason, async c => {
      const pauses = [];
      let calls = 0;
      const onPause = reason === "unsolicited" ? undefined : value => pauses.push(value);
      const { peer, end } = channel(c, () => ++calls, false, { onPause });
      const pause = () => peer.postMessage({ type: "pause", paused: true });
      if (reason === "model") firstSolve(peer, pause);
      else if (reason === "bad-value") peer.postMessage({ type: "pause", paused: "false" });
      else {
        peer.postMessage({ type: "step", index: 0, phase: "working" });
        pause();
        peer.postMessage({ type: "step", index: 0, phase: "confirmed" });
        if (reason === "duplicate") pause();
        if (reason === "next-step") peer.postMessage({ type: "step", index: 1, phase: "working" });
      }
      const outcome = await end;
      assert.equal(outcome.phase, "failed");
      assert.equal(outcome.jobs, reason === "model" ? 1 : 0);
      assert.deepEqual(pauses, ["unsolicited", "bad-value"].includes(reason) ? [] : [true]);
      assert.equal(calls, 0);
    });
  }
});

test("revealing the editor clears only the visibility hold, never a person's pause", { timeout: 4000 }, async t => {
  const states = [], now = Date.now();
  let calls = 0;
  const { peer, end } = channel(t, () => ++calls, false, {
    onPause: (held, expires, waiting) => states.push({ held, expires, waiting }),
  });
  for (const [paused, hidden] of [[false, true], [true, true], [true, false]]) {
    peer.postMessage({ type: "pause", paused, hidden });
  }
  // Claiming the next step without a resume must terminate the grant.
  peer.postMessage({ type: "step", index: 0, phase: "working" });
  const outcome = await end;
  assert.equal(outcome.phase, "failed");
  assert.equal(outcome.jobs, 0);
  assert.equal(calls, 0);
  assert.deepEqual(states.map(s => [s.held, s.waiting]), [[true, true], [true, false], [true, false]]);
  assert.ok(states.every(s => s.expires === states[0].expires && s.expires >= now + beamMission.lifetimeMs));
});

test("a hide/reveal cycle can resume observation but does not renew the lease", { timeout: 4000 }, async t => {
  const states = [];
  const { peer, end } = channel(t, () => assert.fail(), false, {
    onPause: (held, expires, waiting) => states.push({ held, expires, waiting }),
  });
  for (const hidden of [true, false]) peer.postMessage({ type: "pause", paused: false, hidden });
  peer.postMessage({ type: "step", index: 0, phase: "working" });
  peer.postMessage({ type: "step", index: 0, phase: "confirmed" });
  peer.postMessage({ type: "manual" });
  assert.equal((await end).phase, "stopped");
  assert.deepEqual(states.map(s => [s.held, s.waiting]), [[true, true], [false, false]]);
  assert.equal(states[0].expires, states[1].expires);
});

test("an older reader cannot start a versioned guided study", async t => {
  const { peer, end } = channel(t, () => assert.fail(), false, { verifiedVersions: false });
  assert.equal(peer, undefined);
  assert.equal((await end).reason, "disconnected");
});

test("the last millisecond of approval is shared; invalid and future times are not grants", () => {
  const now = 2_000_000;
  assert.ok(beamApprovalActive(now - beamMission.lifetimeMs + 1, now));
  for (const time of [null, NaN, "2000000", now + 1, now - beamMission.lifetimeMs, undefined, 1999999.5]) {
    assert.ok(!beamApprovalActive(time, now));
  }
});

for (const batch of [false, true]) {
  test((batch ? "scan" : "editor") + " cannot restart the approval clock at connection", { timeout: 3000 }, async t => {
    const now = Date.now();
    let time = now;
    t.mock.method(Date, "now", () => time);
    const approvedAt = now - beamMission.lifetimeMs + 1000;
    const { peer, end, grant } = channel(t, () => assert.fail("late plan"), batch, { verifyWinner: true, approvedAt });
    time += 1000;
    peer.postMessage({ type: "pong" });
    const outcome = await end;
    assert.equal(grant.approvedAt, approvedAt);
    assert.deepEqual([outcome.phase, outcome.reason, outcome.jobs], ["failed", "expired", 0]);
  });

  test((batch ? "scan" : "editor") + " distinguishes an expired approval from a missing pulse", async t => {
    for (const [gap, reason] of [[46_000, "disconnected"], [beamMission.lifetimeMs + 1, "expired"]]) {
      await t.test(reason, { timeout: 2500 }, async sub => {
        const start = Date.now();
        sub.mock.method(Date, "now", () => start);
        const { peer, end } = channel(sub, () => assert.fail("must not plan"), batch, { verifyWinner: true });
        const settled = once(peer, "message");
        Date.now.mock.mockImplementation(() => start + gap);
        peer.postMessage({ type: "pong" });
        const outcome = await end;
        assert.deepEqual([outcome.phase, outcome.reason, outcome.jobs, outcome.documents],
          ["failed", reason, 0, undefined]);
        const [message] = await settled;
        if (batch) assert.equal(message.type, "stop");
        else assert.deepEqual(message, { type: "settled", phase: "failed",
          ...(reason === "expired" && { expired: true }) });
      });
    }
  });
}

async function completed(t, changed) {
  const usage = [{ round: 1, ms: 822, status: 200, tokens: { input: 120, output: 12 },
    requestId: "not-for-print", detail: "private-provider-text" }];
  const { peer, end } = channel(t, () => ({ depth_mm: 4.9 }), false, { usage });
  const response = once(peer, "message");
  firstSolve(peer);
  assert.equal((await response)[0].type, "choice");
  const decision = guidedBeam.stages.indexOf("decision");
  for (let index = decision; index < guidedBeam.stages.length; ++index) {
    if (index > decision) peer.postMessage({ type: "step", index, phase: "working" });
    const result = guidedBeam.stages[index] === "result";
    peer.postMessage({ type: "step", index, phase: "confirmed",
      reading: result ? reading(-3, 4.9) : undefined, proof: result ? { ...proof(2), ...changed } : undefined });
  }
  peer.postMessage({ type: "end", phase: "done" });
  return end;
}

test("only two distinct verified checkpoints produce a printable editor record", { timeout: 5000 }, async t => {
  const outcome = await completed(t);
  assert.equal(outcome.phase, "done");
  const report = JSON.parse(outcome.documents.report);
  assert.equal(report.format, guidedBeam.protocol);
  assert.equal(report.jobGroup, "p");
  assert.deepEqual(report.versions.map(row => row.jobId), ["job1", "job2"]);
  assert.equal(report.versions[1].depthMm, 4.9);
  assert.equal(report.modelCalls[0].tokens.output, 12);
  assert.doesNotMatch(outcome.documents.report, /private-provider-text|not-for-print/);
  assert.equal(outcome.documents.design, undefined);
  for (const changed of [{ projectId: "another" }, { modelId: "q" }, { jobId: "job1" },
    { versionId: "v1" }, { versionId: "" }, { strainEnergyJ: 0.02 }, { strainEnergyJ: NaN },
    { depthMm: 4 }, { misleading: "unrecognized" }]) {
    await t.test(Object.keys(changed)[0] + "=" + Object.values(changed)[0], async sub => {
      const rejected = await completed(sub, changed);
      assert.equal(rejected.phase, "failed");
      assert.equal(rejected.documents, undefined);
    });
  }
});

test("a batch editor without automatic job verification stops before any model call", async t => {
  let calls = 0;
  const { peer, end } = channel(t, () => calls++, true);
  assert.equal(peer, undefined);
  assert.equal((await end).phase, "failed");
  assert.equal(calls, 0);
});

test("the editor cannot request advice out of sequence or declare an early success", async t => {
  let calls = 0;
  for (const data of [{ type: "decide" }, { type: "end", phase: "done" },
    { type: "step", index: 1, phase: "working" }]) {
    await t.test(data.type, async c => {
      const { peer, end } = channel(c, () => calls++);
      peer.postMessage(data);
      const outcome = await end;
      assert.equal(outcome.phase, "failed");
      assert.equal(outcome.feasible, false);
    });
  }
  assert.equal(calls, 0);
});

test("manual control during model latency retires a late decision and cannot commit V2", { timeout: 3000 }, async t => {
  let finish, called;
  const model = new Promise(resolve => { finish = resolve; });
  const dispatched = new Promise(resolve => { called = resolve; });
  const { peer, end } = channel(t, ({ round, feedback }) => {
    called({ round, feedback });
    return model;
  });
  const response = once(peer, "message");
  firstSolve(peer);
  assert.deepEqual(await dispatched, { round: 1, feedback: reading() });
  peer.postMessage({ type: "manual" });
  const outcome = await end;
  finish({ depth_mm: 4.9 });
  assert.equal(outcome.phase, "stopped");
  assert.equal(outcome.jobs, 1);
  assert.equal(outcome.feasible, false);
  assert.equal(outcome.documents, undefined);
  assert.deepEqual((await response)[0], { type: "settled", phase: "stopped" });
});
