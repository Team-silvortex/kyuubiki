import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { launchIntegrationBrowser, pendingStep } from "./playwright-browser.shared.mjs";
import { chromium, openQualificationBuilder, workbenchUrl, startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";
import { begin, describe, parameterRunner } from "./workbench-leselang-parameter.shared.mjs";
import { exportWorkflowPackage } from "./workbench-subgraph-package.shared.mjs";
import { conductionPanel } from "./workbench-workflow-conduction.shared.mjs";
import { checkDraftRoundTrip, compareParallelBars, importOutOfOrder, startWithoutAnyEditorMetadata } from "./workbench-workflow-result-views.shared.mjs";

const live = process.env.KYUUBIKI_TRIAL_LIVE_PORT;
const root = process.env.KYUUBIKI_LESELANG_ROOT;
const shots = process.env.KYUUBIKI_PANEL_SHOTS;
const video = live && root && process.env.KYUUBIKI_WORKFLOW_STATIC === "1" && process.env.KYUUBIKI_WORKFLOW_VIDEO;
// Presentation pauses only. Never use a recording delay to decide whether a job or a visit succeeded.
const holdFrame = ms => video ? new Promise(resolve => setTimeout(resolve, ms)) : undefined;
const startWorkbench = () => startIsolatedWorkbenchUiRuntime({
  staticExport: process.env.KYUUBIKI_WORKFLOW_STATIC === "1",
});
const data = { start: { area: 0.01, elements: 4, length: 1, tip_force: 160, youngs_modulus: 210e9 } };
const file = value => ({ name: "load.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) });

const fixture = async name => JSON.parse(await readFile(new URL("../../sdks/rust/fixtures/" + name, import.meta.url)));

// Import exactly what a reader downloads, and catch drift against the SDK.
async function example(name, graph, inputs) {
  const filename = name + ".workflow-package.json";
  const buffer = await readFile(new URL("../../docs/assets/workflows/" + filename, import.meta.url));
  const { workflow } = JSON.parse(buffer);
  assert.deepEqual(workflow.graph, graph);
  assert.deepEqual(Object.fromEntries(Object.entries(workflow.input_artifact_texts)
    .map(([id, json]) => [id, JSON.parse(json)])), inputs);
  return { name: filename, mimeType: "application/json", buffer };
}

async function chooseJson(page, trigger, value) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), trigger.click()]);
  await chooser.setFiles(value);
}

async function importGraph(page, builder, pack) {
  const tools = builder.locator('[data-workflow-builder-tools="secondary"]');
  const notice = builder.locator('[data-workflow-import-message="text"]');
  if (await notice.isVisible()) await notice.getByRole("button").click();
  await tools.locator("summary").click();
  await chooseJson(page, tools.getByRole("menuitem", { name: "Import Graph JSON", exact: true }), pack);
  await notice.locator('[data-workbench-alert-id="workflow-builder-import-success"]').waitFor();
}

function scale(graph) {
  return graph.nodes.find(n => n.id === "narrow").config.rules[0].scale;
}

async function intercept(page, posts, gate, graph, late) {
  if (live) assert.ok(/^\d+$/.test(live) && +live > 0 && +live < 65536);
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/api/v1/operators") {
      if (live) return route.fulfill({ response: await route.fetch({ url: "http://127.0.0.1:" + live + path, maxRedirects: 0 }) });
      const base = await (await route.fetch()).json();
      const extra = new Map();
      for (const node of graph.nodes) {
        const id = node.operator_id;
        if (!id || node.kind === "condition" || base.operators.some(o => o.id === id)) continue;
        extra.set(id, { ...base.operators[0], id, kind: "transform", inputs: node.inputs, outputs: node.outputs });
      }
      return route.fulfill({ json: { ...base, operators: [...base.operators, ...extra.values()] } });
    }
    const submit = request.method() === "POST" && path === "/api/v1/workflows/graph/jobs";
    if (!submit && !(request.method() === "GET" && /^\/api\/v1\/jobs\/[\w-]+$/.test(path))) return route.fallback();
    if (submit) {
      posts.push(request.postDataJSON());
      if (posts.length === 1) await gate.promise;
    }
    if (live) {
      const response = await route.fetch({ url: "http://127.0.0.1:" + live + path, maxRedirects: 0 });
      if (submit && late.hold) await late.block((await response.json()).job.job_id);
      return route.fulfill({ response });
    }
    const job_id = submit ? "fixture-" + posts.length : path.split("/").pop();
    if (submit && late.hold) await late.block(job_id);
    const result = { workflow_id: posts.length === 3 ? "other" : posts.at(-1).graph.id,
      completed_nodes: ["compare", "target", "reached", ...(posts.length === 2 ? ["target__r2"] : [])],
      skipped_nodes: ["exhausted", "target__r3", ...(posts.length === 2 ? [] : ["target__r2"])],
      branch_decisions: posts.length === 2
        ? [{ node_id: "target", chosen_output: "if_false", predicate_result: false },
          { node_id: "target__r2", chosen_output: "if_true", predicate_result: true }]
        : [{ node_id: "target", chosen_output: "if_true", predicate_result: true }],
      artifacts: { "reached.pair": { thin_tip_displacement: posts.length * 320 / 1.05e9, thin_max_stress: posts.length * 64000,
        thick_tip_displacement: posts.length * 160 / 1.05e9, thick_max_stress: posts.length * 32000,
        thin_nodes: [0, 0.1, 1].map(x => ({ x, displacement: x * posts.length * 320 / 1.05e9 })),
        thin_max_strain_energy_density: 0.04, thick_max_strain_energy_density: 0.01 } } };
    return route.fulfill({ status: submit ? 202 : 200, json: { job: submit ? { job_id, status: "queued", progress: 0 }
      : { job_id, status: "completed", progress: 1 }, result: submit ? null : result } });
  });
}

