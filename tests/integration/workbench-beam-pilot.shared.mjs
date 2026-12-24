import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { invoke } from "./workbench-ui-project-fixture.shared.mjs";

export async function openPilot(page, baseUrl, model, { trustFixture = false } = {}) {
  await invoke(page, "settings/patch", { language:"en" });
  await page.getByLabel("workbench-rail:library").click();
  await page.getByLabel("workbench-library-tab:samples").click();
  await page.getByLabel("workbench-sample-domain:mechanical").click();
  await page.getByLabel("workbench-sample:cantilever-load-sweep").click();
  await page.waitForFunction(() => window.__kyuubikiPwdt.state().loadedModelName === "cantilever-load-sweep");
  await page.getByLabel("workbench-rail:model", { exact:true }).click();
  await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
  await page.locator("[data-design-toggle]").click();
  await page.locator("[data-pilot-toggle]").click();
  await page.locator("[data-pilot-configure]").click();
  const panel = page.getByTestId("assistant-model-connection");
  await panel.getByLabel("Provider", {exact:true}).selectOption("custom");
  await panel.getByLabel("API base URL", {exact:true}).fill(baseUrl);
  await panel.getByLabel("Model ID", {exact:true}).fill(model);
  if (trustFixture) {
    assert.equal(baseUrl, "https://planner.invalid/v1");
    const trust = panel.locator(".assistant-model-connection__trust input");
    await page.locator("[data-pilot-configure]").waitFor();
    await trust.check();
    await page.locator("[data-pilot-start]").waitFor();
    await trust.uncheck();
    await page.locator("[data-pilot-configure]").waitFor();
    await trust.check();
  }
  await page.locator(".assistant-float-launcher").click();
  await page.locator("[data-pilot-start]").waitFor();
  const text = await page.locator("[data-pilot-panel]").innerText();
  assert.ok(text.includes(model) && text.includes(new URL(baseUrl).origin) && text.includes("≤ 192 FEM"));
  assert.equal(await page.locator("[data-design-run]").isVisible(), false);
}

export async function verifyProposalRequest(request, model, nativeBase) {
  const rust = await readFile(new URL("../../sdks/rust/examples/model_driven_cantilever/robust.rs", import.meta.url), "utf8");
  const prompt = rust.match(/const BRIEF: &str = "([\s\S]*?)";/)[1].replace(/\\\n/g,"").replace(/\\"/g,'"');
  assert.equal(request.method(), "POST");
  assert.ok(!request.headers().authorization);
  const payload = {
    model, messages:[{role:"user",content:prompt}], response_format:{type:"json_object"},
  };
  assert.deepEqual(request.postDataJSON(), nativeBase ? {
    base_url:nativeBase, api_key:"", operation:"plan", plan_timeout_ms:180000, payload,
  } : payload);
}
