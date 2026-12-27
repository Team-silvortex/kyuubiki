import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { launchIntegrationBrowser, pendingStep } from "./playwright-browser.shared.mjs";
import { chromium, openQualificationBuilder, startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { describe, parameterRunner } from "./workbench-leselang-parameter.shared.mjs";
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
  group.parameters = [{ name: "Area factor", node: "narrow", path: ["rules", "0", "scale"],
    numeric: { unit: "×", min: 0.25, max: 0.85 } }];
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
  const record = { id: graph.id, name: graph.name, summary: "", version: graph.version, sourceWorkflowId: graph.id,
    promotedAt: "2026-12-01T12:00:00.000Z", graph: pinned };
  return { asset, record, assets: ASSET_LIBRARY, workflows: WORKBENCH_LOCAL_WORKFLOWS_KEY };
}

async function inspectFeedback(page, phase) {
  const inspector = page.locator("dialog.sg-editor[open] aside");
  const badge = inspector.locator('[data-sg-lese="' + phase + '"]');
  await badge.waitFor({ state: "visible" });
  assert.match(await badge.textContent(), /0\.5 → 0\.75 ×/);
  if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS !== "1") return;
  const box = await inspector.boundingBox();
  const fields = await inspector.locator(".sg-instance-fields fieldset:has([data-sg-lese])").boundingBox();
  await page.screenshot({
    path: "docs/assets/screenshots/workbench-lese-parameter-" + phase + ".png",
    clip: { ...box, height: Math.min(box.height, fields.y + fields.height - box.y) },
  });
}

async function prepareLocalRevision(page, seed) {
  const runner = await parameterRunner(page, root);
  await page.locator('[data-asset-action="copy"]').click();
  const control = page.locator(".sg-param input[type=number]");
  assert.equal(await control.inputValue(), "0.5");
  await runner.visit("Area factor", "0.75", async (r, confirm) => {
    assert.equal(r.phase, "prepared");
    assert.equal(r.before, 0.5);
    assert.equal(r.proposed, 0.75);
    assert.deepEqual(r.numeric, { unit: "×", min: 0.25, max: 0.85 });
    assert.equal(await control.inputValue(), "0.5");
    await inspectFeedback(page, "preview");
    assert.equal((await confirm()).actual, 0.75);
    await inspectFeedback(page, "draft");
    assert.equal(await control.inputValue(), "0.75");
  });
  await runner.visit("Area factor", undefined, r => {
    assert.equal(r.phase, "observed");
    assert.equal(r.before, 0.75);
  });
  // Publishing this local test revision is an independent user action, not
  // part of either Lese grant. The saved workflow stays pinned to v1.
  const library = () => page.evaluate(key => JSON.parse(localStorage.getItem(key))[0], seed.assets);
  assert.deepEqual(await library(), seed.asset);
  await page.locator("[data-subgraph-assets]").click();
  assert.equal(await describe(page), null);
  await page.locator("[data-asset-id]").click();
  await page.locator('[data-asset-action="publish"]').click();
  const review = page.locator('dialog[data-review="publish"][open]');
  await review.locator("[data-review-confirm]").click();
  const updated = await library();
  assert.equal(updated.versions.length, 2);
  assert.deepEqual(updated.versions[0], seed.asset.versions[0]);
  assert.deepEqual(updated.versions.map(v => v.graph.nodes.find(n => n.kind === "transform").config.rules[0].scale),
    [0.5, 0.75]);
}

function checkAxialSolution(rows, cases) {
  const changed = [];
  for (const [i, row] of rows.entries()) {
    const { tip_force, area, length, youngs_modulus } = cases[i].inputs.start;
    // Only the first thin section was exposed. The next ramp doubles the
    // load again and uses its own, unchanged section, not the edited scale.
    function axial(scale) {
      const stress = 2 * tip_force / (area * scale);
      const first = stress * length / youngs_modulus;
      const advance = first < 3e-7;
      const finalStress = advance ? 4 * tip_force / (area * 0.5) : stress;
      const tip = finalStress * length / youngs_modulus;
      assert.ok(tip >= 3e-7, "fixture should finish within two ramps");
      return { first, advance, finalStress, tip };
    }
    const old = axial(0.5), next = axial(0.75);
    function check(field, before, after, pass) {
      const metric = row.checks.find(c => c.field === field);
      assert.equal(metric?.kind, "metric");
      assert.ok(Math.abs(metric.before / before - 1) < 1e-10, row.name + " before " + field);
      assert.ok(Math.abs(metric.after / after - 1) < 1e-10, row.name + " after " + field);
      assert.equal(metric.pass, pass);
    }
    const samePath = old.advance === next.advance;
    check("thin.result/tip_displacement", old.first, next.first, false);
    check("reached.pair/thin_tip_displacement", old.tip, next.tip, samePath);
    check("reached.pair/thin_max_stress", old.finalStress, next.finalStress, samePath);
    const branches = row.checks.filter(c => c.kind === "branch");
    assert.deepEqual(branches.map(c => c.field).sort(), samePath ? [] : ["target", "target__r2"]);
    assert.ok(branches.every(c => !c.pass));
    if (!samePath) changed.push(tip_force);
    assert.equal(row.state, "blocked");
  }
  assert.deepEqual(changed, [160, 170, 180, 190, 200, 210]);
}