// Re-read the exact job outside the browser intercept. Only a live backend
// can attest to which solver and face-bridge nodes finished.
async function readback(id, graph, expected) {
  assert.match(id, /^[\w-]+$/);
  const response = await fetch("http://127.0.0.1:" + live + "/api/v1/jobs/" + id, {
    redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  assert.ok(response.ok);
  const { job, result } = await response.json();
  assert.equal(job.job_id, id);
  assert.equal(job.status, "completed");
  assert.equal(result.workflow_id, graph.id);
  const active = result.node_runs.filter(row => row.status === "completed" &&
    (row.kind === "solve" || row.task_ir_ref?.operator_kind === "workflow_bridge"));
  assert.deepEqual(active.map(row => row.node_id).sort(), [...expected].sort());
  for (const row of active) {
    const node = graph.nodes.find(n => n.id === row.node_id);
    assert.equal(row.operator_id, node.operator_id);
    assert.equal(row.task_ir_ref.operator_id, node.operator_id);
    assert.equal(row.task_ir_ref.agent_rpc_method, "run_operator_task_ir");
  }
  return result.artifacts;
}

async function confirmedResult(dialog) {
  const state = dialog.locator(".wr-state");
  await dialog.locator('.wr-state:is([data-phase=completed],[data-phase=failed],[data-phase=unconfirmed],[data-phase=blocked])')
    .waitFor({ timeout: 45_000 });
  assert.equal(await state.getAttribute("data-phase"), "completed", await dialog.innerText());
}

async function completed(dialog) {
  await confirmedResult(dialog);
  await dialog.locator(".sg-param input:enabled").first().waitFor();
}

async function checkOutput(dialog, posts, factor, round) {
  await completed(dialog);
  assert.equal(await dialog.locator("[data-wr-branch=target] dd").innerText(), round === 1 ? "if_true" : "if_false");
  if (round === 2) assert.equal(await dialog.locator("[data-wr-branch=target__r2] dd").innerText(), "if_true");
  assert.equal(posts.length, round);
  const job = posts.at(-1);
  assert.equal(scale(job.graph), factor);
  assert.equal(job.graph.editor_subgraphs, undefined);
  assert.equal(job.graph.editor_results, undefined);
  const bars = dialog.locator("[data-wr-widget=bars]");
  assert.equal(await bars.count(), 2, "only the reached branch may render");
  assert.equal(await bars.nth(0).locator("small").innerText(), "µm");
  assert.equal(await bars.nth(1).locator("small").innerText(), "kPa");
  assert.equal(await dialog.locator(".wr-raw[open]").count(), 0);
  assert.deepEqual(job.input_artifacts, data);
  const curve = dialog.locator('[data-wr-widget="xy"]');
  const control = curve.getByRole("slider");
  await control.waitFor();
  const id = await dialog.locator("[data-wr-job]").innerText();
  const nodes = live ? (await readback(id, job.graph, round === 1 ? ["thin", "thick"] :
    ["thin", "thick", "thin__r2", "thick__r2"]))["reached.pair"].thin_nodes :
    [0, 0.1, 1].map(x => ({ x, displacement: x * round * 320 / 1.05e9 }));
  const locations = await curve.locator("polyline").evaluate(el => Array.from(el.points, p => p.x));
  assert.equal(locations.length, nodes.length);
  assert.equal(await control.inputValue(), String(nodes.length - 1));
  for (const [i, { x, displacement }] of nodes.entries()) {
    await control.press(i === 0 ? "Home" : "ArrowRight");
    assert.ok(Math.abs((locations[i] - locations[0]) / (locations.at(-1) - locations[0]) - x) < 1e-5);
    assert.equal(await curve.locator("data").first().getAttribute("value"), String(x * 1e3));
    assert.equal(await curve.locator("data").last().getAttribute("value"), String(displacement * 1e6));
  }
  await control.evaluate(el => el.blur());
  if (shots) await dialog.screenshot({ path: shots + "/workflow-run-" + round + ".png" });
  const fields = dialog.locator(".wr-values").filter({ hasText: "reached.pair" });
  assert.equal(await fields.locator("[data-field=thin_tip_displacement]").count(), 1, await dialog.innerText());
  const value = async key => Number(await fields.locator('[data-field="' + key + '"] data').getAttribute("value"));
  assert.ok(Math.abs(await value("thin_tip_displacement") - round * 320 / 1.05e9) < 1e-16);
  assert.ok(Math.abs(await value("thin_max_stress") - round * 64000) < 1e-6);
  for (const key of ["thin_tip_displacement", "thick_tip_displacement", "thin_max_stress", "thick_max_stress"]) {
    const point = bars.locator('[data-wr-path="/' + key + '"]');
    assert.ok(await point.isVisible());
    const raw = await value(key);
    assert.equal(Number(await point.getAttribute("data-native")), raw);
    assert.equal(Number(await point.getAttribute("value")), key.endsWith("stress") ? raw / 1000 : raw * 1e6);
  }
  return id;
}

test("workflow library runs public parameters, isolates changes and transfers to the draft only on request",
  { timeout: 180_000 }, async t => {
    const { graph } = await fixture("load-ramp.workflow.json");
    const pack = await example("bar-load-ramp", graph, data);
    const runtime = await startWorkbench();
    t.after(() => runtime.stop());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1380, height: 880 } });
    page.setDefaultTimeout(10_000);
    const posts = [], gate = pendingStep();
    t.after(() => gate.resolve());
    const accepted = pendingStep(), release = pendingStep();
    const late = { hold: false, async block(id) {
      accepted.resolve(id);
      await release.wait("release of accepted job", 30_000);
    } };
    t.after(() => release.resolve());
    await intercept(page, posts, gate, graph, late);
    const key = "kyuubiki.workbench.workflowLibrary.v1";
    const builder = await openQualificationBuilder(page, runtime);
    if (live) await importGraph(page, builder, pack);
    else await importOutOfOrder(page, builder, pack, { chooseJson, importGraph });
    const draft = builder.locator('[data-workflow-builder-action="run-draft"]');
    const promote = builder.locator('[data-workflow-builder-action="promote-draft"]');
    assert.ok(await promote.isEnabled(), (await builder.innerText()).slice(0, 400));
    assert.ok(await draft.isEnabled(), (await builder.innerText()).slice(0, 400));
    await draft.click();
    const imported = page.locator('dialog[data-workflow-run-panel="draft"][open]');
    await imported.waitFor();
    assert.ok(await imported.locator("[data-wr-submit]").isEnabled(), await imported.innerText());
    await imported.locator("[data-wr-input]").dispatchEvent("cancel", { bubbles: true, cancelable: false });
    assert.ok(await imported.isVisible(), "cancelling input selection should not close the draft");
    assert.ok(await imported.locator("[data-wr-submit]").isEnabled());
    assert.equal(posts.length, 0);
    assert.equal(await imported.locator("[data-field=tip_force]").innerText(), "160");
    await imported.locator("[data-wr-edit]").click();
    await builder.locator('[data-workflow-builder-tools="secondary"] summary').click();
    await promote.click();
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key) ?? "[]").length === 1, key);
    const [record] = JSON.parse(await page.evaluate(key => localStorage.getItem(key), key));
    assert.equal(record.inputArtifactTexts, undefined);
    assert.ok(!JSON.stringify(record).includes('"tip_force":160'));
    assert.equal(record.graph.editor_subgraphs[0].parameters[0].name, "Round 1 area factor");
    assert.deepEqual(record.graph.editor_results, JSON.parse(pack.buffer).workflow.editor_results);
    assert.equal(posts.length, 0);
    await page.goto(workbenchUrl(runtime), { waitUntil: "networkidle", timeout: 60_000 });
    await page.locator('[aria-label="workbench-rail:workflow"]').click();
    await page.locator('[data-workflow-surface-tab="catalog"]').click();
    await page.locator('[data-workflow-catalog-search="query"]').fill(record.name);
    const launch = page.locator('[data-workflow-catalog-id="' + record.id + '"] [data-workflow-catalog-action="run"]');
    await launch.click();
    const dialog = page.locator("dialog[data-workflow-run-panel][open]");
    await dialog.waitFor();
    if (shots) await dialog.screenshot({ path: shots + "/workflow-run-start.png" });
    assert.equal(await dialog.getAttribute("data-workflow-run-panel"), "catalog");
    const factor = dialog.locator('.sg-param input[type=number]');
    const run = dialog.locator("[data-wr-submit]");
    const upload = dialog.locator("[data-wr-input]");
    const load = value => chooseJson(page, dialog.locator(".wr-file span"), file(value));
    assert.equal(await factor.inputValue(), "0.5");
    assert.ok(await run.isDisabled());
    assert.equal(await dialog.locator("[data-field=tip_force]").count(), 0);
    await load(data);
    await dialog.locator('[data-field=tip_force]').waitFor();
    await load({ ...data, old: {} });
    await dialog.locator("[role=alert]").waitFor();
    assert.ok(await run.isDisabled());
    assert.equal(await dialog.locator("[data-field=tip_force]").count(), 0);
    await load(data);
    await dialog.locator('[data-field=tip_force]').waitFor();
    await factor.fill("0.86");
    assert.ok(await run.isDisabled());
    assert.equal(await factor.getAttribute("aria-invalid"), "true");
    assert.equal(await dialog.locator(".wr-warning").innerText(), "0.25 ≤ Round 1 area factor ≤ 0.85 · ×");
    assert.equal(await describe(page), null);
    await factor.press("Tab");
    assert.equal(await describe(page), null, "invalid input blocks a new Lese visit after blur");
    await factor.fill("0.5");
    assert.equal(await describe(page), null, "manual edit owns the field");
    await factor.press("Enter");
    const card = await describe(page);
    assert.deepEqual(card.fields.map(f => f.name), ["Round 1 area factor"]);
    const grant = { binding: card.binding, name: card.fields[0].name, access: "propose" };
    assert.equal(posts.length, 0);
    const posted = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/workflows/graph/jobs"));
    assert.ok(await run.isEnabled(), await dialog.innerText());
    await run.click();
    await posted;
    assert.ok(await run.isDisabled());
    assert.ok(await upload.isDisabled());
    assert.equal(await describe(page), null, "the running graph is not editable");
    await assert.rejects(begin(page, grant), /parameter:stale/);
    gate.resolve();
    const id = await checkOutput(dialog, posts, 0.5, 1);
    await assert.rejects(begin(page, grant), /parameter:stale/, "completion cannot reactivate a pre-run grant");
    if (shots) await dialog.screenshot({ path: shots + "/workflow-run-completed.png" });
    await checkDesignCancel(page, dialog, id, posts);
    await dialog.locator("[data-wr-edit]").click();
    await page.locator('[data-workflow-builder-action="run-draft"]').click();
    assert.equal(await dialog.getAttribute("data-workflow-run-panel"), "draft");
    assert.equal(await dialog.locator('[data-field=tip_force]').innerText(), "160");
    await checkDraftRoundTrip(page, dialog, posts, id);
    if (root) {
      const runner = await parameterRunner(page, root);
      await runner.visit("Round 1 area factor", "0.75", async (r, confirm) => {
        assert.equal(r.phase, "prepared");
        assert.equal(await factor.inputValue(), "0.5");
        assert.equal((await confirm()).actual, 0.75);
      });
    } else await factor.fill("0.75");
    assert.equal(posts.length, 1);
    await run.click();
    const nextId = await checkOutput(dialog, posts, 0.75, 2);
    assert.notEqual(id, nextId);
    t.diagnostic(JSON.stringify({ live: !!live, vm: !!root, id, nextId, posts: posts.length }));
    if (shots) await dialog.screenshot({ path: shots + "/workflow-run-draft.png" });
    if (live && process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS === "1") {
      await dialog.screenshot({ path: "docs/assets/screenshots/workbench-workflow-run.png" });
    }
    await page.setViewportSize({ width: 390, height: 710 });
    await page.evaluate(() => window.__kyuubikiPwdt.invoke("settings/patch", { language: "ar" }));
    await page.waitForSelector('dialog.wr-panel[dir="rtl"]');
    await dialog.locator(".wr-foot", { hasText: "التغييرات" }).waitFor();
    assert.equal(await dialog.locator("[data-wr-job]").innerText(), nextId);
    assert.equal(await factor.inputValue(), "0.75");
    assert.ok(await dialog.evaluate(el => [el, ...el.querySelectorAll(".wr-body, .wr-read, .wr-edit, .wr-foot")].every(
      item => item.scrollWidth <= item.clientWidth + 1)));
    assert.deepEqual(await dialog.locator("td, th, button").evaluateAll(cells => cells
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent)), []);
    for (const control of [factor, dialog.locator("[data-wr-close]"), dialog.locator("[data-wr-history]")]) {
      assert.ok(await control.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), "key controls stay reachable in compact RTL");
    }
    assert.ok(await dialog.locator(".wr-state").evaluate(el => el.offsetHeight < 2 * parseFloat(getComputedStyle(el).fontSize)),
      "a short status fits on one line");
    if (shots) await dialog.screenshot({ path: shots + "/workflow-run-ar.png" });
    if (!live) {
      await factor.fill("0.55");
      assert.equal(await dialog.locator('[data-field=thin_tip_displacement]').count(), 0);
      await run.click();
      await dialog.locator(".wr-state[data-phase=unconfirmed]").waitFor();
      assert.equal(await run.count(), 0);
      assert.ok(await dialog.locator("[data-wr-history]").isEnabled());
      assert.equal(posts.length, 3);
      await dialog.locator("[data-wr-close]").click();
      await page.locator('[data-wr-resume][data-phase="unconfirmed"]').click();
      await dialog.locator(".wr-state[data-phase=unconfirmed]").waitFor();
      assert.equal(await run.count(), 0);
      assert.ok(await factor.isDisabled());
      assert.equal(posts.length, 3, "unconfirmed means inspect, not retry");
    }
    const inspected = await dialog.locator("[data-wr-job]").innerText();
    await dialog.locator("[data-wr-history]").click();
    const current = page.locator('[data-workflow-run-id="' + inspected + '"]');
    await current.waitFor({ state: "visible" });
    assert.equal(await current.locator("code").first().innerText(), inspected);
    assert.equal(await page.locator("[data-workflow-run-id]").first().getAttribute("data-workflow-run-id"), inspected);
    await page.setViewportSize({ width: 1380, height: 880 });
    await page.locator('[data-workflow-surface-tab="catalog"]').click();
    await page.locator('[data-workflow-catalog-search="query"]').fill(record.name);
    await launch.click();
    assert.equal(await factor.inputValue(), "0.5");
    assert.ok(await run.isDisabled());
    await load(data);
    await dialog.locator('[data-field=tip_force]').waitFor();
    const prior = posts.length;
    late.hold = true;
    await run.click();
    const lateId = await accepted.wait("Orchestra accepted the job");
    const poll = page.waitForRequest(req => req.method() === "GET" && req.url().endsWith("/jobs/" + lateId));
    try {
      await dialog.locator("[data-wr-close]").click();
      await dialog.waitFor({ state: "detached" });
      assert.equal(await describe(page), null, "a closed panel has no visible fields");
      await page.locator('[data-wr-resume][data-phase="pending"]').click();
      await dialog.locator('.wr-state[data-phase="pending"]').waitFor();
      assert.equal(await dialog.locator("[data-wr-job]").count(), 0);
      assert.equal(await factor.inputValue(), "0.5");
      assert.equal(await dialog.locator("[data-field=tip_force]").innerText(), "160");
      assert.ok(await run.isDisabled());
      assert.equal(await describe(page), null);
      await dialog.locator("[data-wr-close]").click();
      await dialog.waitFor({ state: "detached" });
    } finally { release.resolve(); }
    await poll;
    await launch.waitFor({ state: "visible" });
    await page.locator('[data-workflow-surface-tab="runs"]').click();
    await page.locator('[data-workflow-run-id="' + lateId + '"][data-workflow-run-status="completed"]').waitFor();
    const retained = page.locator('[data-wr-resume][data-phase="completed"]');
    await retained.waitFor();
    await page.locator('[aria-label="workbench-rail:model"]').click();
    await retained.waitFor({ state: "hidden" });
    await page.locator('[aria-label="workbench-rail:workflow"]').click();
    if (shots) await retained.screenshot({ path: shots + "/recall.png" });
    await retained.click();
    await completed(dialog);
    assert.equal(await dialog.locator("[data-wr-job]").innerText(), lateId);
    await dialog.locator(".wr-edit > details:not([open]) > summary").click();
    const forceReadback = dialog.locator("[data-field=tip_force]");
    await forceReadback.waitFor({ state: "visible" });
    assert.equal(await forceReadback.innerText(), "160");
    if (shots) await dialog.screenshot({ path: shots + "/receipt.png" });
    assert.equal(await dialog.locator("[data-wr-widget=bars]").count(), 2);
    assert.equal(await run.count(), 0);
    assert.equal(posts.length, prior + 1, "reattaching a view never submits");
    await dialog.locator("[data-wr-history]").click();
    assert.equal(posts.length, prior + 1);
    if (live) {
      const pair = ["thin", "thick"];
      assert.notEqual(record.id, graph.id);
      for (const post of posts) assert.equal(post.graph.id, record.id);
      const first = await readback(id, posts[0].graph, pair);
      await readback(nextId, posts[1].graph, [...pair, "thin__r2", "thick__r2"]);
      const lateResult = await readback(lateId, posts[2].graph, pair);
      assert.deepEqual(lateResult["reached.pair"], first["reached.pair"]);
    }
    t.diagnostic(JSON.stringify({ lateId, posts: posts.length }));
    const stored = JSON.parse(await page.evaluate(key => localStorage.getItem(key), key));
    assert.equal(scale(stored[0].graph), 0.5);
    assert.deepEqual(stored, [record]);
    if (!live) {
      await checkSiblingGroups(page, builder, pack);
      await startWithoutAnyEditorMetadata(page, builder, pack, { importGraph, file, shots });
      assert.equal(posts.length, prior + 1);
    } else {
      late.hold = false;
      const pair = await compareParallelBars(page, builder, await fixture("parallel-bars.workflow.json"), posts,
        { importGraph, file, shots, readback });
      t.diagnostic(JSON.stringify({ parallel: pair }));
      const thermal = await conductionPanel(page, builder, posts, { importGraph, file, shots, readback, confirmedResult });
      t.diagnostic(JSON.stringify({ thermal }));
    }
  });



