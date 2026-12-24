import assert from "node:assert/strict";
import { getEventListeners, once } from "node:events";
import test from "node:test";
import { testPeer } from "../../../tests/integration/fixtures/macos-hub-study/peer.mjs";
import { startGuidedSession } from "../ui/hub-guided-beam.js";
import { startResearchSession } from "../ui/hub-research-session.js";
import { beamMission, guidedBeam } from "../ui/shared/beam-mission.js";
import { startTrussSession } from "../ui/hub-truss-session.js";
import { trussStudy } from "../ui/shared/truss-study.js";

const brief = { spanMm:600, displacementMm:0.35, stressMPa:35, forcesN:[[0,-150],[40,-110]], calls:3 };
const origin = "http://127.0.0.1:3000";

function fixture(t, start) {
  const prior = globalThis.window;
  const win = globalThis.window = new EventTarget();
  const controller = new AbortController();
  const { signal } = controller;
  const grants = [];
  const frame = { contentWindow: { postMessage(data, target, ports) {
    assert.equal(target, origin);
    if (data.operation === "begin") grants.push(ports[0]);
  } } };
  t.after(() => {
    controller.abort();
    for (const peer of grants) peer.close();
    if (prior) globalThis.window = prior;
    else delete globalThis.window;
  });
  const type = (start === startResearchSession ? beamMission : start === startGuidedSession ? guidedBeam : trussStudy).protocol;
  const ready = () => win.dispatchEvent(Object.assign(new Event("message"), {
    origin, source: frame.contentWindow, data: { type, operation: "ready", verifyWinner: true, verifiedVersions: true },
  }));
  const run = (approval = { approvedAt: Date.now() }) => start({ frame: testPeer(frame), brief, language: "en", rounds: 1, forceN: -3, current: () => true,
    decide: () => assert.fail("No decision was requested"), progress() {}, usage: [], signal, ...approval });
  const idle = () => {
    assert.equal(getEventListeners(win, "message").length, 0);
    assert.equal(getEventListeners(signal, "abort").length, 0);
  };
  return { controller, grants, ready, run, idle, frame, win };
}

for (const [label, start] of [["batch scan", startResearchSession], ["editor", startGuidedSession], ["truss", startTrussSession]]) {
  test(label + ": a missing approval cannot start a fresh grant", async t => {
    const f = fixture(t, start);
    const result = f.run({});
    f.idle();
    assert.equal(f.frame.src, undefined);
    f.ready();
    assert.equal(f.grants.length, 0);
    const outcome = await result;
    assert.deepEqual([outcome.phase, outcome.reason, outcome.jobs], ["failed", "expired", 0]);
    f.idle();
  });

  test(label + ": frame setup failure retires the grant without waiting for the probe timeout", async t => {
    const f = fixture(t, start);
    Object.defineProperty(f.frame, "src", { set() { throw new Error("frame detached"); } });
    const outcome = await f.run();
    assert.deepEqual([outcome.phase, outcome.reason, outcome.jobs], ["failed", "disconnected", 0]);
    f.idle();
    f.ready();
    assert.equal(f.grants.length, 0);
  });

  test(label + ": a transferred port retires the window listener; stopping settles once", { timeout: 3000 }, async t => {
    const f = fixture(t, start);
    const result = f.run();
    f.ready();
    f.ready();
    assert.equal(f.grants.length, 1);
    const listenersAfterGrant = getEventListeners(f.win, "message").length;
    const [peer] = f.grants;
    const stopped = once(peer, "message");
    f.controller.abort();
    assert.deepEqual((await stopped)[0], { type: "stop" });
    const ack = once(peer, "message");
    peer.postMessage(start === startResearchSession ? { type: "end", phase: "stopped", reason: "stopped", jobs: 0 } : { type: "manual" });
    const outcome = await result;
    assert.equal(outcome.phase, "stopped");
    const [message] = await ack;
    assert.equal(message.type, "settled");
    assert.equal(message.phase, "stopped");
    f.idle();
    assert.equal(listenersAfterGrant, 0);
  });

  test(label + ": cancelled before readiness never starts a second session", async t => {
    const f = fixture(t, start);
    const result = f.run();
    f.controller.abort();
    f.ready();
    assert.equal((await result).phase, "stopped");
    assert.deepEqual(f.grants, []);
    f.idle();
  });
}

for (const event of ["manual", "leaving"]) {
  test("truss: cancelled proposal must await the editor's " + event + " receipt", { timeout: 3000 }, async t => {
    const f = fixture(t, startTrussSession);
    let planning;
    const requested = new Promise(resolve => { planning = resolve; });
    const result = f.run({
      approvedAt: Date.now(),
      decide: () => new Promise((_, reject) => {
        f.controller.signal.addEventListener("abort", () => reject(Error("cancelled")), { once: true });
        planning();
      }),
    });
    f.ready();
    const [peer] = f.grants;
    peer.postMessage({ type: "decide" });
    await requested;
    const stopped = once(peer, "message");
    f.controller.abort();
    assert.deepEqual((await stopped)[0], { type: "stop" });
    peer.postMessage({ type: event });
    const {phase, reason, jobs, documents} = await result;
    assert.deepEqual([phase, reason], event === "manual" ? ["stopped", "manual"] : ["failed", "disconnected"]);
    assert.equal(jobs, 0);
    assert.equal(documents, undefined);
    f.idle();
  });
}
