import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { createStudyControl } from "../../src/lib/workbench/study-control.ts";
import { attachStudyHost, type EditorStudyState } from "../../src/lib/scripting/editor-study-host.ts";

function fixture(tick?: (ms: number) => void) {
  let now = 0;
  const control = createStudyControl({
    now: () => now,
    async wait(ms) { now += ms; tick?.(now); },
  }, "inactive");
  return { control, time: () => now };
}

test("no active runner before a grant, after losing its target or after final dispatch", async () => {
  const { control } = fixture();
  assert.equal(control.valid(), false);
  assert.equal(control.togglePause(), false);
  await assert.rejects(control.beforeDispatch(), /inactive/);
  let admitted = true;
  control.start(() => admitted);
  assert.ok(control.valid());
  assert.throws(() => control.start(() => true), /inactive/);
  admitted = false;
  assert.equal(control.valid(), false);
  admitted = true;
  assert.equal(control.valid(), false, "navigation back cannot revive a lost grant");
  assert.throws(() => control.pending("save"), /inactive/);
  const next = fixture().control;
  next.start(() => true);
  next.seal();
  assert.equal(next.signal.aborted, false, "still waiting for terminal acknowledgement");
  assert.equal(next.valid(), false);
  assert.equal(next.canConfirm(), true);
  assert.equal(next.release("done"), true);
  assert.equal(next.canConfirm(), false);
  assert.equal(next.release("manual"), false);
  assert.equal(next.signal.aborted, true);
});

test("a lost target or an unresolved mutation vetoes terminal confirmation", () => {
  for (const pending of [true, false]) {
    const { control } = fixture();
    let active = true;
    control.start(() => active);
    if (pending) control.pending("solve");
    control.seal();
    active = pending;
    assert.equal(control.canConfirm(), false);
    active = true;
    assert.equal(control.canConfirm(), false);
  }
});

test("a background round trip or a local pause rechecks only reads, never writes", async () => {
  const { control } = fixture();
  control.start(() => true);
  let reads = 0, writes = 0;
  await control.beforeDispatch(async () => {
    if (++reads === 1) {
      control.visibility(true);
      control.visibility(false);
    } else if (reads === 2) {
      control.togglePause();
      control.togglePause();
    }
  });
  control.pending("scripts");
  writes++;
  control.release("manual");
  assert.deepEqual([reads, writes], [3, 1]);
  assert.equal(control.acknowledge("save"), false);
  assert.equal(control.outstanding, "scripts");
  await assert.rejects(control.beforeDispatch(), /inactive/);
});

test("hidden time is not observation time; foregrounding never resumes a manual pause", async () => {
  const { control, time } = fixture(now => {
    if (now === 60) { control.visibility(true); control.togglePause(); }
    if (now === 120) control.visibility(false);
    if (now === 180) { assert.ok(control.paused); control.togglePause(); }
  });
  control.start(() => true);
  await control.checkpoint(120);
  assert.equal(time(), 300, "a complete uninterrupted viewing interval follows resume");
});

test("a paused controller cannot wait out expiration or claim a new grant", async () => {
  const { control, time } = fixture();
  control.start(() => time() < 120);
  control.togglePause();
  await assert.rejects(control.beforeDispatch(), /inactive/);
  assert.equal(time(), 120);
  assert.equal(control.togglePause(), false);
  assert.throws(() => control.start(() => true), /inactive/);
});