async function checkSiblingGroups(page, builder, pack) {
  await page.evaluate(() => window.__kyuubikiPwdt.invoke("settings/patch", { language: "en" }));
  await page.locator('[data-workflow-surface-tab="builder"]').click();
  const variant = JSON.parse(pack.buffer);
  const { workflow } = variant;
  delete workflow.input_artifact_texts;
  variant.runtime_manifest.included_input_text_node_ids = [];
  workflow.editor_subgraphs.push({
    id: "group_2", name: "Thick bar", members: ["wide", "thick"],
    inputs: [{ name: "model", node: "wide", port: "model" }],
    outputs: [{ name: "result", node: "thick", port: "result" }],
    parameters: [{ name: "Round 1 area factor", node: "wide", path: ["rules", "0", "scale"],
      numeric: { unit: "×", min: 0.9, max: 1.5 } }],
  });
  await importGraph(page, builder, file(variant));
  assert.ok(await builder.locator('[data-workflow-builder-action="promote-draft"]').isDisabled());
  await builder.locator('[data-workflow-builder-action="run-draft"]').click();
  const dialog = page.locator("dialog[data-workflow-run-panel][open]");
  await dialog.waitFor();
  assert.ok(await dialog.locator("[data-wr-submit]").isDisabled());
  const selector = dialog.locator(".wr-section-head select");
  const control = dialog.getByLabel("Round 1 area factor", { exact: true });
  assert.equal(await control.inputValue(), "0.5");
  await control.fill("0.95");
  assert.ok(await selector.isDisabled(), "cannot hide an invalid field");
  await control.fill("0.65");
  await control.press("Enter");
  const thin = await describe(page);
  assert.equal(thin.instance, "group_1");
  await selector.selectOption("group_2");
  assert.equal(await control.inputValue(), "1");
  assert.equal((await describe(page)).instance, "group_2");
  await assert.rejects(begin(page, { binding: thin.binding, name: thin.fields[0].name, access: "propose" }), /parameter:stale/);
  await dialog.locator(".wr-section-head button").click();
  assert.equal(await selector.inputValue(), "group_1");
  assert.equal(await control.inputValue(), "0.5");
  await selector.selectOption("group_2");
  assert.equal(await control.inputValue(), "1");
  await dialog.locator("[data-wr-close]").click();
}

