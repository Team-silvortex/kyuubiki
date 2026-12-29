import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRuntimeLogController } from "../ui/runtime-log-panel.js";
import { builtinInstallerSetupCopy } from "../ui/installer-setup-copy.js";
import { loadInstallerShellTranslation } from "../ui/installer-shell-translations.js";

const locales = JSON.parse(readFileSync(new URL(
  "../../../config/localization/mainstream-language-pack-locales.json", import.meta.url,
), "utf8")).locales;
const format = (copy, key, service = "orchestrator") => copy[key].replaceAll("{service}", () => service);

function control(value) {
  const listeners = new Map();
  return {
    value, checked: false,
    addEventListener: (type, callback) => listeners.set(type, callback),
    change() { return listeners.get("change")({ target: this }); },
  };
}

function fixture(t, options = {}) {
  const previousWindow = globalThis.window;
  const timers = new Map();
  let nextTimer = 0;
  globalThis.window = {
    setInterval(callback, delay) {
      assert.equal(delay, 3000);
      timers.set(++nextTimer, callback);
      return nextTimer;
    },
  };
  t.mock.method(globalThis, "clearInterval", (id) => timers.delete(id));
  t.after(() => { globalThis.window = previousWindow; });
  const calls = [], rendered = [], completed = [], listeners = new Set();
  const logServiceSelect = control("orchestrator");
  const liveTailToggle = control();
  let copy = options.copy || builtinInstallerSetupCopy.zh;
  const controller = createRuntimeLogController({
    invoke: async (command, args) => {
      const { payload } = args;
      assert.ok(payload?.service, command + " requires the native payload.service argument");
      assert.deepEqual(args, { payload: { service: payload.service } });
      calls.push({ command, payload });
      if (command === options.fail) throw new Error("native diagnostic remains untranslated");
      if (command === "start_log_stream") await options.start?.(payload.service);
      if (command === "read_runtime_log" && options.read) {
        const reply = await options.read(payload.service);
        if (reply) return reply;
      }
      return command === "read_runtime_log" ? { service: payload.service, rendered: options.raw || "" } : "ok";
    },
    listen: async (name, callback) => {
      assert.equal(name, "runtime-log-update");
      await options.listen?.();
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
        return options.off?.();
      };
    },
    getCopy: () => copy,
    logServiceSelect, liveTailToggle,
    renderRuntimeLog: (value) => rendered.push(value),
    showCompletion: (value) => completed.push(value),
  });
  t.after(() => controller.stopRuntimeLogStream());
  return {
    ...controller, calls, rendered, completed, timers, listeners, logServiceSelect, liveTailToggle,
    setCopy: (value) => { copy = value; },
    emit: (service, value) => {
      for (const callback of listeners) callback({ payload: { service, rendered: value } });
    },
  };
}

test("runtime log messages use all 34 dictionaries and retain service identifiers", async (t) => {
  const f = fixture(t);
  for (const language of ["en", "zh", "ja", "es", ...locales.map(({ language }) => language)]) {
    const copy = builtinInstallerSetupCopy[language] || (await loadInstallerShellTranslation(language)).setup;
    f.setCopy(copy);
    const service = "agent-5001";
    f.logServiceSelect.value = service;
    assert.equal(await f.refreshRuntimeLog(), format(copy, "logLoaded", service), language);
    assert.equal(f.rendered.at(-1), format(copy, "logEmpty", service), language);
    assert.deepEqual(f.calls.at(-1), { command: "read_runtime_log", payload: { service } });
    assert.equal(await f.startRuntimeLogStream(), format(copy, "logAttached", service), language);
    assert.equal(f.completed.at(-1), format(copy, "logAttached", service), language);
    await f.stopRuntimeLogStream();
    assert.equal(f.listeners.size, 0);
    assert.equal(f.timers.size, 0);
  }
});

test("runtime log language changes do not restart the stream or rewrite backend content", async (t) => {
  const raw = "[solver] <mesh> iteration=42 status=ready";
  const f = fixture(t, { raw });
  await f.startRuntimeLogStream();
  assert.equal(f.rendered.at(-1), raw);
  const before = f.calls.length;
  f.setCopy(builtinInstallerSetupCopy.es);
  f.emit("frontend", "wrong service");
  assert.equal(f.rendered.at(-1), raw);
  f.emit("orchestrator", "");
  assert.equal(f.rendered.at(-1), format(builtinInstallerSetupCopy.es, "logEmpty"));
  f.emit("orchestrator", raw);
  assert.equal(f.rendered.at(-1), raw);
  assert.equal(f.calls.length, before, "changing language needs no service restart");
  assert.deepEqual(f.completed, [format(builtinInstallerSetupCopy.zh, "logAttached")]);
});