async function captureJobs(page, posts, firstJob, onTerminal) {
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
      if (onTerminal && !submit) {
        const { job } = await response.json();
        if (job.status === "completed" || job.status === "failed") await onTerminal(job);
      }
      return route.fulfill({ response });
    }
    // The ordinary UI fixture deliberately fails, exercising fail-closed readback.
    const job_id = submit ? "fixture-" + posts.length : path.split("/").pop();
    const job = { job_id, status: submit ? "queued" : "failed", progress: 0, message: "test rejection" };
    if (onTerminal && !submit) await onTerminal(job);
    await route.fulfill({ status: submit ? 202 : 200, json: { job } });
  });
}

// Observe the actual scrollport after layout. Do not scroll, focus, or open a row
// for the application: a matching id in a collapsed detail is not visible progress.
function observeProgress(panel) {
  const frames = new Map();
  const visible = node => {
    if (!node) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0 &&
      node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  };
  function sample() {
    const rows = [...panel.querySelectorAll("[data-gate-row]")];
    for (const [index, row] of rows.entries()) {
      const code = row.querySelector('.sg-receipt[data-status="pending"] code');
      if (!code?.textContent || frames.has(code.textContent)) continue;
      const summary = row.querySelector("summary");
      const current = panel.querySelector("[data-gate-current]");
      const task = current?.querySelector("code");
      const meter = panel.querySelector(".sg-gate-stage progress");
      frames.set(code.textContent, {
        id: code.textContent, index, row: visible(summary), receipt: visible(code),
        visible: visible(task), selected: row.getAttribute("aria-current"),
        current: task?.textContent, name: current?.querySelector("strong")?.textContent,
        side: current?.querySelector("strong + span")?.textContent,
        expectedSide: code.closest(".sg-receipt").querySelector("b").textContent,
        step: current?.querySelector(".sg-gate-step")?.textContent,
        settled: meter?.value, total: meter?.max, stop: visible(panel.querySelector("[data-gate-stop]")),
      });
    }
  }
  const observer = new MutationObserver(() => requestAnimationFrame(sample));
  observer.observe(panel, { subtree: true, childList: true, characterData: true, attributes: true });
  return { frames, finish() { observer.disconnect(); return [...frames.values()]; } };
}