async function checkDesignCancel(page, dialog, id, posts) {
  const card = await describe(page);
  assert.ok(card);
  await dialog.locator("[data-wr-design]").click();
  const editor = page.locator("dialog[data-wr-designer][open]");
  await editor.waitFor();
  assert.equal(await describe(page), null, "editing the layout hides the parameter surface from Lese");
  await editor.locator('[data-wr-kind="line"]').click();
  await editor.locator("[data-wr-unit]").selectOption("nm");
  const line = editor.locator('[data-wr-widget="line"]');
  assert.equal(await line.locator("small").innerText(), "nm");
  assert.ok(await line.locator("svg polyline").isVisible());
  const cursor = editor.locator(".wr-profile .wr-sample");
  await cursor.getByRole("slider").waitFor();
  assert.ok(await cursor.evaluate(el => {
    const ys = [...el.children].map(c => {
      const r = c.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    return ys.length === 4 && Math.max(...ys) - Math.min(...ys) < 2 && el.scrollWidth <= el.clientWidth + 1;
  }), "the preview slider and both coordinate readings share a row at desktop width");
  const first = line.locator("data").first();
  assert.equal(Number(await first.getAttribute("value")), Number(await first.getAttribute("data-native")) * 1e9);
  await editor.locator("[data-wr-pointer]").first().fill("/not_in_receipt");
  const source = editor.locator("[data-wr-source]");
  assert.equal(await source.inputValue(), "", "an unknown field cannot borrow the old unit");
  assert.ok(await editor.locator("[data-wr-accept]").isDisabled());
  await source.selectOption("m");
  await editor.locator("[data-wr-unit]").selectOption("nm");
  assert.equal(await editor.locator('[data-wr-widget="missing"]').count(), 1);
  assert.equal(await line.count(), 0, "no interpolation through an unconfirmed value");
  await editor.locator("[data-wr-cancel]").click();
  await editor.waitFor({ state: "detached" });
  assert.equal(await dialog.locator('[data-wr-widget="bars"]').count(), 2);
  assert.equal(await dialog.locator("[data-wr-job]").innerText(), id);
  assert.equal(posts.length, 1);
  await assert.rejects(begin(page, { binding: card.binding, name: card.fields[0].name, access: "propose" }), /parameter:stale/);
}

async function painted(canvas) {
  return canvas.evaluate(async c => {
    const deadline = performance.now() + 2000;
    const frame = () => new Promise(r => requestAnimationFrame(r));
    await frame();
    do {
      await frame();
      if (!c.isConnected) return null;
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      let painted = 0, checksum = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue;
        painted++;
        checksum = Math.imul(checksum ^ data[i], 31) + i | 0;
      }
      if (painted > 2000) return checksum;
    } while (performance.now() < deadline);
    return null;
  });
}

async function checkView(page, canvas) {
  const original = await painted(canvas);
  assert.notEqual(original, null);
  const { x, y, width, height } = await canvas.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width * .7, y + height * .6, { steps: video ? 45 : 5 });
  await page.mouse.up();
  const rotated = await painted(canvas);
  assert.notEqual(rotated, null);
  assert.notEqual(rotated, original);
  await holdFrame(750);
  await canvas.press("Home");
  assert.equal(await painted(canvas), original);
  await canvas.evaluate(el => el.blur());
}

