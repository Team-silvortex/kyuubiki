import assert from "node:assert/strict";
import test from "node:test";
import { createWorkbenchScriptSession } from "../../src/lib/scripting/workbench-script-session.ts";
import { buildLiveWorkbenchPythonBridge } from "../../src/lib/scripting/workbench-script-live-bridge.ts";
import { installWorkbenchGuiHost } from "../../src/lib/scripting/workbench-gui-host.ts";

test("PWDT execution status and bounded output survive panel unsubscribe and resubscribe", () => {
  const session = createWorkbenchScriptSession();
  let updates = 0;
  const unsubscribe = session.subscribe(() => { updates += 1; });
  session.setRuntimeStatus("running");
  assert.equal(session.isBusy(), true);
  unsubscribe();
  session.setOutput(Array.from({ length: 205 }, (_, i) => String(i)));
  session.setRuntimeError("retained error");
  session.setRuntimeStatus("error");
  assert.equal(updates, 1);
  assert.equal(session.getSnapshot().output.length, 200);
  assert.equal(session.getSnapshot().output[0], "5");
  assert.equal(session.getSnapshot().runtimeError, "retained error");
  assert.equal(session.isBusy(), false);
  const remount = session.subscribe(() => { updates += 1; });
  session.setRuntimeError(null);
  session.setRuntimeStatus("ready");
  assert.equal(updates, 3);
  assert.equal(session.getSnapshot().runtimeStatus, "ready");
  assert.equal(session.getSnapshot(), session.getSnapshot());
  assert.equal(session.getServerSnapshot().runtimeStatus, "idle");
  remount();
});

test("navigation settling after a host switch cannot reveal tools in either workspace", async () => {
  const previous = globalThis.window;
  globalThis.window = {} as Window & typeof globalThis;
  const reveals: string[] = [];
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const attach = (name: string, wait?: Promise<void>) => installWorkbenchGuiHost({
    getSnapshot: () => ({ name }),
    invokeAction: async () => { await wait; return { ok: true }; },
    revealTools: () => reveals.push(name),
  });
  const first = attach("first", pending);
  const visit = window.__kyuubikiLoadCaseLeseControls!;
  const delayed = first.host.invoke("nav/setSidebarSection", { section: "model" });
  const next = attach("next");
  try {
    finish();
    await assert.rejects(delayed, /GUI_CONTEXT_CHANGED/);
    assert.deepEqual(reveals, []);
    await assert.rejects(visit({ action: "preview" } as Parameters<typeof visit>[0]), /stale_model/);
    first.dispose();
    assert.deepEqual(next.host.state(), { name: "next" });
    await next.host.invoke("nav/setTabs", {});
    assert.deepEqual(reveals, ["next"]);
  } finally {
    first.dispose();
    next.dispose();
    if (previous) globalThis.window = previous;
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("Python bridge reads live root state after its author panel has gone away", async () => {
  const previousWindow = globalThis.window;
  let snapshot = { jobStatus: null as string | null, sidebarSection: "system" };
  const calls: string[] = [];
  const fakeWindow = {} as Window & typeof globalThis;
  globalThis.window = fakeWindow;
  const { host, dispose } = installWorkbenchGuiHost({
    getSnapshot: () => snapshot,
    invokeAction: async (action) => { calls.push(action); return { ok: true }; },
  });
  try {
    const bridge = buildLiveWorkbenchPythonBridge(() => {});
    assert.equal(JSON.parse(bridge.state_json()).jobStatus, null);
    snapshot = { jobStatus: "completed", sidebarSection: "model" };
    assert.equal(JSON.parse(bridge.state_json()).jobStatus, "completed");
    await bridge.invoke("runtime/refreshAll");
    assert.deepEqual(calls, ["runtime/refreshAll"]);
    const request = (op: string, extra = {}) => JSON.stringify({ version: host.version, surface: "workbench", op, ...extra });
    const catalog = JSON.parse(await host.request(request("describe"))).result;
    assert.ok(catalog.actions.some((entry: { id: string }) => entry.id === "job/run"));
    const reply = await host.request(request("invoke", { action: "nav/setSidebarSection", payload: { section: "model" } }));
    assert.equal(JSON.parse(reply).ok, true);
    assert.equal(JSON.parse(await host.request("{")).ok, false);
    assert.equal(JSON.parse(await host.request(request("invoke", { action: "constructor" }))).ok, false);
    dispose();
    assert.equal(JSON.parse(await host.request(request("state"))).ok, false);
    assert.throws(() => bridge.state_json(), /WORKBENCH_CONTEXT_CHANGED/);
    await assert.rejects(bridge.invoke("job/run"), /WORKBENCH_CONTEXT_CHANGED/);
    assert.deepEqual(calls, ["runtime/refreshAll", "nav/setSidebarSection"]);
    assert.throws(() => buildLiveWorkbenchPythonBridge(() => {}), /WORKBENCH_CONTEXT_CHANGED/);
  } finally {
    if (previousWindow) globalThis.window = previousWindow;
    else Reflect.deleteProperty(globalThis, "window");
  }
});