async function openGate(t, onTerminal) {
  const seed = await reviewedBatch();
  const runtime = await startIsolatedWorkbenchUiRuntime();
  t.after(() => runtime.stop());
  const browser = await launchIntegrationBrowser(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const posts = [];
  const firstJob = pendingStep();
  await captureJobs(page, posts, firstJob.promise, onTerminal);
  const builder = await openQualificationBuilder(page, runtime);
  await page.evaluate(({ asset, record, assets, workflows }) => {
    localStorage.setItem(assets, JSON.stringify([asset]));
    localStorage.setItem(workflows, JSON.stringify([record]));
  }, seed);
  await builder.locator('[data-workflow-subgraphs="open"]').click();
  await page.locator("[data-subgraph-assets]").click();
  await page.locator("[data-asset-id]").click();
  await prepareLocalRevision(page, seed);
  assert.equal(posts.length, 0);
  await page.locator("[data-workflow-target]").check();
  await page.locator('[data-asset-action="batch"]').click();
  const wizard = page.locator("dialog[data-migration][open]");
  await wizard.locator("[data-migration-next]").click();
  await wizard.locator("[data-migration-gate]").click();
  await page.waitForFunction(() => typeof window.__kyuubikiWorkflowGateLeseControls === "function");
  const grant = await page.evaluateHandle(() => window.__kyuubikiWorkflowGateLeseControls());
  assert.deepEqual(await grant.evaluate(controls => Object.keys(controls).sort()),
    ["gate_next", "gate_part", "gate_report", "gate_start"], "parameter declarations do not grant editing controls");
  const run = name => runPanelLese(page, root, name, null, undefined, grant);
  return { page, wizard, grant, posts, firstJob, seed, run };
}

test("Lese runs one reviewed migration, reconstructs the exported report and loses stale access",
  { skip: !root, timeout: 240_000 }, async t => {
    const { page, wizard, grant, posts, firstJob, seed, run } = await openGate(t);
    const monitor = live ? await wizard.locator(".sg-gate").evaluateHandle(observeProgress) : null;
    const folder = live && process.env.KYUUBIKI_PANEL_SHOTS;
    try {
      const start = await run("check-workflow-gate.lese");
      assert.deepEqual(start, { clicks: 1, value: '{"status":"running"}' });
      assert.deepEqual(await run("check-workflow-gate.lese"), { clicks: 0, value: start.value });
      firstJob.resolve();
      if (folder) {
        await page.waitForFunction(m => m.frames.size >= 15, monitor, { timeout: 90_000 });
        await page.screenshot({ path: folder + "/area-factor-progress.png" });
      }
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
      const reconnected = await page.evaluate(() => {
        const controls = window.__kyuubikiWorkflowGateLeseControls();
        return { enabled: controls.gate_start.read().enabled, report: controls.gate_report.read().value };
      });
      assert.deepEqual(reconnected, { enabled: false, report: header.value },
        "reconnect to the reviewed result, not a second run");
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
      const submitted = posts.map(({ graph, input_artifacts }) => {
        assert.equal(Object.hasOwn(graph, "editor_subgraphs"), false);
        const narrow = graph.nodes.find(node => node.id === "narrow");
        for (const id of ["narrow__r2", "narrow__r3"]) {
          assert.equal(graph.nodes.find(node => node.id === id).config.rules[0].scale, 0.5);
        }
        return [input_artifacts.start.tip_force, narrow.config.rules[0].scale];
      });
      const expected = seed.asset.gate.cases.flatMap(({ inputs }) =>
        [0.5, 0.75].map(scale => [inputs.start.tip_force, scale]));
      assert.deepEqual(submitted.sort(), expected.sort(), "one old and one new solve for every load");
      const stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), seed.workflows);
      assert.deepEqual(stored, [seed.record], "a blocked gate must not migrate the saved workflow");
      const displayed = await wizard.locator("[data-gate-row]").evaluateAll(details => details.map(row => ({
        state: row.dataset.gateRow,
        ids: [...row.querySelectorAll(".sg-receipt code")].map(node => node.textContent),
      })));
      assert.deepEqual(displayed, report.rows.map(row => ({ state: row.state, ids: row.receipts.map(r => r.id) })));
      if (monitor) {
        const frames = await monitor.evaluate(m => m.finish());
        if (folder) {
          await download.saveAs(folder + "/area-factor-live-gate.json");
          await writeFile(folder + "/area-factor-progress.json", JSON.stringify(frames));
          await page.screenshot({ path: folder + "/area-factor-finished.png" });
        }
        t.diagnostic("Rendered: " + frames.length + ", rows in view: " + frames.filter(f => f.row).length +
          ", live ids in header: " + frames.filter(f => f.visible && f.current === f.id).length);
        assert.deepEqual(frames.map(f => f.id), receipts.map(r => r.id));
        for (const [i, frame] of frames.entries()) {
          assert.ok(frame.visible && frame.stop, "visible job and stop control: " + frame.id);
          assert.equal(frame.selected, "step");
          assert.equal(frame.current, frame.id);
          assert.equal(frame.name, report.rows[Math.floor(i / 2)].name);
          assert.equal(frame.side, frame.expectedSide);
          assert.deepEqual([frame.settled, frame.total, frame.step],
            [i, receipts.length, (i + 1) + " / " + receipts.length]);
        }
        assert.equal(await wizard.locator("[data-gate-current]").count(), 0);
        assert.equal(await wizard.locator("[data-gate-row][open]").count(), 1);
      }
      t.diagnostic((live ? "Live" : "Fixture") + ": " + posts.length + " jobs, " + manifest.parts + " parts");
      await page.setViewportSize({ width: 390, height: 730 });
      assert.ok(await wizard.evaluate(async dialog => {
        await new Promise(requestAnimationFrame);
        if (!dialog.querySelector("[data-gate-report].sg-primary") || dialog.querySelector("[data-gate-run].sg-primary")) return false;
        return ["[data-gate-counts] [data-blocked=true]", "[data-gate-run]", "[data-gate-suite]", "[data-gate-report]"].every(selector => {
          const node = dialog.querySelector(selector);
          const box = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        });
      }), "on a narrow screen the report must not be below all twelve cases");
      if (folder) await page.screenshot({ path: folder + "/area-factor-mobile.png" });
      await wizard.locator("[data-migration-back]").click();
      assert.equal(await wizard.locator("[data-migration-next]").isDisabled(), true);
      await page.waitForFunction(() => !window.__kyuubikiWorkflowGateLeseControls);
      await assert.rejects(grant.evaluate(c => c.gate_report.read()), /stale/);
    } finally {
      firstJob.resolve();
      await monitor?.dispose();
      await grant.dispose();
    }
  });