async function styleReadback(page, dialog, posts, doubled) {
  await holdFrame(950);
  await dialog.locator("[data-wr-design]").click();
  const editor = page.locator("dialog[data-wr-designer][open]");
  await editor.locator("[data-wr-index='2']").click();
  await holdFrame(900);
  await editor.locator("[data-wr-solid-field]").selectOption("von_mises_stress");
  await editor.locator("[data-wr-scale]").fill("0");
  await editor.locator("[data-wr-title]").fill("Element stress");
  const stress = editor.locator('canvas[data-wr-surface="von_mises_stress"]');
  await stress.waitFor();
  assert.notEqual(await painted(stress), null);
  assert.equal(await editor.locator(".wr-legend data").last().getAttribute("value"), String(doubled.stress));
  assert.ok(await editor.locator("option").filter({ hasText: /^MPa$/ }).count() > 0);
  await holdFrame(1350);
  if (shots) await editor.screenshot({ path: shots + "/workflow-run-designer.png" });
  if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS === "1")
    await editor.screenshot({ path: "docs/assets/screenshots/workbench-workflow-result-designer.png" });
  await editor.locator("[data-wr-new]").selectOption("metric");
  await editor.locator("[data-wr-add]").click();
  await editor.locator("[data-wr-title]").fill("Peak displacement");
  const use = editor.locator("[data-wr-accept]");
  assert.ok(await use.isDisabled(), "duplicate names in a single output are rejected");
  await editor.locator("[data-wr-title]").fill("Peak stress");
  await editor.locator("[data-wr-pointer]").fill("/max_von_mises_stress");
  assert.equal(await editor.locator("[data-wr-source]").inputValue(), "Pa");
  await editor.locator("[data-wr-unit]").selectOption("kPa");
  await editor.getByRole("button", { name: "Move up", exact: true }).click();
  await holdFrame(950);
  await use.click();
  await editor.waitFor({ state: "detached" });
  assert.equal(await dialog.locator("[data-wr-job]").innerText(), doubled.id);
  assert.equal(await dialog.locator('[data-wr-path="/max_von_mises_stress"]').getAttribute("value"), String(doubled.stress / 1000));
  const close = dialog.locator("[data-wr-close]");
  const resume = page.locator('[data-wr-resume][data-phase="completed"]');
  const loadX = dialog.getByLabel("x_max · FX", { exact: true });
  const before = await describe(page);
  await holdFrame(1650);
  await close.click();
  await resume.scrollIntoViewIfNeeded();
  await holdFrame(1450);
  await resume.click();
  assert.equal(await dialog.locator("[data-wr-job]").innerText(), doubled.id);
  assert.equal(await loadX.inputValue(), "4");
  assert.equal(await dialog.locator('[data-wr-path="/max_von_mises_stress"]').getAttribute("value"), String(doubled.stress / 1000));
  assert.notEqual(await painted(dialog.locator('canvas[data-wr-surface="von_mises_stress"]')), null);
  assert.notEqual((await describe(page)).binding, before.binding);
  assert.equal(posts.length, 2, "the edited stress view survives without another solve");
  if (shots) await dialog.screenshot({ path: shots + "/reopened-stress.png" });
  if (process.env.KYUUBIKI_WORKFLOW_RECALL_SHOTS === "1")
    await dialog.screenshot({ path: "docs/assets/screenshots/workbench-workflow-recall.png" });
  const metrics = dialog.locator('[data-wr-widget="metric"]');
  const [a, b, c] = await metrics.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().width));
  assert.ok(Math.abs(a - b) < 1 && c > a + b, "the single metric fills the row below the viewport");
  await holdFrame(2600);
}