test("runtime log fallback reports polling rather than claiming a live connection", async (t) => {
  const f = fixture(t, { fail: "start_log_stream" });
  assert.equal(await f.startRuntimeLogStream(), format(builtinInstallerSetupCopy.zh, "logPolling"));
  assert.deepEqual(f.completed, [format(builtinInstallerSetupCopy.zh, "logPolling")]);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.timers.size, 1);
  f.setCopy(builtinInstallerSetupCopy.es);
  f.timers.values().next().value();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.rendered.at(-1), format(builtinInstallerSetupCopy.es, "logEmpty"));
  await f.stopRuntimeLogStream();
  assert.equal(f.timers.size, 0);
});

test("a failed initial log read releases the started native stream before polling", async (t) => {
  const f = fixture(t, { fail: "read_runtime_log" });
  await assert.rejects(f.refreshRuntimeLog(), /native diagnostic remains untranslated/u);
  f.calls.length = 0;
  assert.equal(await f.startRuntimeLogStream(), format(builtinInstallerSetupCopy.zh, "logPolling"));
  assert.deepEqual(f.calls.map(({ command }) => command), ["start_log_stream", "read_runtime_log", "stop_log_stream"]);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.timers.size, 1);
  assert.deepEqual(f.completed, [format(builtinInstallerSetupCopy.zh, "logPolling")]);
});

