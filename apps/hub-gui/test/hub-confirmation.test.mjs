import test from "node:test";
import assert from "node:assert/strict";
import { explicitApproval, confirmHub } from "../ui/hub-confirmation.js";
import { ensureAssistantHostTrust, ensureRemoteHostTrust, executeHubAssistantAction,
  requestHubAssistantPlan } from "../ui/hub-assistant-engine.js";

const remote = "https://lab.example";
const wait = () => {
  let answer;
  const pending = new Promise(resolve => { answer = resolve; });
  return { confirm: () => pending, answer };
};

test("only literal consent authorizes a native operation", async () => {
  for (const value of [false, null, undefined, "true", 1, {}]) {
    assert.equal(await explicitApproval(() => value, "ask"), false);
    assert.equal(await explicitApproval(async () => value, "ask"), false);
  }
  assert.equal(await explicitApproval(() => { throw Error(); }, "ask"), false);
  assert.equal(await explicitApproval(async () => { throw Error(); }, "ask"), false);
  assert.equal(await explicitApproval(async () => true, "ask"), true);
});

test("a second action cannot consume a pending confirmation or its eventual consent", async t => {
  const ask = wait();
  const old = globalThis.window;
  t.after(() => old === undefined ? delete globalThis.window : globalThis.window = old);
  globalThis.window = ask;
  const first = confirmHub("first");
  assert.equal(await confirmHub("next"), false);
  ask.answer(true);
  assert.equal(await first, true);
  globalThis.window = { __TAURI_INTERNALS__: {}, confirm: () => true };
  assert.equal(await confirmHub("native dialog unavailable"), false);
});

for (const authorize of [ensureAssistantHostTrust, ensureRemoteHostTrust]) {
  test(authorize.name + " never adds trust before acceptance or after cancellation", async () => {
    const trustedHosts = new Set();
    let writes = 0;
    const options = { trustedHosts, persistTrustedHosts() { writes++; } };
    for (const answer of [false, true]) {
      const ask = wait();
      const controller = new AbortController();
      const pending = authorize(remote, "", { ...options, ...ask, signal: controller.signal });
      assert.equal(trustedHosts.size, 0);
      if (answer) controller.abort();
      ask.answer(answer);
      assert.equal(await pending, false);
      assert.equal(writes, 0);
    }
    assert.equal(await authorize(remote, "", { ...options, confirm: async () => true }), true);
    assert.deepEqual([...trustedHosts], [remote]);
    assert.equal(writes, 1);
  });
}

test("takeover or a negative response while confirming does not open the project", async () => {
  for (const scenario of ["abort", "dismiss", "accept"]) {
    const ask = wait();
    const ctrl = new AbortController();
    const payload = { projectId: "study" };
    const launched = [];
    const result = executeHubAssistantAction("workbench/selectProject", payload, "plan", {
      ...ask, signal: ctrl.signal, assistantRiskLevel: () => "sensitive",
      hubDynamic: String, setAssistantOutput() {}, rememberHubAssistantAudit() {},
      runActionWithOptions(_, options) {
        launched.push(options.existingProjectId);
        return { status: "completed", selectedProjectId: "study" };
      },
    });
    assert.deepEqual(launched, []);
    payload.projectId = "changed";
    if (scenario === "abort") ctrl.abort();
    ask.answer(scenario !== "dismiss");
    assert.equal((await result).status, scenario === "accept" ? "completed" : "cancelled");
    assert.deepEqual(launched, scenario === "accept" ? ["study"] : []);
  }
});

test("connection changes during approval do not dispatch a stale request", async () => {
  const ask = wait();
  const field = { value: "initial" };
  const pending = requestHubAssistantPlan({
    ...ask, assistantModelName: field, assistantBaseUrl: { value: remote }, assistantPrompt: { value: "read" },
    assistantTrustedHosts: new Set(), persistAssistantTrustedHosts() {},
    validateAssistantBaseUrl: origin => ({ normalized: origin, ok: true }),
    currentAssistantSnapshot() { assert.fail("snapshot taken after change"); },
  });
  field.value = "changed";
  ask.answer(true);
  await assert.rejects(pending, /connection or task changed/);
});