async function saveDesign(page, dialog, builder, posts, doubled) {
  const close = dialog.locator("[data-wr-close]");
  const resume = page.locator('[data-wr-resume][data-phase="completed"]');
  const loadX = dialog.getByLabel("x_max · FX", { exact: true });
  const editor = page.locator("dialog[data-wr-designer][open]");
  const apply = dialog.locator("[data-wr-edit]");
  let warning;
  page.once("dialog", async prompt => { warning = prompt.message(); await prompt.dismiss(); });
  await apply.click();
  assert.match(warning, /Replace the current draft/);
  assert.ok(await dialog.isVisible());
  await close.click();
  await builder.locator('[data-workflow-builder-action="run-draft"]').click();
  assert.equal(await loadX.inputValue(), "2", "dismissal leaves the original design untouched");
  assert.equal(await dialog.locator("[data-wr-job]").count(), 0);
  await close.click();
  await resume.click();
  page.once("dialog", prompt => prompt.accept());
  await apply.click();
  const pack = await exportWorkflowPackage(page, builder);
  const { workflow } = JSON.parse(pack.buffer);
  assert.deepEqual(workflow.graph, posts.at(-1).graph);
  assert.equal(workflow.editor_results.items[2].field, "von_mises_stress");
  assert.equal(workflow.editor_results.items[3].unit, "kPa");
  assert.equal(workflow.editor_results.items[4].kind, "bars");
  assert.ok(!pack.buffer.toString().includes(doubled.id), "no result data in the reusable package");
  await importGraph(page, builder, pack);
  await builder.locator("[data-wr-design]").click();
  await editor.locator("[data-wr-index='2']").click();
  assert.equal(await editor.locator("[data-wr-solid-field]").inputValue(), "von_mises_stress");
  assert.equal(await editor.locator("[data-wr-scale]").inputValue(), "0");
  assert.equal(await editor.locator("[data-wr-widget]").count(), 0, "a fresh draft previews no old data");
  await editor.locator("[data-wr-cancel]").click();
  assert.equal(posts.length, 2, "styling, export and import never schedule a solve");
}

