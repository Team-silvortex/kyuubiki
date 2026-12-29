import assert from "node:assert/strict";
import test from "node:test";
import { controlPlaneMetrics, localServices } from "../ui/hub-runtime-snapshot.js";
import { refreshRuntimeLogPanel, refreshRuntimeStatusPanel } from "../ui/hub-runtime-helpers.js";
import { createHubRuntimePanel } from "../ui/hub-runtime-panel.js";
import { createHubOutputPanel } from "../ui/hub-output-panel.js";
import { runHubRuntimeAction } from "../ui/hub-runtime-actions.js";
import { HubLocalizedError } from "../ui/hub-operator-errors.js";

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const service = (status, label = "agent[5001]") => ({ label, status });
const local = changes => ({
  rendered: "diagnostic path: /tmp/healthy/running",
  summary: { frontend_status: "running", orchestrator_status: "running", ...changes },
});
const registry = { active_agents: 2, total_agents: 3, control_modes: { orch_managed: 2, offline_mesh: 1 } };
const watchdog = { available: true, last_scan: { available: true }, watchdog_state: "watch",
  active_jobs: 7, stalled_jobs: 1, timed_out_jobs: 0 };
const health = { remote_solver_registry: registry, watchdog };

test("local counts require the native list and counters to agree", () => {
  const agent = service("running");
  const partial = localServices(local({ agents: [agent, service("stopped", "agent[5002]")] }));
  assert.deepEqual(partial.counts, { active: 1, total: 2 });
  assert.equal(partial.status, "partial");
  assert.equal(partial.ready, false);
  for (const changes of [
    {},
    { agents: [agent], active_agent_count: 1, agent_count: 2 },
    { agents: [agent], agent_count: 1 },
    { agents: [agent, null] },
    { agents: [agent, service("unrecognized")] },
    { agents: "one" }, { agents: null },
    { agent_count: 1, active_agent_count: "1" },
    { agent_count: -2, active_agent_count: -2 },
  ]) {
    const model = localServices(local(changes));
    assert.equal(model.counts, null, JSON.stringify(changes));
    assert.equal(model.status, "unknown");
    assert.equal(model.ready, false);
  }
  const countOnly = localServices(local({ agent_count: 1, active_agent_count: 1 }));
  assert.deepEqual(countOnly.counts, { active: 1, total: 1 });
  assert.equal(countOnly.ready, false);
  assert.equal(localServices(local({ agent_count: 0, active_agent_count: 0 })).ready, true);
  assert.equal(localServices(local({ agents: [{ id: "probe", status: "running" }] })).services.at(-1).label, "probe");
  assert.equal(localServices(local({ agents: [service("blocked")] })).status, "blocked");
  assert.equal(localServices(local({ agents: [service("starting")] })).status, "starting");
  assert.equal(localServices(local({ agents: [], frontend_status: "disabled", orchestrator_status: "disabled" })).status, "disabled");
  assert.deepEqual(localServices(local({ agents: [] })).counts, { active: 0, total: 0 });
});

test("registry covers registrations, not just active agents or configured endpoints", () => {
  const expected = { counts: { active: 2, total: 3 }, managed: 2, mesh: 1, watchdog: "watch",
    active: 7, stalled: 1, timedOut: 0 };
  assert.deepEqual(controlPlaneMetrics(health), expected);
  const metrics = data => controlPlaneMetrics({ ...health, remote_solver_registry: data });
  assert.deepEqual(metrics({ ...registry, total_agents: 5 }), {
    ...expected, counts: { active: 2, total: 5 }, managed: null, mesh: null,
  });
  assert.deepEqual(metrics({ ...registry, active_agents: 4 }), {
    ...expected, counts: null, managed: null, mesh: null,
  });
  assert.equal(metrics({ active_agents: 0, total_agents: 0 }).counts.total, 0);
  for (const total_agents of [Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, 3.2, "3", null]) {
    assert.equal(metrics({ ...registry, total_agents }).counts, null);
  }
  assert.equal(controlPlaneMetrics({ solver_agents: ["one", "two"] }).counts, null);
});

test("an unavailable watchdog never invents a healthy scan or zero incidents", () => {
  for (const data of [null, {}, { available: "true" }, { ...watchdog, available: false },
    { ...watchdog, last_scan: { available: false } }]) {
    const metrics = controlPlaneMetrics({ ...health, watchdog: data });
    assert.equal(metrics.watchdog, "unavailable");
    assert.deepEqual([metrics.active, metrics.stalled, metrics.timedOut], [null, null, null]);
    assert.equal(metrics.counts.active, 2);
  }
  const unknown = controlPlaneMetrics({ watchdog: { ...watchdog, watchdog_state: "future", active_jobs: false } });
  assert.equal(unknown.watchdog, "unknown");
  assert.equal(unknown.active, null);
  assert.equal(unknown.timedOut, 0);
});

test("a failed local or remote read cannot erase the successful side or leave stale values", async t => {
  const reports = [];
  const options = {
    orchestratorBaseUrl: "https://orchestra.example/",
    setRuntimeStatusOutput() {},
    onRuntimeReport: (report, data) => reports.push([report, data]),
  };
  const report = local({ agents: [] });
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "https://orchestra.example/api/health");
    return reports.length ? Response.json(health) : new Response(null, { status: 503 });
  });
  assert.equal(await refreshRuntimeStatusPanel({ ...options, invokeTauri: async () => report }), true);
  assert.deepEqual(reports[0], [report, null]);
  for (const value of [null, { summary: [] }, { summary: "running" }, { summary: {} },
    { summary: { overall_status: "healthy" } }]) {
    assert.equal(await refreshRuntimeStatusPanel({ ...options, invokeTauri: async () => value }), false);
    assert.equal(reports.at(-1)[0].failed, true);
    assert.deepEqual(reports.at(-1)[1], health);
  }
});

