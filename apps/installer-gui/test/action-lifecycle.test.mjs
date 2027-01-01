import test from "node:test";
import assert from "node:assert/strict";
import { bindInstallerActionHandlers } from "../ui/installer-event-bindings.js";
import { bindServicesViewHandoff } from "../ui/services-view-handoff.js";

const settle = () => new Promise(resolve => setImmediate(resolve));
function handoff(t, claim, inspect) {
  const saved = { window: globalThis.window, document: globalThis.document };
  t.after(() => Object.assign(globalThis, saved));
  const handlers = {}, queue = new Map(), replies = [];
  const on = (type, fn) => { handlers[type] = fn; };
  let page = "overview", revision = 0, calls = 0, focused = true;
  globalThis.window = {
    addEventListener: on,
    setTimeout: (fn, ms) => { queue.set(ms, fn); return ms; },
    clearTimeout: ms => queue.delete(ms),
    setInterval: (fn, ms) => { assert.equal(ms, 5000); handlers.idle = fn; },
  };
  globalThis.document = { addEventListener: on, visibilityState:"visible", hasFocus: () => focused,
    querySelector: () => page === "services" };
  const navigation = { page: () => page, revision: () => revision, navigate: p => { revision++; page = p; } };
  bindServicesViewHandoff(async (command, data) => {
    if (command === "claim_services_view") return claim(++calls);
    if (inspect && command !== "finish_services_view") return inspect(command, data);
    replies.push({command, data});
  }, navigation);
  return { queue, replies, handlers, navigation, calls: () => calls,
    blur() { focused = false; handlers.blur(); },
    focus() { focused = true; handlers.focus(); },
    async step(ms) {
      const fn = queue.get(ms);
      assert.ok(fn);
      queue.delete(ms);
      fn();
      await settle();
    },
  };
}

test("Installer coalesces activation while Hub publishes and claims exactly once", async t => {
  let publish;
  const probe = handoff(t, n => n === 1 ? new Promise(r => { publish = r; })
    : {id:"visit", expires:Date.now()+10000});
  probe.handlers.focus();
  probe.handlers.visibilitychange();
  assert.equal(probe.calls(), 1);
  publish(null);
  await settle();
  await probe.step(120);
  assert.equal(probe.calls(), 2);
  assert.equal(probe.queue.size, 0);
  assert.deepEqual(probe.replies, [{command:"finish_services_view", data:{id:"visit", visible:true}}]);
});

test("An empty activation burst ends; background checks retain the original frequency", async t => {
  const probe = handoff(t, () => null);
  await settle();
  for (const ms of [120,360,900]) await probe.step(ms);
  assert.equal(probe.calls(), 4);
  assert.equal(probe.queue.size, 0);
  probe.handlers.idle();
  await settle();
  assert.equal(probe.calls(), 5);
  assert.equal(probe.queue.size, 0);
  probe.handlers.focus();
  await settle();
  probe.blur();
  assert.equal(probe.queue.size, 0);
  probe.handlers.idle();
  await settle();
  assert.equal(probe.calls(), 6);
});

test("Showing a minimized Installer is not consent to claim until it is actually focused", async t => {
  const probe = handoff(t, n => n === 1 ? null : {id:"restored", expires:Date.now()+10000});
  await settle();
  probe.blur();
  document.visibilityState = "hidden";
  probe.handlers.visibilitychange();
  probe.handlers.idle();
  await settle();
  assert.equal(probe.queue.size, 0);
  document.visibilityState = "visible";
  probe.handlers.visibilitychange();
  await settle();
  await probe.step(120);
  assert.equal(probe.calls(), 1);
  assert.equal(probe.replies.length, 0);
  probe.focus();
  await settle();
  assert.equal(probe.queue.size, 0);
  assert.equal(probe.calls(), 2);
  assert.deepEqual(probe.replies, [{command:"finish_services_view", data:{id:"restored", visible:true}}]);
});

test("A navigation while awaiting a claim is not overridden; an unknown reply is not retried", async t => {
  let release;
  const probe = handoff(t, n => n === 1 ? new Promise(r => { release = r; }) : undefined);
  probe.navigation.navigate("settings");
  release({id:"new", expires:Date.now()+10000});
  await settle();
  assert.equal(probe.navigation.page(), "settings");
  assert.deepEqual(probe.replies, [{command:"finish_services_view", data:{id:"new", visible:false}}]);
  probe.handlers.focus();
  await settle();
  assert.equal(probe.calls(), 2);
  assert.equal(probe.queue.size, 0);
});