async function solidInputs() {
  const seed = await fixture("solid-tetra-unloaded-box.json");
  const graph = await fixture("solid-tetra-adjacent-faces.workflow.json");
  const pack = await example("solid-adjacent-faces", graph, { seed });
  const faces = graph.nodes.find(n => n.id === "faces").config.faces;
  const fields = faces.flatMap(face => ["X", "Y", "Z"].map(axis => ({ name: face.side + " · F" + axis })));
  return { graph, seed, pack, fields, forces: faces.flatMap(face => face.total_force_n) };
}

async function checkSolid(job, posts, seed, multiplier, dialog) {
  assert.equal(job.graph.editor_subgraphs, undefined);
  assert.equal(job.graph.editor_results, undefined);
  assert.deepEqual(job.input_artifacts, { seed });
  const forces = job.graph.nodes.find(n => n.id === "faces").config.faces.flatMap(face => face.total_force_n);
  assert.deepEqual(forces, [2, -4, 3, 6, 1, -2].map(x => multiplier * x));
  await completed(dialog);
  assert.equal(posts.length, multiplier);
  const value = async key => {
    const entry = dialog.locator('.wr-read [data-field="' + key + '"] data');
    assert.ok(await entry.isVisible(), await dialog.innerText());
    return JSON.parse(await entry.getAttribute("value"));
  };
  const raw = dialog.locator(".wr-raw > summary");
  await raw.click();
  const applied = await value("equilibrium.applied_force");
  const reaction = await value("equilibrium.reaction_force");
  assert.deepEqual(applied, [8, -3, 1].map(x => multiplier * x));
  assert.equal(reaction.length, 3);
  for (const [i, v] of applied.entries()) assert.ok(Math.abs(v + reaction[i]) < 1e-9);
  const u = await value("max_displacement"), energy = await value("total_strain_energy");
  assert.ok(u > 0 && energy > 0);
  const id = await dialog.locator("[data-wr-job]").innerText();
  const stored = (await readback(id, job.graph, ["faces", "solid"]))["output.result"];
  assert.equal(stored.max_displacement, u);
  assert.equal(stored.total_strain_energy, energy);
  assert.deepEqual(stored.equilibrium.applied_force, applied);
  assert.deepEqual(stored.equilibrium.reaction_force, reaction);
  await raw.click();
  const values = dialog.locator(".wr-results");
  assert.equal(await values.locator('[data-wr-path="/max_displacement"]').getAttribute("value"), String(u * 1e9));
  assert.equal(await values.locator('[data-wr-path="/total_strain_energy"]').getAttribute("value"), String(energy * 1e9));
  for (const [i, force] of reaction.entries())
    assert.equal(Number(await values.locator('[data-wr-path="/equilibrium/reaction_force/' + i + '"]').getAttribute("value")), force);
  const canvas = values.locator('canvas[data-wr-surface="displacement"]');
  await canvas.waitFor();
  assert.equal(await canvas.getAttribute("data-faces"), "12");
  assert.equal(await values.locator(".wr-legend data").last().getAttribute("value"), String(u * 1e9));
  return { id, u, energy, applied, reaction, stress: stored.max_von_mises_stress };
}