test("runtime log selector and live toggle preserve native targets and stop listeners", async (t) => {
  const f = fixture(t);
  f.liveTailToggle.checked = true;
  await f.liveTailToggle.change();
  f.calls.length = 0;
  f.logServiceSelect.value = "frontend";
  await f.logServiceSelect.change();
  assert.deepEqual(f.calls, [
    { command: "stop_log_stream", payload: { service: "orchestrator" } },
    { command: "start_log_stream", payload: { service: "frontend" } },
    { command: "read_runtime_log", payload: { service: "frontend" } },
  ]);
  assert.equal(f.listeners.size, 1);
  f.liveTailToggle.checked = false;
  await f.liveTailToggle.change();
  assert.equal(f.listeners.size, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(f.calls.at(-2).command, "stop_log_stream");
  assert.equal(f.calls.at(-1).command, "read_runtime_log");
});

function holdOnce() {
  let release, fail, entered;
  const result = new Promise((resolve, reject) => { release = resolve; fail = reject; });
  const waiting = new Promise(resolve => { entered = resolve; });
  let held = true;
  return {
    waiting, release, fail,
    hold() {
      if (!held) return;
      held = false;
      entered();
      return result;
    },
  };
}

test("slow fallback log reads survive subsequent ticks and never overlap a manual refresh", async t => {
  const slow = holdOnce(), manual = holdOnce();
  let reads = 0;
  const f = fixture(t, {
    fail: "start_log_stream",
    read: () => (++reads === 1 ? slow : manual).hold(),
  });
  await f.startRuntimeLogStream();
  const tick = f.timers.values().next().value;
  tick();
  await slow.waiting;
  tick();
  tick();
  slow.release({ service: "orchestrator", rendered: "slow but valid" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  assert.equal(f.rendered.at(-1), "slow but valid");
  const read = f.refreshRuntimeLog();
  await manual.waiting;
  tick();
  manual.release({ service: "orchestrator", rendered: "manual" });
  await read;
  assert.equal(reads, 2);
  assert.equal(f.rendered.at(-1), "manual");
  tick();
  assert.equal(reads, 3, "normal polling resumes");
  await f.stopRuntimeLogStream();
  tick();
  assert.equal(reads, 3, "a retired timer cannot read");
});

test("a listener detach error cannot leak the native stream or block switching services", async t => {
  const f = fixture(t, { off() { throw new Error("webview listener already gone"); } });
  f.liveTailToggle.checked = true;
  await f.liveTailToggle.change();
  f.calls.length = 0;
  f.logServiceSelect.value = "frontend";
  await f.logServiceSelect.change();
  assert.deepEqual(f.calls.map(call => [call.command, call.payload.service]), [
    ["stop_log_stream", "orchestrator"], ["start_log_stream", "frontend"], ["read_runtime_log", "frontend"],
  ]);
  assert.equal(f.listeners.size, 1);
});

for (const change of ["different service", "same service", "away and back"]) {
  test("a late log read cannot replace a newer choice: " + change, async t => {
    const gate = holdOnce();
    const f = fixture(t, { read: () => gate.hold(), raw: "current lines" });
    const late = f.refreshRuntimeLog();
    await gate.waiting;
    if (change !== "same service") {
      f.logServiceSelect.value = "frontend";
      await f.logServiceSelect.change();
    }
    if (change !== "different service") {
      f.logServiceSelect.value = "orchestrator";
      await f.logServiceSelect.change();
    }
    gate.release({ service: "orchestrator", rendered: "obsolete lines" });
    const result = await late;
    assert.equal(f.rendered.at(-1), "current lines");
    assert.equal(result, undefined, "no stale completion in the output panel");
  });
}

test("an unavailable newly selected service never retains the previous log or shows a different source", async t => {
  const gate = holdOnce();
  const f = fixture(t, {
    read: service => service === "frontend" ? gate.hold() : undefined,
    raw: "orchestrator note",
  });
  await f.refreshRuntimeLog();
  f.logServiceSelect.value = "frontend";
  const loading = f.logServiceSelect.change();
  await gate.waiting;
  assert.notEqual(f.rendered.at(-1), "orchestrator note");
  gate.release({ service: "orchestrator", rendered: "not the requested log" });
  await loading;
  assert.equal(f.rendered.at(-1), "Unavailable");
  assert.ok(!f.rendered.includes("not the requested log"));
  assert.equal(f.completed.length, 0);
});

test("a late failure after changing service cannot replace a successful current read", async t => {
  const gate = holdOnce();
  const f = fixture(t, { read: () => gate.hold(), raw: "current" });
  const stale = f.refreshRuntimeLog();
  await gate.waiting;
  f.logServiceSelect.value = "frontend";
  await f.logServiceSelect.change();
  gate.fail(new Error("old source unavailable"));
  assert.equal(await stale, undefined);
  assert.equal(f.rendered.at(-1), "current");
});

test("a newer stream update takes precedence over the pending initial log snapshot", async t => {
  const gate = holdOnce();
  const f = fixture(t, { read: () => gate.hold() });
  const start = f.startRuntimeLogStream();
  await gate.waiting;
  f.emit("orchestrator", "new line");
  gate.release({ service: "orchestrator", rendered: "old snapshot" });
  await start;
  assert.equal(f.rendered.at(-1), "new line");
  assert.equal(f.listeners.size, 1);
  assert.equal(f.completed.length, 1);
});

test("turning live logs off during listener registration releases a late listener without starting", async t => {
  const gate = holdOnce();
  const f = fixture(t, { listen: () => gate.hold() });
  f.liveTailToggle.checked = true;
  const pending = f.liveTailToggle.change();
  await gate.waiting;
  f.liveTailToggle.checked = false;
  const stop = f.liveTailToggle.change();
  gate.release();
  await Promise.all([pending, stop]);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.completed, []);
  assert.deepEqual(f.calls.map(call => call.command), ["read_runtime_log"]);
});

test("turning follow off while native start settles pairs the start with one stop", async t => {
  const gate = holdOnce();
  const f = fixture(t, { start: () => gate.hold() });
  f.liveTailToggle.checked = true;
  const pending = f.liveTailToggle.change();
  await gate.waiting;
  f.liveTailToggle.checked = false;
  const stop = f.liveTailToggle.change();
  gate.release();
  await Promise.all([pending, stop]);
  assert.deepEqual(f.calls.map(call => call.command), ["start_log_stream", "stop_log_stream", "read_runtime_log"]);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.completed, []);
});

test("a retired initial read cannot detach the new listener or start fallback polling", async t => {
  const gate = holdOnce();
  const f = fixture(t, { read: () => gate.hold(), raw: "latest" });
  f.liveTailToggle.checked = true;
  const pending = f.liveTailToggle.change();
  await gate.waiting;
  f.logServiceSelect.value = "frontend";
  await f.logServiceSelect.change();
  gate.fail(new Error("old source unavailable"));
  await pending;
  assert.equal(f.listeners.size, 1);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.completed, [format(builtinInstallerSetupCopy.zh, "logAttached", "frontend")]);
  f.emit("frontend", "current live update");
  assert.equal(f.rendered.at(-1), "current live update");
});

test("service identifiers are interpolated literally, including replacement metacharacters", async (t) => {
  const f = fixture(t);
  f.logServiceSelect.value = "agent-$&-<test>";
  assert.equal(await f.refreshRuntimeLog(), "已加载 agent-$&-<test> 日志。");
  assert.equal(f.rendered.at(-1), "agent-$&-<test> 暂无日志。");
});