// Substitute the native carrier and inventory. The Installer still opens Services,
// checks the ticket and reads back the receipt through its registered controls.
function inspectionFixture(visit, inspected) {
  let reply;
  return async (command, data) => {
    if (command === "inspect_claimed_study") {
      inspected.push(data);
      return { ticket: visit.inspection, count: 2, solvers: ["solve_fixture"] };
    }
    if (command === "lese_reply") { reply = data.reply; return; }
    assert.equal(command, "lese_execute");
    const { scope, effects } = data;
    let serial = 0;
    async function call(op, args = {}) {
      reply = null;
      await effects.onmessage({ ...scope, transport_version: 1, request_id: ++serial,
        budget_ms: 500, operation: "gui." + op, arguments: args });
      assert.equal(reply?.status, "ok");
      return reply.value;
    }
    const targets = [];
    let output, click;
    for (const name of await call("list")) {
      const target = await call("find", { name });
      targets.push(target);
      const state = await call("observe", { target });
      if (state.role === "button") click = { target, expected_revision: state.revision };
      else output = target;
    }
    if (click) await call("click", click);
    const { value } = await call("observe", { target: output });
    for (const target of targets) await call("observe", { target });
    return JSON.stringify({ result: { type: "string", value } });
  };
}

for (const scenario of ["focused", "blur", "navigate away and back"]) {
  test(`Installer settles one harness visit: ${scenario} during confirmation`, async t => {
    // Preload both lazy imports so settle() reaches the receipt delay without disk I/O.
    await Promise.all([import("../ui/shared/model-handoff.js"), import("../ui/lese-inspection.js")]);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const visit = { id: crypto.randomUUID(), expires: Date.now() + 18000,
      inspection: "inspect-harness-" + "a".repeat(32), modelStep: [2, 3] };
    const inspected = [];
    const probe = handoff(t, n => n === 1 ? visit : null, inspectionFixture(visit, inspected));
    window.__TAURI__ = { core: { Channel: class {} } };
    Object.assign(document, {
      documentElement: { lang: "en" }, body: { append() {} },
      createElement: () => ({ setAttribute() {}, append() {}, remove() {} }),
    });
    await settle();
    assert.equal(probe.navigation.page(), "services");
    assert.deepEqual(inspected, [{ id: visit.id }]);
    assert.deepEqual(probe.replies, []);
    probe.handlers.focus();
    probe.handlers.visibilitychange();
    probe.handlers.idle();
    if (scenario === "blur") probe.blur();
    if (scenario === "navigate away and back") {
      probe.navigation.navigate("overview");
      probe.navigation.navigate("services");
    }
    t.mock.timers.runAll();
    await settle();
    assert.equal(probe.calls(), 1);
    assert.deepEqual(inspected, [{ id: visit.id }]);
    assert.equal(probe.queue.size, 0);
    assert.deepEqual(probe.replies, [
      { command: "finish_services_view", data: { id: visit.id, visible: scenario === "focused" } },
    ]);
  });
}

function fixture(t, handlers, onEvent = () => {}) {
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    CustomEvent: globalThis.CustomEvent,
  };
  t.after(() => Object.assign(globalThis, previous));
  const listeners = new Map();
  const events = [];
  globalThis.window = {};
  globalThis.CustomEvent = class {
    constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
  };
  globalThis.document = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    dispatchEvent: (event) => { events.push(event.detail); onEvent(event.detail); },
  };
  const dispatch = bindInstallerActionHandlers(handlers);
  const button = (action, disabled = false) => {
    const attributes = new Map();
    return {
      disabled, dataset: { action },
      getAttribute: (name) => attributes.get(name) ?? null,
      setAttribute: (name, value) => attributes.set(name, value),
      removeAttribute: (name) => attributes.delete(name),
    };
  };
  const click = (target) => listeners.get("click")({ target: { closest: () => target } });
  return { button, click, dispatch, events };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

test("automation and manual Installer actions share ownership and failure reporting", async t => {
  const pending = deferred();
  let mutations = 0;
  const { button, click, dispatch } = fixture(t, {
    doctor: () => pending.promise,
    install: () => { mutations++; },
  });
  const reading = dispatch("doctor");
  await click(button("install"));
  await assert.rejects(dispatch("doctor"), /busy/);
  assert.equal(mutations, 0);
  pending.reject(new Error("doctor unavailable"));
  await assert.rejects(reading, /doctor unavailable/);
  await click(button("install"));
  assert.equal(mutations, 1);
});

test("installer failure settles without replacing the last successful action", async (t) => {
  const { button, click, events } = fixture(t, {
    success: async () => {},
    failure: async () => { throw new Error("forced installer failure"); },
  });
  await click(button("success"));
  const completedAt = window.__kyuubikiInstallerActionCompletedAt;
  await click(button("failure"));
  assert.equal(window.__kyuubikiInstallerActionStatus, "failed");
  assert.equal(window.__kyuubikiInstallerLastCompletedAction, "success");
  assert.equal(window.__kyuubikiInstallerActionCompletedAt, completedAt);
  assert.ok(window.__kyuubikiInstallerActionSettledAt >= completedAt);
  assert.equal(events.at(-1).error, "forced installer failure");
});