test("the same run form binds six force components from an SDK solid package",
  { timeout: 180_000 }, async t => {
    const { graph, seed, pack, fields, forces } = await solidInputs();
    const runtime = await startWorkbench();
    t.after(() => runtime.stop());
    const browser = await launchIntegrationBrowser(chromium);
    t.after(() => browser.close());
    const viewport = { width: 1380, height: 880 };
    const page = await browser.newPage({ viewport, recordVideo: video ? { dir: video, size: viewport } : undefined });
    page.setDefaultTimeout(10_000);
    const posts = [];
    await intercept(page, posts, { promise: Promise.resolve() }, graph, { hold: false });
    const builder = await openQualificationBuilder(page, runtime);
    await importGraph(page, builder, pack);
    const draft = builder.locator('[data-workflow-builder-action="run-draft"]');
    assert.ok(await draft.isEnabled(), (await builder.innerText()).slice(0, 650));
    await draft.click();
    const dialog = page.locator('dialog[data-workflow-run-panel="draft"][open]');
    await dialog.locator('[data-field="nodes"]').waitFor();
    const run = dialog.locator("[data-wr-submit]");
    assert.ok(await run.isEnabled(), await dialog.innerText());
    assert.equal(await dialog.locator(".sg-param").count(), 6);
    for (const [i, { name }] of fields.entries()) {
      assert.equal(await dialog.getByLabel(name, { exact: true }).inputValue(), String(forces[i]));
    }
    assert.equal(posts.length, 0);
    async function solve(multiplier) {
      const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/workflows/graph/jobs"));
      await run.click();
      const job = (await request).postDataJSON();
      return checkSolid(job, posts, seed, multiplier, dialog);
    }
    await holdFrame(1350);
    const baseline = live && await solve(1);
    await holdFrame(1950);
    const runner = root && await parameterRunner(page, root);
    for (const [i, { name }] of fields.entries()) {
      const factor = 2 * forces[i];
      if (runner) {
        await runner.visit(name, String(factor), async (receipt, confirm) => {
          assert.equal(receipt.before, forces[i]);
          assert.equal(receipt.numeric.unit, "N");
          assert.equal((await confirm()).actual, factor);
          await holdFrame(580);
        });
      } else {
        const control = dialog.getByLabel(name, { exact: true });
        await control.fill(String(factor));
        await control.press("Enter");
      }
      assert.equal(await dialog.getByLabel(name, { exact: true }).inputValue(), String(factor));
    }
    assert.equal(posts.length, live ? 1 : 0);
    if (!live) {
      await dialog.locator("[data-wr-close]").click();
      await draft.click();
      assert.equal(await dialog.getByLabel(fields[0].name, { exact: true }).inputValue(), "2");
      return;
    }
    await holdFrame(850);
    const doubled = await solve(2);
    assert.notEqual(baseline.id, doubled.id);
    assert.ok(Math.abs(doubled.u / baseline.u - 2) < 1e-9);
    assert.ok(Math.abs(doubled.energy / baseline.energy - 4) < 1e-9);
    t.diagnostic(JSON.stringify({ visits: runner?.completed, baseline, doubled }));
    await holdFrame(1500);
    await checkView(page, dialog.locator("canvas[data-wr-surface]"));
    if (shots) await dialog.screenshot({ path: shots + "/workflow-run-solid.png" });
    if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS === "1") {
      await dialog.screenshot({ path: "docs/assets/screenshots/workbench-workflow-run-solid.png" });
    }
    await styleReadback(page, dialog, posts, doubled);
    await page.evaluate(() => window.__kyuubikiPwdt.invoke("settings/patch", { language: "zh" }));
    await dialog.locator(".wr-state", { hasText: "已完成" }).waitFor();
    assert.equal(await dialog.locator("[data-wr-history]").innerText(), "查看运行记录");
    assert.equal(await dialog.locator("[data-wr-job]").innerText(), doubled.id);
    for (const [i, { name }] of fields.entries()) {
      assert.equal(await dialog.getByLabel(name, { exact: true }).inputValue(), String(2 * forces[i]));
    }
    assert.equal(await dialog.locator('[data-field="total_strain_energy"] data').getAttribute("value"), String(doubled.energy));
    if (shots) await dialog.screenshot({ path: shots + "/workflow-run-solid-zh.png" });
    await page.setViewportSize({ width: 390, height: 710 });
    await dialog.locator(".wr-raw > summary").click();
    await dialog.locator('[data-field="equilibrium.reaction_force"]').scrollIntoViewIfNeeded();
    assert.ok(await dialog.evaluate(el => [el, ...el.querySelectorAll(".wr-body, .wr-read, .wr-edit, .wr-foot, dd, dt")].every(
      item => item.scrollWidth <= item.clientWidth + 1)));
    assert.equal(posts.length, 2);
    if (shots) await dialog.screenshot({ path: shots + "/workflow-run-solid-compact.png" });
    await page.setViewportSize({ width: 1380, height: 880 });
    await page.evaluate(() => window.__kyuubikiPwdt.invoke("settings/patch", { language: "en" }));
    await dialog.locator(".wr-state", { hasText: "Completed" }).waitFor();
    await saveDesign(page, dialog, builder, posts, doubled);
    if (video) {
      const file = await page.video().path();
      await page.close();
      t.diagnostic(JSON.stringify({ recording: basename(file) }));
    }
  });