test("operator stops the visible Lese gate before a late terminal receipt; no paired write or release",
  { skip: !root, timeout: 180_000 }, async t => {
    const held = pendingStep(), release = pendingStep();
    const { page, wizard, grant, posts, firstJob, seed, run } = await openGate(t, async job => {
      held.resolve(job);
      await release.promise;
    });
    const folder = live && process.env.KYUUBIKI_PANEL_SHOTS;
    const check = () => run("check-workflow-gate.lese");
    try {
      assert.deepEqual(await check(), { clicks: 1, value: '{"status":"running"}' });
      firstJob.resolve();
      const job = await held.wait("first terminal reply");
      assert.equal(job.status, live ? "completed" : "failed");
      assert.equal(posts.length, 1);
      const stop = wizard.locator("[data-gate-stop]");
      for (const [width, height] of [[1280, 720], [768, 650], [390, 730]]) {
        await page.setViewportSize({ width, height });
        const view = await wizard.evaluate(async panel => {
          await new Promise(requestAnimationFrame);
          const visible = node => {
            const rect = node.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 &&
              node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          };
          const code = panel.querySelector("[data-gate-current] code");
          const stop = panel.querySelector("[data-gate-stop]");
          return { id: code.textContent, stop: visible(stop), receipt: visible(code),
            unclipped: code.scrollWidth <= code.clientWidth, fits: panel.scrollWidth <= panel.clientWidth };
        });
        assert.deepEqual(view, { id: job.job_id, stop: true, receipt: true, unclipped: true, fits: true }, String(width));
      }
      await stop.click();
      if (folder) await page.screenshot({ path: folder + "/area-factor-stop-pending.png" });
      const acknowledged = await stop.isDisabled();
      assert.equal(await wizard.locator("[data-gate-current] code").textContent(), job.job_id);
      assert.equal(await wizard.locator("[data-gate-report]").count(), 0);
      assert.equal(await wizard.locator("[data-migration-back]").isDisabled(), true);
      release.resolve();
      await wizard.locator('[data-gate-row="stopped"]').waitFor({ state: "attached" });
      assert.deepEqual(await check(), { clicks: 0, value: '{"status":"stopped"}' });
      assert.equal(await wizard.locator('.sg-receipt[data-status="unconfirmed"] code').textContent(), job.job_id);
      const fresh = await page.evaluateHandle(() => window.__kyuubikiWorkflowGateLeseControls());
      try {
        assert.equal(await fresh.evaluate(c => c.gate_start.read().enabled), false,
          "reacquiring controls must not create a second execution grant");
        assert.deepEqual(await runPanelLese(page, root, "check-workflow-gate.lese", null, undefined, fresh),
          { clicks: 0, value: '{"status":"stopped"}' });
      } finally {
        await fresh.dispose();
      }
      const stopped = wizard.locator("[data-gate-stopped] code");
      assert.equal(await stopped.textContent(), job.job_id);
      assert.ok(await stopped.evaluate(node => {
        const box = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }), "show unconfirmed id above the scrolling settings");
      assert.equal(await wizard.locator("[data-gate-report]").count(), 0);
      assert.equal(await wizard.locator("[data-gate-current]").count(), 0);
      assert.equal(posts.length, 1);
      assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), seed.workflows), [seed.record]);
      if (folder) await page.screenshot({ path: folder + "/area-factor-stopped.png" });
      await wizard.locator("[data-migration-back]").click();
      assert.equal(await wizard.locator("[data-migration-next]").isDisabled(), true);
      await assert.rejects(grant.evaluate(c => c.gate_report.read()), /stale/);
      t.diagnostic("Stop: " + job.job_id + " · backend " + job.status + " · 1 post · no paired write or release");
      assert.ok(acknowledged, "acknowledge the stop while the last receipt is still withheld");
    } finally {
      firstJob.resolve();
      release.resolve();
      await grant.dispose();
    }
  });
