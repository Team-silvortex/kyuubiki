import test from "node:test";
import assert from "node:assert/strict";
import { HUB_ASSISTANT_ACTIONS } from "../ui/hub-app-config.js";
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
  assert.equal((await requestHubAssistantPlan(options())).suggested_actions.length, 2);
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
