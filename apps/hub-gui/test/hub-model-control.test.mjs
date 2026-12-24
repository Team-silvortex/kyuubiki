import test from "node:test";
import assert from "node:assert/strict";
import { requestModelContent } from "../ui/hub-model-protocol.js";
import { runApprovedStep } from "../ui/hub-lese-route.js";
import { HUB_ASSISTANT_ACTIONS, HUB_DIRECT_ACTION_RISK, hubActionBinding } from "../ui/hub-app-config.js";
import { executeHubAssistantAction, executeHubAssistantPlan, requestHubAssistantPlan } from "../ui/hub-assistant-engine.js";
import { extractAssistantJsonBlock } from "../ui/hub-assistant-local.js";
import { loadHubAssistantSettings } from "../ui/hub-storage.js";

const service = { action: "installer/showServices", payload: {} };
const select = { action: "workbench/selectProject", payload: { projectId: "beam-1" } };
const options = () => ({
  protocol: "chat",
  assistantBaseUrl: { value: "http://127.0.0.1:1234/v1" },
  assistantModelName: { value: "custom" },
  assistantPrompt: { value: "Open beam-1" },
  assistantApiKey: { value: "unit-test-only" },
  validateAssistantBaseUrl: normalized => ({ ok: true, normalized }),
  currentAssistantSnapshot: () => ({ activeSection: "tools", runtimeReady: false, bundlePath: "private-file" }),
  assistantActions: HUB_ASSISTANT_ACTIONS,
  extractAssistantJsonBlock,
});

test("Hub keeps old connection choices but never invents a model or endpoint", t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => old ? Object.defineProperty(globalThis, "window", old) : delete globalThis.window);
  let data = {};
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(data) } };
  assert.deepEqual(loadHubAssistantSettings(), { mode: "local", protocol: "chat", baseUrl: "", model: "" });
  data = { mode: "llm", model: "existing", baseUrl: "https://provider.example/v1" };
  assert.deepEqual(loadHubAssistantSettings(), { ...data, protocol: "chat" });
});

test("Hub selects chat JSON mode by bound endpoint, never by model name or retry", async t => {
  const base = "https://api.anthropic.com/v1";
  const custom = "https://api.anthropic.com.example.invalid/v1";
  const seen = [];
  const completeSaved = async ({ binding, body }) => {
    seen.push([binding.endpoint, JSON.parse(body)]);
    return { status: 200, body: { choices: [{ message: { content: "{}" } }] } };
  };
  const send = (baseUrl, output) => requestModelContent({
    protocol: "chat", model: "same", messages: [], baseUrl, output,
    savedRevision: "test", completeSaved,
  });
  await send(base);
  await send(custom);
  await send(custom, "lese");
  const plain = { model: "same", messages: [] };
  assert.deepEqual(seen, [
    [base + "/chat/completions", plain],
    [custom + "/chat/completions", { ...plain, response_format: { type: "json_object" } }],
    [custom + "/chat/completions", plain],
  ]);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([String(url), Object.hasOwn(JSON.parse(init.body), "response_format")]);
    return Response.json({ choices: [{ message: { content: '{"suggested_actions":[{"action":"unlisted"}]}' } }] });
  });
  await assert.rejects(requestHubAssistantPlan({
    ...options(), assistantBaseUrl: { value: base + "/chat/completions" },
    assistantTrustedHosts: new Set([new URL(base).origin]),
  }), /Invalid model plan/);
  assert.deepEqual(calls, [[base + "/chat/completions", false]]);
});

test("Hub validates the whole model plan, not just a valid first action", async t => {
  let actions;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.doesNotMatch(init.body, /private-file|unit-test-only/);
    assert.equal(init.redirect, "error");
    const content = JSON.stringify({ suggested_actions: actions });
    return Response.json({ choices: [{ message: { content } }] });
  });
  for (const invalid of [
    { action: "installer/run" }, { action: "constructor" }, { ...select, payload: { projectId: " " } },
    { ...service, payload: { start: true } }, { action: "hub/focusSection", payload: { section: "missing" } },
    { action: "hub/projectPack", payload: { out: [] } }, { ...service, payload: null },
  ]) {
    actions = [service, invalid];
    await assert.rejects(requestHubAssistantPlan(options()), /Invalid model plan/);
  }
  actions = Array(17).fill(service);
  await assert.rejects(requestHubAssistantPlan(options()), /Invalid model plan/);
  actions = [service, select];
  const plan = await requestHubAssistantPlan(options());
  assert.equal(plan.suggested_actions.length, 2);
  assert.throws(() => { plan.suggested_actions[1].payload.projectId = "changed"; }, TypeError);
  assert.throws(() => { plan.suggested_actions[0] = select; }, TypeError);
});

