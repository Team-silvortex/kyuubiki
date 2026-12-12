import assert from "node:assert/strict";

export async function verifyVisibleModelRun({ hub, installer, workbench, editor, id, attempts, original }) {
  const steps = [
    { action: "hub/focusSection", payload: { section: "observe" } },
    { action: "installer/showServices", payload: {} },
    { action: "workbench/selectProject", payload: { projectId: id } },
  ];
  const plan = { summary: "Review services and open the beam", suggested_actions: steps };
  let calls = 0;
  const provider = "https://model.example";
  for (const [protocol, suffix] of [["chat", "/v1/chat/completions"], ["ollama", "/api/chat"]]) {
    await hub.route(provider + suffix, async route => {
      assert.equal(route.request().method(), "POST");
      const body = route.request().postDataJSON();
      assert.equal(body.model, "lab-model");
      assert.equal(route.request().headers().authorization, "Bearer fixture-only");
      assert.equal(body.messages[0].role, "system");
      assert.ok(body.messages[1].content.includes("installer/showServices"));
      assert.ok(!body.messages[1].content.includes("fixture-only"));
      const content = JSON.stringify(plan);
      calls++;
      await route.fulfill({ json: protocol === "chat" ? { choices: [{ message: { content } }] } : { message: { content } } });
    });
  }
  async function prepare(protocol) {
    await hub.bringToFront();
    await hub.locator("#model-control-open").click();
    if (!calls && process.env.KYUUBIKI_MODEL_CONTROL_SCREENSHOT) {
      await hub.locator("#assistant-llm-panel .hub-assistant-form").screenshot({ path: process.env.KYUUBIKI_MODEL_CONTROL_SCREENSHOT });
    }
    await hub.locator("#assistant-model-preset").selectOption(protocol);
    await hub.locator("#assistant-base-url").fill(provider + (protocol === "chat" ? "/v1" : ""));
    assert.equal(await hub.locator("#assistant-api-key").inputValue(), "");
    await hub.locator("#assistant-api-key").fill("fixture-only");
    await hub.locator("#assistant-model-name").fill("lab-model");
    await hub.locator("#assistant-prompt").fill("Open services, then project " + id);
    await hub.locator("#assistant-request-plan").click();
    await hub.locator("#assistant-plan-actions").getByText(plan.summary, { exact: true }).waitFor();
    assert.ok(await hub.locator("#assistant-plan-actions button").first().isDisabled());
    assert.ok(await hub.locator("#assistant-execute-plan").isDisabled());
    await hub.locator("#assistant-approve-plan").check();
  }
  const run = () => hub.locator("#assistant-execute-plan").click();
  await prepare("chat");
  await hub.evaluate(() => { window.holdReceipt = "installer"; window.releaseReceipt = null; });
  let before = attempts.length;
  await run();
  await hub.waitForFunction(() => typeof window.releaseReceipt === "function");
  assert.equal(await installer.evaluate(() => window.__kyuubikiGui.state().page), "services");
  assert.equal(await hub.evaluate(() => window.__kyuubikiGui.state().page), "observe");
  await hub.bringToFront();
  const [alert] = await Promise.all([
    hub.waitForEvent("dialog", { predicate: dialog => dialog.type() === "alert" }),
    hub.locator("#model-run-strip [data-model-stop]").click(),
  ]);
  assert.match(alert.message(), /already dispatched/i);
  await hub.evaluate(() => window.releaseReceipt());
  await hub.locator("#model-run-status").filter({ hasText: /No further steps/i }).waitFor();
  assert.deepEqual(attempts.slice(before), ["installer"]);
  assert.equal(await editor.selected(), original);
  const stopIn = async (peer, index) => {
    const strip = peer.locator(".desktop-model-step");
    await strip.filter({ hasText: index + "/3" }).getByRole("button").click();
    await strip.waitFor({ state: "detached" });
    await hub.locator("#model-run-status").filter({ hasText: /No further steps/i }).waitFor();
  };
  await prepare("chat");
  before = attempts.length;
  await run();
  await stopIn(installer, 2);
  assert.deepEqual(attempts.slice(before), ["installer"]);
  assert.equal(await editor.selected(), original);
  plan.suggested_actions = [steps[0], steps[2], { action: "hub/focusSection", payload: { section: "tools" } }];
  await prepare("chat");
  before = attempts.length;
  await run();
  await editor.frame.waitForFunction(expected => window.__kyuubikiPwdt.state().selectedProjectId === expected, id);
  await stopIn(workbench, 2);
  assert.deepEqual(attempts.slice(before), ["workbench"]);
  assert.equal(await editor.selected(), id);
  assert.equal(await hub.evaluate(() => window.__kyuubikiGui.state().page), "observe");
  await editor.handoff(original, "return-to-original");
  assert.equal(await editor.selected(), original);
  await prepare("chat");
  await run();
  await editor.frame.waitForFunction(expected => window.__kyuubikiPwdt.state().selectedProjectId === expected, id);
  await editor.frame.evaluate(projectId => window.__kyuubikiPwdt.invoke("project/select", { projectId }), original);
  await hub.locator("#model-run-status").filter({ hasText: /did not complete/ }).waitFor();
  assert.equal(await editor.selected(), original, "late verification must not select the project again");
  assert.equal(await hub.evaluate(() => window.__kyuubikiGui.state().page), "observe");
  plan.suggested_actions = steps;
  await prepare("ollama");
  before = attempts.length;
  await run();
  await hub.locator("#model-run-status").filter({ hasText: /Executed 3/i }).waitFor();
  assert.deepEqual(attempts.slice(before), ["installer", "workbench"]);
  assert.equal(await editor.selected(), id);
  assert.equal(calls, 5);
  await hub.bringToFront();
  await hub.locator("#model-control-open").click();
  await hub.locator("#assistant-approve-plan").check();
  await hub.locator("#assistant-prompt").fill("New request");
  assert.equal(await hub.locator("#assistant-plan-actions button").count(), 0);
  assert.ok(!await hub.locator("#assistant-approve-plan").isChecked());
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await hub.route(provider + "/api/chat", async route => {
    await pending;
    await route.fulfill({ json: { message: { content: JSON.stringify(plan) } } }).catch(() => {});
  });
  const requested = hub.waitForRequest(provider + "/api/chat");
  await hub.locator("#assistant-request-plan").click();
  await requested;
  try {
    await hub.locator("#hub-assistant-panel [data-model-stop]").click();
    await hub.locator("#assistant-request-plan:enabled").waitFor();
    assert.ok(await hub.locator("#assistant-execute-plan").isDisabled());
  } finally { release(); }
  await hub.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await hub.locator("#assistant-plan-actions button").count(), 0);
  await hub.locator("#assistant-base-url").fill("https://other.example/v1");
  assert.equal(await hub.locator("#assistant-api-key").inputValue(), "");
  assert.ok(!(await hub.evaluate(() => JSON.stringify(localStorage))).includes("fixture-only"));
}
