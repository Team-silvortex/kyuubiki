import assert from "node:assert/strict";
import test from "node:test";
import { installProjectHandoff } from "../ui/project-handoff.js";

function fixture(t, cutoffMs, onProbe, hooks = {}) {
  let focused = true, tickets = 0;
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => focused });
  let onFocusListener;
  const waiting = new Promise(resolve => { onFocusListener = resolve; });
  const win = new class extends EventTarget {
    addEventListener(type, ...options) {
      super.addEventListener(type, ...options);
      if (type === "focus") onFocusListener();
    }
  };
  globalThis.document = doc;
  globalThis.window = win;
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  const grants = [], selections = [], reveals = [];
  const focus = value => { focused = value; if (value) win.dispatchEvent(new Event("focus")); };
  const check = installProjectHandoff({ contentWindow: { postMessage(payload, _origin, [port]) {
    if (payload.probe) onProbe(focus, port);
    else {
      assert.equal(focused, true, "must never select while backgrounded");
      selections.push(payload.projectId);
      hooks.select?.();
      port.postMessage({ selected: payload.projectId });
    }
    port.close();
  } } }, async (command, args) => {
    if (command === "claim_project_handoff") {
      hooks.claim?.();
      return { id: ++tickets === 1 ? "req" : "retry", projectId: "beam", expires: Date.now() + 3500 + cutoffMs };
    }
    assert.equal(command, "finish_project_handoff");
    grants.push(args);
    hooks.finish?.();
  }, id => reveals.push(id), undefined, hooks.captureNavigation);
  return { check, focus, waiting, grants, selections, reveals };
}

test("study visits cannot select a project or open after expiry, focus loss or navigation", async t => {
  let focused = true;
  globalThis.document = { visibilityState: "visible", hasFocus: () => focused };
  t.after(() => { delete globalThis.document; });
  const probes = ["not-visible", "legacy", "offline", "lost-focus", "expired-during", "navigate-during", "ok"];
  for (const cause of ["expired", "mixed", "background", "navigated", ...probes]) {
    focused = true;
    const navigation = new AbortController();
    const ticket = { id: cause, view: "first-research", expires: Date.now() + 30000 };
    if (cause === "expired") ticket.expires = Date.now() - 1;
    if (cause === "mixed") ticket.projectId = "beam";
    let previews = 0;
    const receipts = [];
    const check = installProjectHandoff(null, async (cmd, args) => {
      if (cmd === "claim_project_handoff") {
        if (cause === "background") focused = false;
        if (cause === "navigated") navigation.abort();
        return ticket;
      }
      assert.equal(cmd, "finish_first_research");
      receipts.push(args);
    }, () => assert.fail("a study visit cannot reveal a project"), undefined, () => navigation.signal,
    async () => {
      previews++;
      assert.equal(receipts.length, 0);
      await Promise.resolve();
      if (cause === "lost-focus") focused = false;
      if (cause === "expired-during") ticket.expires = Date.now() - 1;
      if (cause === "navigate-during") navigation.abort();
      if (cause === "legacy") return true;
      return { visible: cause !== "not-visible", agent: cause === "offline" ? null : "agent-a" };
    });
    await check();
    assert.equal(previews, probes.includes(cause) ? 1 : 0);
    assert.deepEqual(receipts, [{ id: cause, visible: ["ok", "offline"].includes(cause),
      agent: cause === "ok" ? "agent-a" : null }]);
  }
});

test("focus loss during a probe waits for the user's return and selects only once", async t => {
  let probes = 0;
  const f = fixture(t, 2000, (focus, port) => {
    if (++probes === 1) focus(false);
    port.postMessage({ ready: true });
  });
  const running = f.check();
  await Promise.race([f.waiting, running.then(() => assert.fail("finished before focus returned"))]);
  assert.deepEqual(f.selections, []);
  await f.check(); // incidental poll while the first request is still owned
  f.focus(true);
  await running;
  assert.deepEqual(f.grants, [{ id: "req", selected: "beam" }]);
  assert.deepEqual(f.selections, ["beam"]);
  assert.deepEqual(f.reveals, ["beam"]);
});

test("an absent user gets no late selection after the dispatch window expires", async t => {
  const f = fixture(t, 60, (focus, port) => { focus(false); port.postMessage({ ready: true }); });
  await f.check();
  f.focus(true);
  assert.deepEqual(f.grants, [{ id: "req", selected: null }]);
  assert.deepEqual(f.selections, []);
  assert.deepEqual(f.reveals, []);
});

for (const stage of ["claim", "probe", "select", "finish"]) {
  test(`a new shell navigation during ${stage} cannot reveal the old handoff`, async t => {
    let controller = new AbortController(), changed = false;
    const navigate = () => {
      if (changed) return;
      changed = true;
      controller.abort();
      controller = new AbortController();
    };
    const f = fixture(t, 2000, (_focus, port) => {
      if (stage === "probe") navigate();
      port.postMessage({ ready: true });
    }, { [stage]: navigate, captureNavigation: () => controller.signal });
    await f.check();
    assert.deepEqual(f.selections, stage === "claim" || stage === "probe" ? [] : ["beam"]);
    assert.deepEqual(f.grants, [{ id: "req", selected: stage === "finish" ? "beam" : null }]);
    assert.deepEqual(f.reveals, []);
    await f.check(); // simulate a new explicit Hub ticket after returning
    assert.deepEqual(f.grants.at(-1), { id: "retry", selected: "beam" });
    assert.deepEqual(f.reveals, ["beam"]);
  });
}