test("missing Lese, revoked grants and cancelled visits cannot dispatch a model step", async t => {
  const original = globalThis.window;
  t.after(() => { globalThis.window = original; });
  globalThis.window = {};
  const controller = new AbortController();
  let visits = 0, actions = 0;
  const step = { action: service.action, signal: controller.signal, current: () => true,
    invoke: () => { visits++; }, dispatch: () => { actions++; } };
  await assert.rejects(runApprovedStep(step), /lese:not-started/);
  globalThis.window.__TAURI__ = { core: { Channel: class {} } };
  await assert.rejects(runApprovedStep({ ...step, current: () => false }), /lese:not-started/);
  controller.abort();
  assert.equal((await runApprovedStep(step)).status, "cancelled");
  assert.equal(visits, 0);
  assert.equal(actions, 0);
});

test("Model transport rejects oversized and malformed bodies without echoing provider details", async t => {
  let response;
  t.mock.method(globalThis, "fetch", async () => response);
  for (response of [
    new Response("private-provider-text", { status: 401 }),
    new Response("private-provider-text"),
    Response.json({ choices: [{ message: { content: "private-provider-text" } }] }),
    new Response("private-provider-text" + "a".repeat(1_048_576)),
  ]) {
    await assert.rejects(requestHubAssistantPlan(options()), error =>
      /HTTP 401|Invalid model|exceeds 1 MiB/.test(error.message) && !error.message.includes("private-provider-text"));
  }
});

test("a public entry has one binding, an explicit risk and no duplicate desktop command", async () => {
  const controls = new Set(), commands = new Set();
  const levels = ["low", "sensitive", "high"];
  for (const entry of HUB_ASSISTANT_ACTIONS) {
    assert.deepEqual(Object.keys(entry).sort(), ["id", "payloadExample", "summary"]);
    const {id, payloadExample} = entry;
    const {control, risk, command} = hubActionBinding(id);
    assert.ok(!controls.has(control) && levels.includes(risk));
    controls.add(control);
    const sent = [], pages = [];
    let confirmations = 0, commits = 0;
    const result = await executeHubAssistantAction(id, payloadExample, "plan", {
      assistantRiskLevel: () => risk,
      confirm() { confirmations++; return true; },
      onDispatch() { commits++; },
      setSection() {}, readSection: () => "projects",
      setProjectsPage(page) { pages.push(page); },
      projectBundlePath: {}, projectBundleComparePath: {}, projectBundleOutPath: {},
      renderAssistantContext() {}, hubDynamic: key => key, setAssistantOutput() {},
      rememberHubAssistantAudit() {},
      runActionWithOptions(name, options) {
        sent.push([name, options.installerView, options.existingProjectId]);
        return {status:"completed",shownView:"services",selectedProjectId:payloadExample.projectId};
      },
    });
    assert.equal(result.status, "completed", id);
    assert.equal(commits, 1, id);
    assert.equal(confirmations, risk === "low" ? 0 : 1, id);
    assert.deepEqual(pages, command?.startsWith("project-") || id === "hub/setBundleContext" ? ["bundles"] : [], id);
    if (command) {
      assert.ok(!commands.has(command), id);
      commands.add(command);
      assert.deepEqual(sent, [[command, undefined, undefined]]);
      assert.ok(levels.indexOf(risk) >= levels.indexOf(HUB_DIRECT_ACTION_RISK[command] || "low"));
    } else if (id === "installer/showServices") assert.deepEqual(sent, [["open-installer","services",undefined]]);
    else if (id === "workbench/selectProject") assert.deepEqual(sent, [["open-workbench",undefined,payloadExample.projectId]]);
    else assert.deepEqual(sent, []);
  }
  assert.equal(commands.size + 4, controls.size);
  for (const alias of ["desktopBuildHost", "desktopStage", "desktopVerify"]) {
    assert.equal(hubActionBinding("hub/" + alias), undefined);
  }
});

test("Wrong destination receipts never count as successful actions", async () => {
  for (const { action, payload } of [service, select]) {
    const audits = [];
    const outcome = await executeHubAssistantAction(action, payload, "plan", {
      assistantRiskLevel: () => "low",
      runActionWithOptions: async () => ({ status: "completed", selectedProjectId: "other", shownView: "updates" }),
      rememberHubAssistantAudit: entry => audits.push(entry),
    });
    assert.equal(outcome.status, "failed");
    assert.equal(audits.at(-1).status, "failed");
  }
});

test("Plan approval, single action and stop-before-dispatch use the same execution gate", async () => {
  const called = [];
  const controller = new AbortController();
  const plan = {
    assistantPlan: { suggested_actions: [service, select] },
    assistantApprovePlan: { checked: false },
    signal: controller.signal,
    executeHubAssistantAction: async (action, _payload, source, step) => {
      called.push({ action, source, step });
      return { status: "completed" };
    },
    hubDynamic: key => key, setAssistantOutput: () => {},
  };
  await executeHubAssistantPlan(plan);
  assert.deepEqual(called, []);
  plan.assistantApprovePlan.checked = true;
  await executeHubAssistantPlan({ ...plan, singleIndex: 1 });
  await executeHubAssistantPlan({ ...plan, beforeStep: () => controller.abort() });
  assert.deepEqual(called, [{ action: select.action, source: "plan", step: [1, 1] }]);
});
