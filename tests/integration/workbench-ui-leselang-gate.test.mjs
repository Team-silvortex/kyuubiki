import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { launchIntegrationBrowser, pendingStep } from "./playwright-browser.shared.mjs";
import { chromium, openQualificationBuilder, startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { beamDraftWindow } from "./workbench-beam-handoff.shared.mjs";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
const live = process.env.KYUUBIKI_TRIAL_LIVE_PORT;
const fixture = async name => JSON.parse(await readFile(new URL("../../sdks/rust/fixtures/" + name, import.meta.url), "utf8"));

test("cold beam grants narrow in tenths and stop if a new draft goes the wrong way", () => {
  const limits = { maxTipMm: 1, maxStressMPa: 15 };
  const response = depthMm => ({ depthMm, tipMm: -4 * 3 * 200 ** 3 / (69000 * 12 * depthMm ** 3),
    peakStressMPa: 6 * 3 * 200 / (12 * depthMm ** 2) });
  const screen = beamDraftWindow(limits);
  assert.equal(screen.hint(), "");
  assert.match(screen.check(response(5)), /Decrease.*< 5\.0/);
  assert.match(screen.check(response(4.8)), /Increase.*> 4\.8 and < 5\.0/);
  assert.doesNotMatch(screen.hint(), /4\.9/);
  assert.equal(screen.check(response(4.9)), undefined);
  const wrong = beamDraftWindow(limits);
  assert.match(wrong.check(response(5)), /not_lightest/);
  assert.match(wrong.check(response(5.1)), /no_progress/);
  assert.ok(wrong.stopped);
  assert.throws(() => wrong.check(response(5.2)), /screen_closed/);
  const impossible = beamDraftWindow({ ...limits, maxStressMPa: 1 });
  assert.match(impossible.check(response(7)), /infeasible/);
  assert.ok(impossible.stopped);
});

async function reviewedBatch() {
  await import("../../apps/frontend/test/support/register-alias-loader.mjs");
  const { prepareGroup, saveGroup } = await import("../../apps/frontend/src/components/workbench/workflow/subgraph/operations.ts");
  const { definitionOf, linkMatchingGroup } = await import("../../apps/frontend/src/components/workbench/workflow/subgraph/definition.ts");
  const { ASSET_LIBRARY } = await import("../../apps/frontend/src/components/workbench/workflow/subgraph/asset-storage.ts");
  const { WORKBENCH_LOCAL_WORKFLOWS_KEY } = await import("../../apps/frontend/src/components/workbench/workflow/workbench-workflow-local-storage.ts");
  const { graph } = await fixture("load-ramp.workflow.json");
  const gate = await fixture("load-ramp.gate.json");
  const group = prepareGroup(graph, ["narrow", "thin"], "Thin");
  const original = saveGroup(graph, group);
  const revision = (graph, key) => ({ graph: definitionOf(graph, group.id), key: key.repeat(32) });
  // More than one VM string even if the backend rejects every job.
  const { start } = gate.cases[0].inputs;
  gate.cases = Array.from({ length: 12 }, (_, i) => {
    const force = 100 + 10 * i;
    return { name: "载荷 · " + force + " N", inputs: { start: { ...start, tip_force: force } } };
  });
  gate.metrics[0].relativePercent = 0;
  const asset = { id: "a".repeat(32), versions: [revision(original, "1")], gate };
  const pinned = linkMatchingGroup(original, group.id, asset);
  const next = structuredClone(original);
  next.nodes.find(n => n.id === "narrow").config.rules[0].scale = 0.75;
  asset.versions.push(revision(next, "2"));
  const record = { id: graph.id, name: graph.name, summary: "", version: graph.version, sourceWorkflowId: graph.id,
    promotedAt: "2026-12-01T12:00:00.000Z", graph: pinned };
  return { asset, record, assets: ASSET_LIBRARY, workflows: WORKBENCH_LOCAL_WORKFLOWS_KEY };
}

function checkAxialSolution(rows, cases) {
  for (const [i, row] of rows.entries()) {
    const { tip_force, area, length, youngs_modulus } = cases[i].inputs.start;
    // The first ramp doubles the force. Only the thin bar's area factor changes.
    const displacement = scale => (2 * tip_force * length) / (area * scale * youngs_modulus);
    const metric = row.checks.find(c => c.field === "thin.result/tip_displacement");
    assert.equal(metric?.kind, "metric");
    assert.ok(Math.abs(metric.before / displacement(0.5) - 1) < 1e-10);
    assert.ok(Math.abs(metric.after / displacement(0.75) - 1) < 1e-10);
    assert.equal(metric.pass, false);
    assert.equal(row.state, "blocked");
  }
}

async function captureJobs(page, posts, firstJob) {
  if (live) assert.ok(/^\d+$/.test(live) && +live > 0 && +live < 65536);
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const submit = request.method() === "POST" && path === "/api/v1/workflows/graph/jobs";
    if (!submit && !(request.method() === "GET" && /^\/api\/v1\/jobs\/[\w-]+$/.test(path))) {
      return route.fallback();
    }
    if (submit) {
      posts.push(request.postDataJSON());
      if (posts.length === 1) await firstJob;
    }
    if (live) {
      const response = await route.fetch({ url: "http://127.0.0.1:" + live + path, maxRedirects: 0 });
      return route.fulfill({ response });
    }
    // The ordinary UI fixture deliberately fails, exercising fail-closed readback.
    const job_id = submit ? "fixture-" + posts.length : path.split("/").pop();
    await route.fulfill({ status: submit ? 202 : 200, json: { job: {
      job_id, status: submit ? "queued" : "failed", progress: 0, message: "test rejection",
    } } });
  });
}