test("installer blocks duplicate and competing actions without queueing mutations", async (t) => {
  const pending = deferred();
  const calls = [];
  const { button, click, events } = fixture(t, {
    bootstrap: () => { calls.push("bootstrap"); return pending.promise; },
    install: () => { calls.push("install"); },
  });
  const activeButton = button("bootstrap");
  const first = click(activeButton);
  const startedAt = window.__kyuubikiInstallerActionStartedAt;
  // A second Bootstrap control must share the same owner as the first one.
  const attempts = [click(button("bootstrap")), click(button("install"))];
  pending.resolve();
  await Promise.all([first, ...attempts]);
  assert.deepEqual(calls, ["bootstrap"]);
  assert.deepEqual(events.map(({ action, status }) => [action, status]), [
    ["bootstrap", "running"], ["bootstrap", "blocked"],
    ["install", "blocked"], ["bootstrap", "completed"],
  ]);
  assert.equal(events[2].activeAction, "bootstrap");
  assert.equal(events.at(-1).activeAction, null);
  assert.equal(window.__kyuubikiInstallerActionStartedAt, startedAt);
  assert.equal(window.__kyuubikiInstallerActiveAction, null);
  assert.equal(activeButton.getAttribute("aria-busy"), null);
  await click(button("install"));
  assert.deepEqual(calls, ["bootstrap", "install"]);
});

test("installer failed mutation releases ownership for an explicit retry", async (t) => {
  const pending = deferred();
  let calls = 0;
  const { button, click } = fixture(t, {
    success: () => {},
    install: () => { calls += 1; return calls === 1 ? pending.promise : "installed"; },
  });
  await click(button("success"));
  const completedAt = window.__kyuubikiInstallerActionCompletedAt;
  const target = button("install");
  const first = click(target);
  const busy = target.getAttribute("aria-busy");
  const blocked = click(button("install"));
  pending.reject(new Error("transport unavailable"));
  await Promise.all([first, blocked]);
  assert.equal(busy, "true");
  assert.equal(calls, 1);
  assert.equal(window.__kyuubikiInstallerActionStatus, "failed");
  assert.equal(window.__kyuubikiInstallerLastCompletedAction, "success");
  assert.equal(window.__kyuubikiInstallerActionCompletedAt, completedAt);
  assert.equal(window.__kyuubikiInstallerActiveAction, null);
  assert.equal(target.getAttribute("aria-busy"), null);
  await click(target);
  assert.equal(calls, 2);
  assert.equal(window.__kyuubikiInstallerLastCompletedAction, "install");
});

test("installer synchronous failures release ownership without enabling guarded controls", async (t) => {
  const { button, click } = fixture(t, {
    failure: () => { throw new Error("invalid form"); },
    disable: () => { target.disabled = true; },
  });
  await click(button("failure"));
  assert.equal(window.__kyuubikiInstallerActiveAction, null);
  const target = button("disable");
  target.setAttribute("aria-busy", "false");
  await click(target);
  assert.equal(target.disabled, true);
  assert.equal(target.getAttribute("aria-busy"), "false");
  assert.equal(window.__kyuubikiInstallerLastCompletedAction, "disable");
});

test("installer rejects missing, non-callable and inherited handlers", async (t) => {
  let calls = 0;
  const { button, click, events } = fixture(t, { install: () => { calls += 1; }, invalid: "install" });
  await click(button("install", true));
  await click(null);
  assert.equal(events.length, 0);
  for (const name of ["missing", "invalid", "toString", "constructor"]) {
    await click(button(name));
    assert.equal(events.at(-1).status, "missing", name);
  }
  assert.equal(calls, 0);
  assert.equal(window.__kyuubikiInstallerLastCompletedAction, undefined);
});

test("installer acquires ownership before publishing running and releases before completion", async (t) => {
  const calls = [];
  const attempts = [];
  const { button, click, events } = fixture(t, {
    install: () => { calls.push("install"); },
    next: () => { calls.push("next"); },
  }, ({ action, status }) => {
    if (action === "install" && status === "running") attempts.push(click(button("next")));
    if (action === "install" && status === "completed") attempts.push(click(button("next")));
  });
  await click(button("install"));
  await Promise.all(attempts);
  assert.deepEqual(calls, ["install", "next"]);
  assert.equal(events[1].status, "blocked");
  assert.equal(window.__kyuubikiInstallerLastCompletedAction, "next");
});