function browser() {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const host = Object.assign(new EventTarget(), { document: doc, setTimeout });
  const states: EditorStudyState<number>[] = [];
  const invalidations: string[] = [];
  const messages: string[] = [];
  const frame = attachStudyHost<number, object>(host as unknown as Window, {
    open() {}, editor: () => ({}), revealInspector() {},
    render(state) { states.push(state); },
    invalidateSelection(issue) { invalidations.push(issue); },
  }, {
    contextError: "inactive", take: () => frame.finish("manual"),
    leave: () => messages.push("leaving"),
    reportPause: (paused, hidden) => messages.push([paused, hidden].join("/")),
  });
  let same = true;
  frame.control.start(() => same);
  let receipt!: (reply: unknown) => void;
  const calls: string[] = [];
  const controls = frame.bind({
    surface: "workbench",
    state: () => ({}),
    invoke(id) {
      calls.push(id);
      return new Promise(resolve => { receipt = resolve; });
    },
  }, () => same);
  return { host, frame, states, invalidations, messages, controls, calls,
    reply: () => receipt({ ok: true, action: "model/save", modelId: "m", contextChanged: true }),
    move: () => { same = false; },
  };
}

for (const effect of ["manual", "manual-leave", "manual-switch", "exit", "dispose", "timeout"]) {
  test("a late save cannot publish to another editor or revive execution: " + effect, async () => {
    const f = browser();
    const { frame, controls, host } = f;
    try {
      controls.show(1);
      controls.pending("save");
      const sent = controls.host.invoke("model/save");
      if (effect.startsWith("manual")) frame.finish("manual");
      if (effect === "manual-switch") f.move();
      if (effect === "exit" || effect === "manual-leave") host.dispatchEvent(new Event("pagehide"));
      if (effect === "dispose") frame.dispose();
      if (effect === "timeout") frame.finish("failed", true);
      const before = f.states.length;
      f.reply();
      await sent;
      assert.equal(f.states.length, before + Number(effect === "manual"));
      assert.equal(frame.control.outstanding, effect === "manual" ? null : "save");
      assert.deepEqual(f.invalidations, effect === "exit" || effect === "dispose" ? [] : ["uncertain"]);
      assert.deepEqual(f.messages, effect === "exit" || effect === "dispose" ? ["leaving"] : []);
      assert.equal(controls.valid(), false);
      assert.throws(controls.snapshot, /inactive/);
      assert.throws(controls.editor, /inactive/);
      assert.throws(() => controls.show(2), /inactive/);
      await assert.rejects(controls.host.invoke("job/run"), /inactive/);
      assert.deepEqual(f.calls, ["model/save"]);
    } finally {
      frame.dispose();
      assert.equal(getEventListeners(host.document, "visibilitychange").length, 0);
      assert.equal(getEventListeners(host, "pagehide").length, 0);
      assert.equal(getEventListeners(host, "pointerdown").length, 0);
    }
  });
}

test("old editor disposal cannot invalidate the replacement or publish a late receipt", async () => {
  const f = browser();
  f.controls.pending("save");
  const saved = f.controls.host.invoke("model/save");
  f.move();
  f.frame.finish("failed");
  f.reply();
  await saved;
  assert.deepEqual(f.invalidations, []);
  assert.deepEqual(f.states, []);
  f.frame.dispose();
});

test("a previous reply of the same kind cannot retire the current write notice", async () => {
  const f = browser();
  f.controls.pending("save");
  const old = f.controls.host.invoke("model/save");
  assert.throws(() => f.controls.pending("solve"), /write_pending/);
  f.controls.pending(null);
  f.controls.pending("save");
  f.frame.finish("manual");
  f.reply();
  await old;
  assert.equal(f.frame.state.pending, "save");
  f.frame.dispose();
});

test("visibility and manual pause are independent, and a solve remains outstanding after takeover", async () => {
  const f = browser();
  const { frame, host } = f;
  f.controls.pending("solve");
  frame.pause();
  await assert.rejects(f.controls.host.invoke("job/run"), /inactive/);
  host.document.hidden = true;
  host.document.dispatchEvent(new Event("visibilitychange"));
  host.document.hidden = false;
  host.document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(f.messages, ["true/false", "true/true", "true/false"]);
  assert.equal(frame.control.paused, true);
  frame.finish("manual");
  assert.equal(frame.state.pending, "solve");
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.invalidations, []);
  frame.dispose();
});