test("Lese runs one reviewed migration, reconstructs the exported report and loses stale access",
  { skip: !root, timeout: 240_000 }, async t => {
    const seed = await reviewedBatch();
    const runtime = await startIsolatedWorkbenchUiRuntime();
    t.after(() => runtime.stop());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const posts = [];
    const firstJob = pendingStep();
    await captureJobs(page, posts, firstJob.promise);
    const builder = await openQualificationBuilder(page, runtime);
    await page.evaluate(({ asset, record, assets, workflows }) => {
      localStorage.setItem(assets, JSON.stringify([asset]));
      localStorage.setItem(workflows, JSON.stringify([record]));
    }, seed);
    await builder.locator('[data-workflow-subgraphs="open"]').click();
    await page.locator("[data-subgraph-assets]").click();
    await page.locator("[data-asset-id]").click();
    await page.locator("[data-workflow-target]").check();
    await page.locator('[data-asset-action="batch"]').click();
    const wizard = page.locator("dialog[data-migration][open]");
    await wizard.locator("[data-migration-next]").click();
    await wizard.locator("[data-migration-gate]").click();
    await page.waitForFunction(() => typeof window.__kyuubikiWorkflowGateLeseControls === "function");
    const grant = await page.evaluateHandle(() => window.__kyuubikiWorkflowGateLeseControls());
    const run = name => runPanelLese(page, root, name, null, undefined, grant);
    try {
      const start = await run("check-workflow-gate.lese");
      assert.deepEqual(start, { clicks: 1, value: '{"status":"running"}' });
      assert.deepEqual(await run("check-workflow-gate.lese"), { clicks: 0, value: start.value });
      firstJob.resolve();
      const button = wizard.locator("[data-gate-report]");
      await button.waitFor({ state: "visible", timeout: 90_000 });
      const header = await run("check-workflow-gate.lese");
      assert.equal(header.clicks, 0);
      const manifest = JSON.parse(header.value);
      assert.equal(manifest.format, "kyuubiki.workflow-regression-report.parts/v1");
      assert.ok(Number.isInteger(manifest.parts) && manifest.parts > 1 && manifest.parts <= 32);
      let payload = "";
      for (let i = 0; i < manifest.parts; i++) {
        const part = await run("read-workflow-gate-part.lese");
        assert.equal(part.clicks, Number(i < manifest.parts - 1));
        assert.ok(Buffer.byteLength(part.value) <= 4096);
        payload += part.value;
      }
      assert.equal(Buffer.byteLength(payload), manifest.bytes);
      const report = JSON.parse(payload);
      const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
      assert.deepEqual(report, JSON.parse(await readFile(await download.path(), "utf8")));
      assert.equal(report.passed, false);
      assert.deepEqual(report.rows.map(r => r.name), seed.asset.gate.cases.map(c => c.name));
      const receipts = report.rows.flatMap(r => r.receipts);
      assert.equal(receipts.length, seed.asset.gate.cases.length * 2);
      assert.equal(new Set(receipts.map(r => r.id)).size, receipts.length);
      assert.ok(receipts.every(r => r.status === (live ? "completed" : "failed")));
      if (live) checkAxialSolution(report.rows, seed.asset.gate.cases);
      assert.deepEqual(await run("check-workflow-gate.lese"), header);
      assert.equal(posts.length, receipts.length);
      t.diagnostic((live ? "Live" : "Fixture") + ": " + posts.length + " jobs, " + manifest.parts + " parts");
      await wizard.locator("[data-migration-back]").click();
      assert.equal(await wizard.locator("[data-migration-next]").isDisabled(), true);
      await page.waitForFunction(() => !window.__kyuubikiWorkflowGateLeseControls);
      await assert.rejects(grant.evaluate(c => c.gate_report.read()), /stale/);
    } finally {
      firstJob.resolve();
      await grant.dispose();
    }
  });