test("an out-of-order status refresh cannot resurrect stale native or remote readings", async t => {
  const pending = deferred();
  const before = local({ agents: [service("running")] });
  const after = local({ agents: [service("stopped")] });
  const state = {};
  const renders = [];
  let reads = 0;
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json(++requests === 1 ? health : {}));
  const panel = createHubRuntimePanel({
    invokeTauri: async () => ++reads === 1 ? pending.promise : after,
    currentOrchestratorBaseUrl: () => "https://orchestra.example",
    elements: {}, state,
    renderRuntimeMetrics: () => renders.push(state.assistantRuntimeReport),
    setRuntimeStatusOutput() {}, renderAssistantContext() {}, renderHubAssistantLocalCards() {},
  });
  const first = panel.refreshRuntimeStatus();
  assert.equal(await panel.refreshRuntimeStatus(), true);
  pending.resolve(before);
  assert.equal(await first, false);
  assert.deepEqual(renders, [after]);
  assert.deepEqual(state.assistantRuntimeReport, after);
  assert.equal(state.controlPlaneMetrics.counts, null);
});

test("hot loop output does not overwrite the service report in Observe", () => {
  const elements = { runtimeStatusOutput: {}, hotRuntimeStatusOutput: {}, observeRuntimeStatusOutput: {} };
  const view = createHubOutputPanel({ elements, formatRuntimeReport: text => text });
  view.setRuntimeStatusOutput("local");
  view.setHotRuntimeStatusOutput("hot");
  assert.equal(elements.runtimeStatusOutput.textContent, "local");
  assert.equal(elements.observeRuntimeStatusOutput.textContent, "local");
  assert.equal(elements.hotRuntimeStatusOutput.textContent, "hot");
});

test("changing log source immediately starts a new read and ignores the old reply", async () => {
  const old = deferred();
  const current = deferred();
  const view = [];
  const state = {};
  const read = service => refreshRuntimeLogPanel({
    state, inFlightKey: "log", service, silent: true, setOutput: value => view.push(value),
    invokeTauri: async (_, { payload }) => payload.service === "old" ? old.promise : current.promise,
  });
  const a = read("old");
  const b = read("new");
  old.resolve({ service: "old", rendered: "old" });
  assert.equal(await a, false);
  assert.equal(state.log.service, "new");
  current.resolve({ service: "new", rendered: "new" });
  assert.equal(await b, true);
  assert.deepEqual(view, ["new"]);
  assert.equal(state.log, null);
});

test("a log read without the selected service identity cannot show or acknowledge the lines", async () => {
  const values = [];
  for (const service of ["orchestrator", undefined]) {
    const ok = await refreshRuntimeLogPanel({
      state: {}, inFlightKey: "log", service: "frontend",
      setOutput: text => values.push(text),
      formatHubOperatorError: (_, context) => "unavailable: " + context.service,
      invokeTauri: async () => ({ service, rendered: "not the selected log" }),
    });
    assert.equal(ok, false);
    assert.equal(values.at(-1), "unavailable: frontend");
  }
  assert.equal(values.includes("not the selected log"), false);
});

test("a manual refresh joins polling, surfaces the same error and never reports success", async () => {
  const pending = deferred();
  const state = {};
  const values = [];
  let calls = 0;
  const refresh = (silent = false) => refreshRuntimeLogPanel({
    state, inFlightKey: "log", service: "frontend", silent,
    setOutput: text => values.push(text),
    formatHubOperatorError: (_, { service }) => "unavailable: " + service,
    invokeTauri: async () => { calls++; return pending.promise; },
  });
  const first = refresh(true);
  const manual = runHubRuntimeAction("observe-refresh-runtime-log", {
    refreshObserveRuntimeLog: refresh, setOperationOutput: value => values.push(value),
  }, () => "failed");
  pending.reject(new Error("offline"));
  assert.equal(await first, false);
  await assert.rejects(manual, HubLocalizedError);
  assert.equal(calls, 1);
  assert.deepEqual(values, ["unavailable: frontend"]);
  assert.equal(state.log, null);
});

test("clearing during a read keeps the view empty, and hot read failures do not acknowledge success", async () => {
  const state = {};
  const view = [];
  const first = refreshRuntimeLogPanel({
    state, inFlightKey: "log", service: "frontend", silent: true,
    setOutput: value => view.push(value), invokeTauri: async () => ({ service: "frontend", rendered: "stale" }),
  });
  state.log = null;
  assert.equal(await first, false);
  assert.deepEqual(view, []);
  const fail = async () => false;
  const deps = { refreshHotRuntimeStatus: fail, refreshHotRuntimeLog: fail, setOperationOutput: value => view.push(value) };
  await assert.rejects(runHubRuntimeAction("hot-refresh-status", deps), HubLocalizedError);
  await assert.rejects(runHubRuntimeAction("hot-refresh-log", deps), HubLocalizedError);
  assert.deepEqual(view, []);
});
