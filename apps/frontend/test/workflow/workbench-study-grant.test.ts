import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { beamMission, guidedBeam } from "../../../desktop-shared/src/beam-mission.ts";
import { mountBeamMission } from "../../src/lib/scripting/beam-mission-port.ts";
import { observeStudyWrites } from "../../src/lib/scripting/editor-study-port.ts";
import { mountGuidedBeam } from "../../src/lib/scripting/guided-beam-port.ts";

test("late editor receipts settle only the write they came from, never a solve or an unknown outcome", async () => {
  const observed: string[] = [];
  let reply: unknown;
  let calls = 0;
  const gui = observeStudyWrites({
    surface: "workbench", state: () => null,
    async invoke() { calls++; if (reply instanceof Error) throw reply; return reply; },
  }, kind => observed.push(kind));
  const save = { ok: true, action: "model/save", contextChanged: true };
  for (reply of [null, save, { ...save, ok: false, modelId: "m" },
    { ...save, action: "model/saveAs", modelId: "m" },
    { ...save, modelId: " " }, { ...save, versionId: "wrong-kind" }]) {
    assert.equal(await gui.invoke("model/save"), reply);
  }
  reply = { ...save, versionId: "v1" };
  await gui.invoke("model/save", { expected_version_id: "v1" });
  reply = { ok: true, action: "job/run", jobId: "j" };
  await gui.invoke("job/run");
  reply = Error("receipt missing");
  await assert.rejects(gui.invoke("model/save"), /receipt missing/);
  assert.deepEqual(observed, []);
  reply = { ok: true, action: "project/create", projectId: "p", contextChanged: true };
  await gui.invoke("project/create");
  reply = { ...save, modelId: "m" };
  await gui.invoke("model/save");
  reply = { ...save, versionId: "v2" };
  await gui.invoke("model/save", { expected_version_id: "v1" });
  assert.deepEqual(observed, ["project", "save", "save"]);
  assert.equal(calls, 12, "the observer must never re-dispatch a write");
});

const sample = JSON.parse(readFileSync(new URL("../../public/models/cantilever-load-sweep.json", import.meta.url), "utf8"));
const origin = "tauri://localhost";

function fixture(guided: boolean) {
  const protocol = guided ? guidedBeam.protocol : beamMission.protocol;
  const messages: unknown[] = [];
  const replies: unknown[] = [];
  const postMessage = (msg: unknown) => messages.push(msg);
  const port = { postMessage, close() {} };
  const parent = { postMessage(msg: unknown, target: string) { replies.push([msg, target]); } };
  const host = Object.assign(new EventTarget(), {
    parent, document: new EventTarget(), clearInterval, setInterval,
    location: { origin: "http://127.0.0.1:3000", pathname: beamMission.path,
      search: guidedBeam.path.slice(beamMission.path.length) + "&desktopLanguage=en" },
  });
  const win = host as unknown as Window;
  let checks = 0;
  const unexpected = (): never => assert.fail("no new editor or solver grant");
  const dispose = guided ? mountGuidedBeam(win, {
    open: unexpected, editor: unexpected, render() {}, revealInspector: unexpected, invalidateSelection: unexpected,
  })!.dispose : mountBeamMission(win, {
    sample, solver: unexpected, readWinner: unexpected, render() {}, studyReadout: unexpected, exportWinner: unexpected,
    async check() { ++checks; throw Error("deliberately offline"); },
  });
  function send(operation: string, extra = {}, options = {}) {
    const data = { type: protocol, operation, rounds: 1, ...extra };
    host.dispatchEvent(Object.assign(new Event("message"), {
      source: parent, origin, data, ports: operation === "probe" ? [] : [port], ...options,
    }));
  }
  return { host, port, messages, replies, send, dispose, checks: () => checks };
}

for (const guided of [false, true]) {
  test((guided ? "editor" : "scan") + " frame: only its desktop parent can grant one private port", () => {
    const f = fixture(guided);
    try {
      f.send("probe", {}, { source: {} });
      f.send("probe", {}, { origin: "https://other.invalid" });
      f.send("probe", { type: guided ? beamMission.protocol : guidedBeam.protocol });
      assert.deepEqual(f.replies, []);
      f.send("probe");
      const ready = guided ? { type: guidedBeam.protocol, verifiedVersions: true } :
        { type: beamMission.protocol, verifyWinner: true, compactReview: true };
      assert.deepEqual(f.replies, [[{ operation: "ready", ...ready }, origin]]);
      f.send("begin", {}, { ports: [f.port, f.port] });
      f.send("begin", { approvedAt: Date.now() - beamMission.lifetimeMs });
      f.send("probe");
      f.send("begin", { approvedAt: Date.now(), forceN: -3 });
      assert.equal(getEventListeners(f.host, "message").length, 0);
      assert.equal(f.replies.length, 1);
      assert.deepEqual(f.messages, [{ type: "leaving" }]);
      assert.equal(f.checks(), 0);
    } finally { f.dispose(); }
  });
}

for (const guided of [false, true]) {
  test((guided ? "editor" : "scan") + " frame never treats receipt as approval", async () => {
    for (const options of [{}, { compactReview: false }, { stratified: false }, { approvedAt: undefined },
      { approvedAt: null }, { approvedAt: "invalid" }, { approvedAt: Date.now() + 60_000 }]) {
      const f = fixture(guided);
      try {
        f.send("begin", { forceN: -3, ...options });
        await Promise.resolve();
        assert.equal(f.checks(), 0);
        assert.equal(getEventListeners(f.host, "message").length, 0);
        assert.deepEqual(f.messages, [{ type: "leaving" }]);
      } finally { f.dispose(); }
    }
  });
}

test("an approved scan reaches runtime preflight exactly once", async () => {
  const f = fixture(false);
  try {
    const grant = { approvedAt: Date.now(), stratified: false, compactReview: false };
    f.send("begin", grant);
    f.send("begin", grant);
    await Promise.resolve();
    assert.equal(f.checks(), 1);
    assert.deepEqual(f.messages, [{ type: "end", phase: "failed", reason: "runtime", jobs: 0 }]);
  } finally { f.dispose(); }
});
