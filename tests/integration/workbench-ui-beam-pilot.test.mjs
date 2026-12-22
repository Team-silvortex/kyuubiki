import assert from "node:assert/strict";
import test from "node:test";
import { pendingStep } from "./playwright-browser.shared.mjs";
import { installProjectWorkbenchTestHooks, openWorkbench, usingWorkbench }
  from "./workbench-ui-project-fixture.shared.mjs";
import { openPilot, verifyProposalRequest } from "./workbench-beam-pilot.shared.mjs";

installProjectWorkbenchTestHooks();

async function requestProposal(page, start, url) {
  // Keep contract failures in the test, not in an unhandled route callback.
  const [request] = await Promise.all([page.waitForRequest(url), start.click()]);
  await verifyProposalRequest(request, "test-model");
}

test("Model trial: withdrawing and re-granting trust drops the old proposal without form edits",
  { timeout: 90_000 }, async () => usingWorkbench(async page => {
    const base = "https://planner.invalid/v1";
    const url = base + "/chat/completions";
    const late = pendingStep();
    let calls = 0, submitted = 0;
    await page.route("**/api/v1/fem/beam-1d/jobs", route => { submitted++; return route.abort(); });
    await page.route(url, async route => {
      calls++;
      await late.promise;
      const p = (width_um, thickness_um) => ({width_um, thickness_um});
      const content = JSON.stringify({a:p(12839,5000),b:p(12002,4720),inside:p(13200,4975),control:p(12838,5000)});
      await route.fulfill({json:{choices:[{finish_reason:"stop", message:{content}}]}});
    });
    try {
      await openWorkbench(page);
      await openPilot(page, base, "test-model", {trustFixture:true});
      const start = page.locator("[data-pilot-start]");
      await requestProposal(page, start, url);
      const failed = page.waitForEvent("requestfailed", r => r.url() === url);
      await page.locator(".assistant-float-launcher").click();
      const trust = page.getByTestId("assistant-model-connection").locator(".assistant-model-connection__trust input");
      await trust.uncheck();
      await page.locator("[data-pilot-configure]").waitFor();
      await trust.check();
      late.resolve();
      await failed;
      await page.locator(".assistant-float-launcher").click();
      await start.waitFor();
      assert.equal(calls, 1);
      assert.equal(submitted, 0);
      assert.equal((await page.evaluate(() => window.__kyuubikiPwdt.state().beamDesignBatch)).status, "idle");
    } finally { late.resolve(); }
  }));

test("Model trial: consent, malformed response, takeover and stop never dispatch a late recipe",
  { timeout: 90_000 }, async () => usingWorkbench(async page => {
    const url = "http://127.0.0.1:30191/v1";
    let calls = 0, submitted = 0;
    const gates = [pendingStep(), pendingStep()];
    await page.route("**/api/v1/fem/beam-1d/jobs", route => { submitted++; return route.abort(); });
    await page.route(url + "/chat/completions", async route => {
      const n = calls++;
      if (n > 0) await gates[n - 1].promise;
      const p = (width_um, thickness_um) => ({ width_um, thickness_um });
      const good = { a:p(12839,5000), b:p(12002,4720), inside:p(13200,4975), control:p(12838,5000) };
      const content = JSON.stringify(n === 0 ? { ...good, script:"unsupported" } : good);
      await route.fulfill({json:{choices:[{ finish_reason:"stop", message:{content} }]}});
    });
    try {
      await openWorkbench(page);
      await openPilot(page, url, "test-model");
      const start = page.locator("[data-pilot-start]");
      assert.equal(calls, 0);
      await requestProposal(page, start, url + "/chat/completions");
      await page.locator("[data-pilot-panel] [role=alert]").filter({hasText:"No valid proposal"}).waitFor();
      assert.equal(submitted, 0);
      await requestProposal(page, start, url + "/chat/completions");
      await page.locator("[data-pilot-cancel]").click();
      gates[0].resolve();
      await page.locator("[data-pilot-panel] [role=alert]").filter({hasText:"Cancelled locally"}).waitFor();
      assert.equal(submitted, 0);
      await requestProposal(page, start, url + "/chat/completions");
      await page.locator("[data-design-toggle]").click();
      gates[1].resolve();
      await page.locator("[data-design-toggle]").click();
      await page.locator("[data-design-run]").waitFor();
      assert.equal(calls, 3);
      assert.equal(submitted, 0);
      assert.equal((await page.evaluate(() => window.__kyuubikiPwdt.state().beamDesignBatch)).status, "idle");
      assert.equal(await page.locator("[data-pilot-start]").count(), 0);
    } finally { for (const gate of gates) gate.resolve(); }
  }));
