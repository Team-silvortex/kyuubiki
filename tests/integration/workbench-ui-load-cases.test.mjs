import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { runPython } from "./workbench-pwdt-script.shared.mjs";
import { verifyLiveBeamDesign, verifyEnvelopeControls } from "./workbench-beam-design-live.shared.mjs";
import { installProjectWorkbenchTestHooks, invoke, openSavedModels, openWorkbench, runtime, usingWorkbench }
  from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();

const kinds = { truss_3d: "Truss3d", truss_2d: "Truss2d", frame_2d: "Frame" };
function bar(kind) {
  if (kind === "beam_1d") return {
    nodes: [0, 0.1, 0.2].map((x, i) => ({ id: "n" + i, x, fix_y: !i, fix_rz: !i, load_y: i === 2 ? -1 : 0, moment_z: 0 })),
    elements: [0, 1].map(i => ({
      id: "span" + i, node_i: i, node_j: i + 1, youngs_modulus: 69e9,
      moment_of_inertia: 0.02 * 0.004 ** 3 / 12, section_modulus: 0.02 * 0.004 ** 2 / 6, distributed_load_y: 0,
    })),
  };
  return {
    nodes: [0, 1, 2].map((x, i) => ({
      id: "n" + i, x, y: 0, fix_x: !i, fix_y: true, load_x: i === 2 ? 1000 : 0, load_y: 0,
      ...(kind === "truss_3d" ? { z: 0, fix_z: true, load_z: 0 } : {}),
      ...(kind === "frame_2d" ? { fix_rz: true, moment_z: 0 } : {}),
    })),
    elements: [0, 1].map(i => ({ id: "bar" + i, node_i: i, node_j: i + 1, area: 0.001, youngs_modulus: 200e9,
      ...(kind === "frame_2d" ? { moment_of_inertia: 1e-6, section_modulus: 1e-4 } : {}) })),
  };
}

const field = (page, key) => page.locator("[data-case-" + key + "]");
const save = (page, name) => invoke(page, "state/saveLoadCase", { name });
const list = page => invoke(page, "state/listLoadCases");
const change = (page, x) => invoke(page, "state/applyModelBatch", {
  query: { kind: "set", name: "Tip" }, operation: { kind: "loads", loads: { x, y: 0 }, distribution: "total" },
});
async function tree(page, expandCases = true) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
  await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
  if (expandCases && (await field(page, "toggle").getAttribute("aria-expanded")) !== "true") await field(page, "toggle").click();
}

async function fixture(page, kind, beforeResult = async (_, input) => input) {
  const inputs = [];
  const jobs = "**/api/v1/fem/" + kind.replaceAll("_", "-") + "/jobs";
  await page.route(jobs, async route => {
    inputs.push(route.request().postDataJSON());
    await route.fulfill({ json: { job: { job_id: "case-" + inputs.length, status: "queued", progress: 0 } } });
  });
  await page.route("**/api/v1/jobs/case-*", async route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    const index = Number(id.slice(5)) - 1;
    const input = await beforeResult(index, inputs[index], inputs);
    const solver = process.env.KYUUBIKI_LOAD_CASE_SOLVER;
    // Optional offline native run: cargo build -p kyuubiki-solver --example workbench_load_case
    let result;
    try {
      result = solver ? JSON.parse(execFileSync(solver, [kind], { input: JSON.stringify(input), timeout: 10000 }))
        : kind === "beam_1d" ? tipFields(input) : axialFields(input);
      if (solver && kind !== "beam_1d") {
        const expected = input.nodes[2].load_x * 2 / (200e9 * 0.001);
        assert.ok(Math.abs(result.nodes[2].ux - expected) < 1e-15, "Incorrect signed tip displacement");
      }
    } catch (error) {
      return route.fulfill({ json: { job: { job_id: id, status: "failed", message: error.message } } });
    }
    await route.fulfill({ json: { job: { job_id: id, status: "completed", progress: 1, worker_id: "agent-" + index % 2 }, result } });
  });
  await openWorkbench(page);
  await invoke(page, "state/replace" + (kind === "beam_1d" ? "Beam" : kinds[kind]) + "Model", bar(kind));
  if (kind !== "beam_1d") await invoke(page, "selection/saveSet", { kind: "node", name: "Tip", ids: ["n2"] });
  return inputs;
}

// Euler-Bernoulli cantilever with one transverse tip load. No solver code in the reference.
function tipFields(input) {
  const { x: L, load_y: F } = input.nodes[2];
  const { youngs_modulus: E, moment_of_inertia: I, section_modulus: S } = input.elements[0];
  const nodes = input.nodes.map(({ id, x }, index) => ({
    id, index, x, uy: F * x ** 2 * (3 * L - x) / (6 * E * I),
  }));
  const elements = input.elements.map(({ id, node_i, node_j }, index) => ({
    id, index, node_i, node_j, max_bending_stress: Math.abs(F) * (L - nodes[node_i].x) / S,
  }));
  return { input, nodes, elements, max_displacement: Math.abs(nodes[2].uy), max_stress: elements[0].max_bending_stress };
}

function expectedBeam(input, index) {
  const prescribed = bar("beam_1d");
  prescribed.nodes[2].load_y = -(index + 1);
  assert.deepEqual(input.elements.map(e => e.youngs_modulus), [69e9, 69e9]);
  assert.equal(input.nodes[2].load_y, prescribed.nodes[2].load_y);
  return tipFields(prescribed);
}

function axialFields(input) {
  const force = input.nodes[2].load_x;
  return { input, max_displacement: Math.abs(force) * 1e-8, max_stress: Math.abs(force) * 1000,
    nodes: input.nodes.map((node, index) => ({ ...node, index, ux: force * node.x * 5e-9, uy: 0, uz: 0 })),
    elements: input.elements.map((item, index) => ({ ...item, index, axial_force: force,
      strain: force * 5e-9, stress: force * 1000, max_combined_stress: Math.abs(force) * 1000 })) };
}

async function previewFields(page, kind, inputs) {
  const stage = page.locator('[data-workbench-viewport="stage"]');
  const mode = name => page.locator('[data-case-mode="' + name + '"]');
  const legend = field(page, "viewport").locator("output");
  const step = page.locator('[data-case-step="1"]');
  const view = field(page, "view");
  const spatial = kind === "truss_3d";
  const shift = () => stage.evaluate(el => Number(el.querySelectorAll(".node-deformed")[2].getAttribute("cx"))
    - Number(el.querySelectorAll(".node-base")[2].getAttribute("cx")));
  const color = () => stage.locator(".bar--base").first().evaluate(el => el.style.stroke);
  await field(page, "preview").first().click();
  await mode("deformation").waitFor({ timeout: 5000 });
  await page.locator('[data-case-source="model"]').waitFor({ state: "attached", timeout: 5000 });
  assert.equal(await view.inputValue(), "额定");
  const factor = await legend.getAttribute("data-case-scale");
  assert.ok(Number(factor) > 0);
  const delta = spatial ? 0 : await shift();
  if (spatial) assert.match(await stage.innerText(), /deformed x/);
  else assert.ok(delta > 0);
  await step.click();
  assert.equal(await view.inputValue(), "双倍");
  assert.equal(await legend.getAttribute("data-case-scale"), factor);
  if (!spatial) assert.ok(Math.abs(await shift() - 2 * delta) < 1e-3);
  await view.selectOption("反向");
  if (!spatial) assert.ok(Math.abs(await shift() + 3 * delta) < 1e-3);
  await mode("stress").click();
  assert.ok(Math.abs(Number(await legend.getAttribute("data-case-scale")) - 3e6) < 1e-5);
  assert.equal(await stage.locator(".bar--deformed-truss").count(), 0);
  if (spatial) {
    assert.doesNotMatch(await stage.innerText(), /deformed x/);
    await stage.locator('[data-truss3d-element="0"]').hover();
    const readout = stage.locator("[data-workbench-3d-readout]");
    assert.match(await readout.textContent() ?? "", /stress -3\.00e\+6 Pa/);
    await invoke(page, "state/previewLoadCase", { name: "双倍", field: "stress" });
    await readout.filter({ hasText: "stress 2.00e+6 Pa" }).waitFor({ timeout: 5000 });
    await invoke(page, "state/previewLoadCase", { name: "反向", field: "stress" });
    await readout.filter({ hasText: "stress -3.00e+6 Pa" }).waitFor({ timeout: 5000 });
  } else {
    assert.equal(await color(), kind === "frame_2d" ? "rgb(255, 121, 44)" : "rgb(73, 153, 255)");
    assert.match(await stage.locator(".node-base title").last().textContent(), /ux -3\.0000e-5/);
    assert.match(await stage.locator(".bar--base title").first().textContent(),
      kind === "frame_2d" ? /σₘₐₓ 3\.0000e\+6 Pa/ : /σ -3\.0000e\+6 Pa/);
  }
  await step.click();
  assert.equal(await view.inputValue(), "额定");
  const snapshot = await list(page);
  assert.deepEqual(snapshot.progress.preview, { name: "额定", field: "stress", jobId: "case-1" });
  if (!spatial) assert.equal(await color(), "rgb(236, 198, 177)");
  await compareViews(page, kind, stage);
  await field(page, "exit").click();
  assert.equal(await page.locator('[data-case-source="model"]').count(), 0);
  assert.equal(await view.inputValue(), "");
  assert.equal((await list(page)).progress.preview, null);
  await invoke(page, "state/previewLoadCase", { name: "双倍", field: "deformation", token: snapshot.token });
  await page.waitForFunction(() => document.querySelector("[data-case-view]")?.value === "双倍");
  await invoke(page, "state/previewLoadCase", { name: null });
  assert.equal(inputs.length, 3, "view switches must not submit new jobs");
}

async function compareViews(page, kind, stage) {
  const preview = async () => (await list(page)).progress.preview;
  const spatial = kind === "truss_3d", frame = kind === "frame_2d";
  await field(page, "split").click();
  assert.equal(await field(page, "peer").inputValue(), "双倍");
  await field(page, "peer").selectOption("反向");
  const pair = await preview();
  assert.deepEqual(pair.comparison, { name: "反向", jobId: "case-3", mode: "split" });
  await assert.rejects(invoke(page, "state/previewLoadCase",
    { name: pair.name, compareWith: pair.name, mode: "difference" }), /same_case/);
  assert.deepEqual(await preview(), pair, "rejected request must leave the comparison visible");
  const panes = stage.locator("[data-case-pane]");
  assert.equal(await panes.count(), 2);
  const ids = await panes.locator("defs [id]").evaluateAll(items => items.map(item => item.id));
  assert.equal(new Set(ids).size, ids.length, "split views must not share SVG definitions");
  if (spatial) {
    const svg = panes.last().locator("svg");
    const projected = () => panes.locator('[data-truss3d-node="2"]').evaluateAll(nodes =>
      nodes.map(n => [n.getAttribute("cx"), n.getAttribute("cy")]));
    const before = await projected();
    await svg.press("ArrowLeft");
    const after = await projected();
    assert.equal(after.length, 2);
    assert.deepEqual(after[0], after[1]);
    assert.notDeepEqual(before, after, "panning B also moves A");
  } else {
    const firstColors = await panes.evaluateAll(items => items.map(item => item.querySelector(".bar--base").style.stroke));
    assert.deepEqual(firstColors, ["rgb(236, 198, 177)", frame ? "rgb(255, 121, 44)" : "rgb(73, 153, 255)"]);
  }
  await field(page, "difference").click();
  const { delta } = (await preview()).comparison;
  assert.ok(Math.abs(delta.displacement - 4e-5) < 1e-14);
  assert.ok(Math.abs(delta.stress - (frame ? 2e6 : -4e6)) < 1e-5);
  assert.equal(await panes.count(), 0);
  assert.equal(await field(page, "marker").getAttribute("data-case-marker"), delta.member);
  assert.equal(await stage.locator(".load-glyph,.support-glyph").count(), 0);
  await field(page, "swap").click();
  assert.equal(await field(page, "view").inputValue(), "反向");
  assert.equal(await field(page, "peer").inputValue(), "额定");
  assert.equal((await preview()).comparison.delta.stress, -delta.stress);
  await page.locator('[data-case-mode="deformation"]').click();
  assert.equal(await field(page, "marker").getAttribute("data-case-marker"), "n2");
  if (!spatial) {
    assert.match(await stage.locator(".node-base title").last().textContent(), /Δux 4\.0000e-5/);
    assert.equal(await stage.locator("linearGradient[id^=caseMovement]").count(), 2);
  }
  await invoke(page, "state/previewLoadCase", { name: "额定", compareWith: "反向", mode: "split", field: "deformation" });
  await page.locator('[data-case-layout="split"]').waitFor({ timeout: 5000 });
  if (!spatial) {
    const offsets = await panes.evaluateAll(items => items.map(item =>
      Number(item.querySelectorAll(".node-deformed")[2].getAttribute("cx")) -
      Number(item.querySelectorAll(".node-base")[2].getAttribute("cx"))));
    assert.ok(offsets[0] > 0 && Math.abs(offsets[1] + 3 * offsets[0]) < 1e-3);
  }
  await field(page, "split").click();
  assert.equal((await preview()).comparison, undefined);
}

for (const kind of Object.keys(kinds)) {
  test("Load cases: " + kind + " reopens, solves saved loads without editing the draft and restores by name",
    { timeout: 120_000 }, async () => usingWorkbench(async (page, library) => {
      const inputs = await fixture(page, kind);
      await invoke(page, "settings/patch", { language: "zh" });
      await tree(page);
      await field(page, "name").fill("额定");
      await field(page, "save").click();
      await field(page, "list").waitFor({ timeout: 5000 });
      const { token } = await list(page);
      await change(page, 2000);
      await assert.rejects(invoke(page, "state/applyLoadCase", { token, name: "额定" }), /stale_model/);
      await save(page, "双倍");
      await change(page, -3000);
      await save(page, "反向");
      await change(page, 50);
      await page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "loads", saveAs: true }));
      const original = library.versions.at(-1).payload;
      assert.equal(original.load_cases.entries.length, 3);
      assert.equal(original.nodes[2].load_x, 50);
      await openWorkbench(page);
      await openSavedModels(page);
      await page.locator("button.history-item").filter({ hasText: "loads" }).first().click();
      await page.waitForFunction(() => window.__kyuubikiPwdt.state().loadedModelName === "loads", null, { timeout: 8000 });
      await tree(page);
      await field(page, "run").click();
      await page.locator('[data-case-results] > div, [data-case-editor] [role="alert"]').first().waitFor({ timeout: 10000 });
      await field(page, "run").waitFor({ timeout: 10000 });
      const { progress } = await list(page);
      assert.equal(progress.status, "completed", JSON.stringify(progress));
      assert.deepEqual(progress.rows.map(row => row.name), ["额定", "双倍", "反向"]);
      assert.deepEqual(inputs.map(item => item.nodes[2].load_x), [1000, 2000, -3000]);
      assert.deepEqual(inputs.map(item => item.elements.map(e => e.youngs_modulus)),
        [[200e9, 200e9], [200e9, 200e9], [200e9, 200e9]]);
      assert.doesNotMatch(JSON.stringify(inputs), /model_version_id|selection_sets|load_cases/);
      for (const [i, row] of progress.rows.entries()) {
        const force = (i + 1) * 1000;
        assert.ok(Math.abs(row.displacement - force * 2 / (200e9 * 0.001)) < 1e-15, JSON.stringify(row));
        assert.ok(Math.abs(row.stress - force / 0.001) < 1e-5);
      }
      assert.equal(await page.locator("[data-case-results] > div").count(), 3);
      if (kind === "truss_3d" && process.env.KYUUBIKI_CASE_SCREENSHOT) {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: process.env.KYUUBIKI_CASE_SCREENSHOT, animations: "disabled" });
      }
      await previewFields(page, kind, inputs);
      await field(page, "preview").first().click();
      await field(page, "list").selectOption("双倍");
      await field(page, "apply").click();
      await field(page, "results").waitFor({ state: "hidden", timeout: 5000 });
      assert.equal(await field(page, "viewport").count(), 0);
      await page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "loaded", saveAs: true }));
      assert.equal(library.versions.at(-1).payload.nodes[2].load_x, 2000);
      await invoke(page, "history/undo");
      await page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "restored", saveAs: true }));
      assert.equal(library.versions.at(-1).payload.nodes[2].load_x, 50);
    }));
}

test("Load cases: PWDT compares saved cases off-panel and publishes results in the hierarchy", { timeout: 120000 }, async () => {
  await usingWorkbench(async page => {
    const inputs = await fixture(page, "frame_2d");
    await save(page, "Tension");
    await change(page, -1000);
    await save(page, "Compression");
    await change(page, 20);
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
      await runPython(page, "compare-load-cases.py", "verified-load-cases:");
    } else {
      const { token } = await list(page);
      const { progress } = await invoke(page, "state/compareLoadCases", { token });
      assert.equal(progress.status, "completed");
      await assert.rejects(invoke(page, "state/previewLoadCase", { name: "Tension", field: "other" }), /invalid_field/);
      await invoke(page, "state/previewLoadCase",
        { name: "Tension", compareWith: "Compression", mode: "split", field: "stress", token });
    }
    assert.deepEqual((await list(page)).progress.preview, { name: "Tension", jobId: "case-1", field: "stress",
      comparison: { name: "Compression", jobId: "case-2", mode: "split" } });
    assert.deepEqual(inputs.map(model => model.nodes[2].load_x), [1000, -1000]);
    await tree(page);
    assert.equal(await field(page, "view").inputValue(), "Tension");
    assert.equal(await field(page, "viewport").getAttribute("data-case-field"), "stress");
    await field(page, "difference").click();
    const { delta } = (await list(page)).progress.preview.comparison;
    assert.equal(delta.stress, 0);
    assert.equal(delta.member, null);
    assert.equal(await field(page, "marker").count(), 0, "no arbitrary hotspot for identical magnitudes");
    assert.equal(await field(page, "hotspot").count(), 0);
    assert.equal(await page.locator(".bar--base").first().evaluate(el => el.style.stroke), "rgb(227, 236, 244)");
    assert.deepEqual(await field(page, "results").locator("strong").allTextContents(), ["Tension", "Compression"]);
  });
});

test("Load cases: stop on an echoed input for the wrong case and retain only confirmed rows", { timeout: 90000 }, async () => {
  await usingWorkbench(async page => {
    const inputs = await fixture(page, "truss_3d", async (i, input, all) => i === 1 ? all[0] : input);
    await save(page, "A");
    await change(page, 2000);
    await save(page, "B");
    await save(page, "C");
    await assert.rejects(invoke(page, "state/compareLoadCases"), /result_mismatch/);
    const { progress } = await list(page);
    assert.equal(progress.status, "failed");
    assert.equal(progress.current, "B");
    assert.deepEqual(progress.rows.map(row => row.name), ["A"]);
    assert.equal(inputs.length, 2);
  });
});

test("Load cases: stop after the current job, block duplicate submits and never commit across a model change", { timeout: 90000 }, async () => {
  await usingWorkbench(async page => {
    let release;
    const gate = new Promise(done => { release = done; });
    const inputs = await fixture(page, "truss_3d", async (_, input) => { await gate; return input; });
    await save(page, "A");
    await change(page, 2000);
    await save(page, "B");
    await tree(page);
    try {
      const sent = page.waitForRequest("**/api/v1/jobs/case-1", { timeout: 10000 });
      await field(page, "run").click();
      await sent;
      await assert.rejects(invoke(page, "state/compareLoadCases"), /load_case:busy/);
      await field(page, "stop").click();
      assert.equal((await list(page)).progress.status, "stopping");
    } finally { release(); }
    await field(page, "run").waitFor({ timeout: 10000 });
    const { progress } = await list(page);
    assert.equal(progress.status, "stopped");
    assert.deepEqual(progress.rows.map(row => row.name), ["A"]);
    assert.equal(inputs.length, 1);
    await field(page, "resume").click();
    const final = await waitForBatch(page);
    assert.equal(final.status, "completed", final.error);
    assert.equal(inputs.length, 2);
    assert.equal(final.rows[0].jobId, progress.rows[0].jobId);
    assert.equal(final.resumedFrom, progress.runId);
    await change(page, 3000);
    assert.equal((await list(page)).progress.status, "idle");
    assert.equal(await field(page, "results").count(), 0);
    await field(page, "list").selectOption("B");
    await field(page, "delete").click();
    assert.equal((await list(page)).cases.length, 2);
    await field(page, "confirm").click();
    assert.equal((await list(page)).cases.length, 1);
    await invoke(page, "history/undo");
    assert.equal((await list(page)).cases.length, 2);
  });
});

const caseNames = ["F ×1", "F ×2", "F ×3"];

async function waitForBatch(page) {
  await page.waitForFunction(() => {
    const batch = window.__kyuubikiPwdt.state().loadCaseBatch;
    return batch?.runId && !["running", "stopping"].includes(batch.status);
  }, null, { timeout: 12000 });
  return (await list(page)).progress;
}

test("Load cases: one undo for a beam sweep, reopen, dispatch two at a time and inspect the physical delta",
  { timeout: 120000 }, async () => usingWorkbench(async (page, library) => {
    const inputs = await fixture(page, "beam_1d");
    await tree(page);
    await field(page, "name").fill("F");
    await field(page, "sweep").check();
    await field(page, "factors").fill("1 2 1");
    assert.ok(await field(page, "save").isDisabled());
    await field(page, "factors").fill("1 2 3");
    assert.equal(await field(page, "plan").textContent(), caseNames.join(" · "));
    await field(page, "save").click();
    await field(page, "list").waitFor();
    assert.deepEqual((await list(page)).cases.map(c => c.name), caseNames);
    await invoke(page, "history/undo");
    assert.equal((await list(page)).cases.length, 0);
    await invoke(page, "history/redo");
    await page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "beam sweep", saveAs: true }));
    const original = library.versions.at(-1).payload;
    assert.equal(original.nodes.at(-1).load_y, -1);
    assert.deepEqual(original.load_cases.entries.map(e => e.conditions.find(n => n.id === "n2").load_y), [-1, -2, -3]);
    await openWorkbench(page);
    await openSavedModels(page);
    await page.locator("button.history-item").filter({ hasText: "beam sweep" }).first().click();
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().loadedModelName === "beam sweep");
    await tree(page);
    await field(page, "parallel").selectOption("2");
    await field(page, "run").click();
    const progress = await waitForBatch(page);
    assert.equal(progress.status, "completed", progress.error);
    assert.equal(progress.maxParallel, 2);
    assert.deepEqual(progress.rows.map(row => row.name), caseNames);
    assert.equal(await field(page, "worker").count(), 3);
    for (const [i, row] of progress.rows.entries()) {
      const index = Number(row.jobId.slice(5)) - 1;
      const input = inputs[index];
      const expected = expectedBeam(input, i);
      assert.equal(input.model_version_id ?? null, null);
      assert.equal(row.workerId, "agent-" + index % 2);
      assert.ok(Math.abs(row.displacement - expected.max_displacement) < 1e-14);
      assert.ok(Math.abs(row.stress - expected.max_stress) < 1e-6);
      assert.ok(row.previewable);
    }
    await invoke(page, "state/previewLoadCase", { name: caseNames[0], compareWith: caseNames[2], field: "stress", mode: "split" });
    await page.locator('[data-case-layout="split"]').waitFor({ timeout: 5000 });
    await field(page, "difference").click();
    const { delta } = (await list(page)).progress.preview.comparison;
    assert.equal(delta.member, "span0");
    assert.equal(delta.node, "n2");
    assert.ok(Math.abs(delta.stress - 7.5e6) < 1e-6);
    assert.equal(inputs.length, 3);
    const pending = page.waitForEvent("download");
    await field(page, "report").click();
    const artifact = await pending;
    const report = JSON.parse(await readFile(await artifact.path(), "utf8"));
    assert.deepEqual(report, (await invoke(page, "state/loadCaseReport", { runId: progress.runId })).report);
    assert.equal(report.stressMeasure, "max_bending_stress");
    assert.deepEqual(report.cases.map(item => item.jobId), progress.rows.map(row => row.jobId));
    assert.equal(inputs.length, 3);
  }));

async function batchControl(page, grant) {
  const controls = await page.evaluateHandle(spec => window.__kyuubikiLoadCaseLeseControls(spec), grant);
  try {
    const root = process.env.KYUUBIKI_LESELANG_ROOT;
    if (root) {
      const result = await runPanelLese(page, root, grant.action + "-load-cases.lese", null, undefined, controls);
      return JSON.parse(result.value);
    }
    return await controls.evaluate(async ({ compare_cases, stop_cases, resume_cases, case_report }) => {
      const button = compare_cases ?? resume_cases ?? stop_cases;
      if (button) await button.click({ commit: fn => fn() });
      return JSON.parse(case_report.read().value);
    });
  } finally { await controls.dispose(); }
}

test("Load cases: scoped automation starts a beam batch, stops only new dispatches and rejects an old run ID",
  { timeout: 150000 }, async () => usingWorkbench(async page => {
    let release;
    const gate = new Promise(done => { release = done; });
    const inputs = await fixture(page, "beam_1d", async (_, input) => { await gate; return input; });
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
      await invoke(page, "settings/patch", { language: "en" });
      await runPython(page, "create-load-sweep.py", "verified-load-sweep:");
    } else {
      await invoke(page, "state/createLoadSweep", { name: "F", factors: [1, 2, 3] });
    }
    assert.deepEqual((await list(page)).cases.map(c => c.name), caseNames);
    await assert.rejects(invoke(page, "state/compareLoadCases", { wait: "false" }), /invalid_wait/);
    await assert.rejects(invoke(page, "state/compareLoadCases", { wait: false, maxParallel: 5 }), /invalid_parallelism/);
    let runId;
    try {
      const sent = page.waitForRequest("**/api/v1/jobs/case-2", { timeout: 12000 });
      const started = await batchControl(page, { action: "compare", maxParallel: 2 });
      runId = started.runId;
      assert.ok(runId);
      assert.equal(started.status, "running");
      await assert.rejects(invoke(page, "state/loadCaseReport", { runId }), /report_not_ready/);
      await sent;
      assert.equal((await batchControl(page, { action: "observe", runId })).active, 2);
      assert.equal((await batchControl(page, { action: "stop", runId })).status, "stopping");
    } finally { release(); }
    const stopped = await waitForBatch(page);
    assert.equal(stopped.status, "stopped");
    assert.equal(inputs.length, 2);
    const inspected = await batchControl(page, { action: "observe", runId, name: caseNames[1] });
    assert.deepEqual(inspected.row, stopped.rows[1]);
    const partial = (await invoke(page, "state/loadCaseReport", { runId })).report;
    assert.deepEqual(partial.cases.map(item => item.status), ["completed", "completed", "not_dispatched"]);
    await assert.rejects(invoke(page, "state/resumeLoadCases", {}), /stale_run/);
    const resumed = await batchControl(page, { action: "resume", runId, maxParallel: 2 });
    assert.equal(resumed.resumedFrom, runId);
    const final = await waitForBatch(page);
    assert.equal(final.status, "completed", final.error);
    assert.equal(inputs.length, 3);
    assert.equal(inputs[2].nodes[2].load_y, -3);
    const report = (await invoke(page, "state/loadCaseReport", { runId: resumed.runId })).report;
    assert.deepEqual(report.cases.slice(0, 2), partial.cases.slice(0, 2));
    assert.equal(report.cases[2].sourceRunId, resumed.runId);
    await assert.rejects(invoke(page, "state/loadCaseReport", { runId }), /stale_run/);
    await assert.rejects(invoke(page, "state/resumeLoadCases", { runId: resumed.runId }), /not_resumable/);
    const next = await invoke(page, "state/compareLoadCases", { maxParallel: 2, wait: false });
    assert.notEqual(next.progress.runId, runId);
    await assert.rejects(invoke(page, "state/stopLoadCases", { runId }), /stale_run/);
    await assert.rejects(batchControl(page, { action: "stop", runId }), /stale_run/);
    const completed = await waitForBatch(page);
    assert.equal(completed.status, "completed", completed.error);
    assert.equal(inputs.length, 6);
  }));

async function selectBeamSample(page, expandCases = false) {
  await page.getByLabel("workbench-rail:library").click();
  await page.getByLabel("workbench-library-tab:samples").click();
  await page.getByLabel("workbench-sample-domain:mechanical").click();
  await page.getByLabel("workbench-sample:cantilever-load-sweep").click();
  await page.waitForFunction(() => window.__kyuubikiPwdt.state().loadedModelName === "cantilever-load-sweep");
  const draft = await list(page);
  assert.deepEqual(draft.cases.map(item => item.name), caseNames);
  assert.equal(draft.progress.status, "idle");
  await tree(page, expandCases);
}

async function openBeamSample(page) {
  await selectBeamSample(page, true);
  await field(page, "parallel").selectOption("2");
  await field(page, "run").click();
  const batch = await waitForBatch(page);
  assert.equal(batch.status, "completed", batch.error);
  assert.equal(batch.rows.length, 3);
  for (const [i, row] of batch.rows.entries()) {
    assert.ok(row.previewable);
    assert.ok(Math.abs(row.displacement - (i + 1) / 2760) < 1e-14);
    assert.ok(Math.abs(row.stress - (i + 1) * 3.75e6) < 1e-6);
  }
  return batch;
}

test("Load cases: open the bundled cantilever in Samples with fresh results, not baked-in values",
  { timeout: 90000 }, async () => usingWorkbench(async page => {
    const inputs = await fixture(page, "beam_1d");
    await openBeamSample(page);
    assert.equal(inputs.length, 3);
    assert.ok(inputs.every(input => input.nodes.at(-1).id === "tip"));
  }));

// Opt in only against a disposable Orchestra test library with two real Agents.
// No credentials, remote URLs, production defaults or solver substitutions.
if (process.env.KYUUBIKI_LOAD_CASE_LIVE === "1") {
  test("Live load cases: Workbench stops, drains and continues a saved beam on two Agents",
    { timeout: 120000 }, async () => usingWorkbench(async page => {
      const port = process.env.KYUUBIKI_TRIAL_LIVE_PORT;
      assert.match(port ?? "", /^\d{1,5}$/);
      assert.ok(Number(port) > 1024 && Number(port) <= 65535 && ![3000, 4000, 5001, 5002].includes(Number(port)));
      const server = "http://127.0.0.1:" + port;
      const home = runtime.frontendUrl;
      const sent = [];
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await page.route(url => url.origin === home &&
          (url.pathname === "/api/health" || url.pathname.startsWith("/api/v1/")), async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (req.method() === "POST" && url.pathname === "/api/v1/fem/beam-1d/jobs") {
          sent.push(req.postDataJSON().nodes.at(-1).load_y);
        }
        const response = await route.fetch({ url: server + url.pathname + url.search, maxRedirects: 0 });
        // Delay only the view of real replies, never the work or its inputs.
        if (req.method() === "GET" && /^\/api\/v1\/jobs\/[^/]+$/.test(url.pathname)) await gate;
        await route.fulfill({ response });
      });
      await page.goto(home + "?kyuubikiApiBaseUrl=" + encodeURIComponent(home), { waitUntil: "networkidle", timeout: 60000 });
      await page.waitForFunction(() => window.__kyuubikiPwdt?.state().projectCatalogLoaded);
      const { projectId } = await invoke(page, "project/create", { name: "Live beam " + Date.now() });
      await page.waitForFunction(id => window.__kyuubikiPwdt.state().selectedProjectId === id, projectId);
      await invoke(page, "state/replaceBeamModel", bar("beam_1d"));
      await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "beam_1d");
      await invoke(page, "state/createLoadSweep", { name: "F", factors: [1, 2, 3] });
      await page.waitForFunction(() => window.__kyuubikiPwdt.state().loadCaseBatch?.total === 3);
      const saved = await invoke(page, "model/saveAs", { name: "Live beam loads" });
      assert.ok(saved.ok);
      const model = await page.evaluate(() => {
        const { selectedModelId, selectedVersionId } = window.__kyuubikiPwdt.state();
        return { id: selectedModelId, version: selectedVersionId };
      });
      assert.ok(model.id && model.version);
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForFunction(() => window.__kyuubikiPwdt?.state().projectCatalogLoaded);
      await invoke(page, "project/select", { projectId });
      await page.waitForFunction(id => window.__kyuubikiPwdt.state().selectedProjectId === id, projectId);
      await openSavedModels(page);
      await page.locator("button.history-item").filter({ hasText: "Live beam loads" }).first().click();
      await page.waitForFunction(({ id, version }) => {
        const state = window.__kyuubikiPwdt.state();
        return state.selectedModelId === id && state.selectedVersionId === version && state.loadCaseBatch?.total === 3;
      }, model);
      await tree(page);
      try {
        await field(page, "parallel").selectOption("2");
        await field(page, "run").click();
        await page.waitForFunction(() => window.__kyuubikiPwdt.state().loadCaseBatch?.active === 2);
        await field(page, "stop").click();
        assert.equal((await list(page)).progress.status, "stopping");
      } finally { release(); }
      const stopped = await waitForBatch(page);
      assert.equal(stopped.status, "stopped", stopped.error);
      assert.equal(stopped.rows.length, 2);
      await field(page, "resume").click();
      const progress = await waitForBatch(page);
      assert.equal(progress.status, "completed", progress.error);
      assert.equal(progress.resumedFrom, stopped.runId);
      assert.deepEqual(progress.rows.slice(0, 2).map(r => r.jobId), stopped.rows.map(r => r.jobId));
      assert.deepEqual(sent.slice(0, 2).sort((a, b) => a - b), [-2, -1]);
      assert.deepEqual(sent.slice(2), [-3]);
      const { report } = await invoke(page, "state/loadCaseReport", { runId: progress.runId });
      assert.equal(report.editor.projectId, projectId);
      assert.equal(report.editor.selectedVersionId, model.version);
      assert.deepEqual(report.cases.map(c => c.name), caseNames);
      for (const [index, row] of report.cases.entries()) {
        const reply = await page.request.get(server + "/api/v1/jobs/" + encodeURIComponent(row.jobId), { maxRedirects: 0 });
        assert.equal(reply.status(), 200);
        const { job, result } = await reply.json();
        assert.equal(job.status, "completed");
        assert.ok(row.workerId);
        assert.equal(job.worker_id, row.workerId);
        assert.equal(job.project_id, projectId);
        assert.equal(job.model_version_id ?? null, null);
        const expected = expectedBeam(result.input, index);
        assert.ok(Math.abs(result.nodes[2].uy - expected.nodes[2].uy) < 1e-14);
        assert.ok(Math.abs(row.maxDisplacement - expected.max_displacement) < 1e-14);
        assert.ok(Math.abs(row.maxStress - expected.max_stress) < 1e-6);
      }
      const sample = await openBeamSample(page);
      assert.equal(sent.length, 6);
      const workers = [...report.cases, ...sample.rows].map(row => row.workerId);
      assert.ok(workers.every(Boolean));
      assert.equal(new Set(workers).size, 2, "expected two distinct Agents across the two comparisons");
      assert.equal(new Set([...report.cases, ...sample.rows].map(row => row.jobId)).size, 6);
      for (const [i, row] of sample.rows.entries()) {
        assert.ok(Math.abs(row.stress - progress.rows[i].stress) < 1e-6);
        assert.ok(Math.abs(row.displacement - progress.rows[i].displacement) < 1e-14);
      }
      await verifyLiveBeamDesign(page, server, projectId, batchControl);
      assert.equal(sent.length, 6 + 24 + 24);
    }));
}

const designField = (page, name) => page.locator("[data-design-" + name + "]");
const designInput = (page, key) => page.locator('[data-design-field="' + key + '"]');
const designPlan = {
  materials: [{ name: "A", modulusGPa: 69, densityKgM3: 2700 }, { name: "B", modulusGPa: 200, densityKgM3: 7800 }],
  widthsMm: [12, 20], thicknessesMm: [4, 5], maxDisplacementMm: 1, maxStressMPa: 15,
};

async function designDownload(page, button) {
  const next = page.waitForEvent("download");
  await designField(page, button).click();
  return JSON.parse(await readFile(await (await next).path(), "utf8"));
}

async function designDone(page, timeout = 60000) {
  await page.waitForFunction(() => {
    const s = window.__kyuubikiPwdt.state().beamDesignBatch?.status;
    return ["completed", "failed", "stopped"].includes(s);
  }, null, { timeout });
  return page.evaluate(() => window.__kyuubikiPwdt.state().beamDesignBatch);
}

test("Beam designs: plan from Samples, verify the ranking, select a rejection and export the winning beam",
  { timeout: 120000 }, async () => usingWorkbench(async page => {
    const inputs = await fixture(page, "beam_1d");
    await selectBeamSample(page);
    await designField(page, "toggle").click();
    assert.match(await designField(page, "count").innerText(), /126 × 3 = 378/);
    await designInput(page, "widths").fill("12 12");
    assert.equal(await designField(page, "run").isDisabled(), true);
    await designInput(page, "widths").fill("12 20");
    await designInput(page, "thicknesses").fill("4 5");
    await designField(page, "parallel").selectOption("4");
    assert.match(await designField(page, "count").innerText(), /8 × 3 = 24/);
    assert.equal(inputs.length, 0);
    await designField(page, "run").click();
    const summary = await designDone(page);
    assert.equal(summary.status, "completed");
    assert.equal(summary.maxParallel, 4);
    const { report } = await invoke(page, "state/beamDesignReport", { runId: summary.runId });
    assert.deepEqual(report.lightestIds, ["D2"]);
    assert.equal(report.designs[1].massG, 32.4);
    assert.equal(inputs.length, 24);
    assert.equal(await designField(page, "best").getAttribute("data-design-best"), "D2");
    assert.match(await designField(page, "margins").innerText(), /\+72\.464 µm/);
    await designField(page, "select").selectOption("D3");
    assert.match(await designField(page, "select").locator("option:checked").innerText(), /20 × 4 mm · A/);
    assert.match(await designField(page, "choice").innerText(), /43\.2 g/);
    assert.match(await designField(page, "margins").innerText(), /-86\.957 µm/);
    assert.equal(await page.locator("[data-design-case] [data-over=true]").count(), 1);
    assert.equal(await designField(page, "case").last().locator("[data-over=true]").count(), 1);
    await designField(page, "select").selectOption("D2");
    assert.deepEqual(await designDownload(page, "report"), report);
    const model = await designDownload(page, "export");
    assert.deepEqual(model, (await invoke(page, "state/exportBeamDesign", { runId: summary.runId, designId: "D2" })).model);
    assert.equal(model.load_cases.entries.length, 3);
    assert.ok(model.elements.every(e => e.youngs_modulus === 69e9 && Math.abs(e.section_modulus - 5e-8) < 1e-18));
    assert.equal((await list(page)).progress.status, "idle");
    await designField(page, "edit").click();
    await designInput(page, "displacement").fill("0.01");
    await designInput(page, "widths").fill("20");
    await designInput(page, "thicknesses").fill("4");
    await designField(page, "run").click();
    await designField(page, "none").waitFor();
    assert.equal(await designField(page, "best").count(), 0);
    assert.equal(inputs.length, 30);
    await assert.rejects(invoke(page, "state/beamDesignReport", { runId: summary.runId }), /stale_run/);
  }));

test("Beam envelope: reject a 1 um undersize, export the adverse model and confirm Leselang ranking",
  { timeout: 120000 }, async () => usingWorkbench(async (page, library) => {
    const inputs = await fixture(page, "beam_1d");
    const draft = JSON.parse(await readFile(new URL("../../apps/frontend/public/models/cantilever-load-sweep.json", import.meta.url), "utf8"));
    draft.nodes.at(-1).load_y = -97;
    await page.route("**/models/cantilever-load-sweep.json*", route => route.fulfill({ json: draft }));
    await selectBeamSample(page);
    await verifyEnvelopeControls(page, batchControl, designDownload);
    assert.equal(inputs.length, 24);
    await page.evaluate(() => window.__kyuubikiPwdt.saveModel({ name: "untested working load", saveAs: true }));
    assert.equal(library.versions.at(-1).payload.nodes.at(-1).load_y, -97);
  }));

test("Beam designs: scoped Leselang preflight, stop, resume and read the winner",
  { timeout: 150000 }, async () => usingWorkbench(async page => {
    let release;
    const gate = new Promise(done => { release = done; });
    const inputs = await fixture(page, "beam_1d", async (_, input) => { await gate; return input; });
    await selectBeamSample(page);
    const plan = { ...designPlan, widthsMm: [12] };
    const preview = await invoke(page, "state/planBeamDesignSweep", { plan });
    assert.equal(preview.jobs, 12);
    assert.equal(inputs.length, 0);
    await assert.rejects(page.evaluate(() => window.__kyuubikiLoadCaseLeseControls("compare")), /invalid_grant/);
    await assert.rejects(batchControl(page, { action: "compare", plan, maxParallel: 2 }), /invalid_grant/);
    let id;
    try {
      const run = await batchControl(page, { action: "compare", scope: "design", plan, maxParallel: 2 });
      id = run.runId;
      assert.ok(id && run.total === 12);
      await assert.rejects(invoke(page, "state/compareLoadCases"), /busy/);
      await assert.rejects(invoke(page, "state/createLoadSweep", { name: "extra", factors: [1, 2] }), /busy/);
      await page.waitForFunction(() => window.__kyuubikiPwdt.state().beamDesignBatch.active === 2);
      const closing = await batchControl(page, { action: "stop", scope: "design", runId: id });
      assert.equal(closing.status, "stopping");
    } finally { release(); }
    assert.equal((await designDone(page)).status, "stopped");
    assert.equal(inputs.length, 2);
    const partial = (await invoke(page, "state/beamDesignReport", { runId: id })).report;
    assert.equal(partial.outcome, "incomplete");
    const next = await batchControl(page, { action: "resume", scope: "design", runId: id, maxParallel: 4 });
    await assert.rejects(batchControl(page, { action: "stop", scope: "design", runId: id }), /stale_run/);
    assert.equal((await designDone(page)).status, "completed");
    const observed = await batchControl(page, { action: "observe", scope: "design", runId: next.runId });
    assert.deepEqual(observed.selection.lightestIds, ["D2"]);
    assert.equal(observed.selection.first.massG, 32.4);
    assert.equal(inputs.length, 12);
    const settled = (await invoke(page, "state/beamDesignReport", { runId: next.runId })).report;
    assert.deepEqual(observed.selection.first.margins, settled.designs[1].margins);
    assert.deepEqual(settled.designs[0].results.slice(0, 2), partial.designs[0].results.slice(0, 2));
  }));

if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
  test("Beam envelope: PWDT compares nominal and adverse loads with the same scoped report",
    { timeout: 140000 }, async () => usingWorkbench(async page => {
      const inputs = await fixture(page, "beam_1d");
      await invoke(page, "settings/patch", { language: "en" });
      await selectBeamSample(page);
      await runPython(page, "beam-robust-sweep.py", "verified-beam-envelope:");
      assert.equal(inputs.length, 72);
      const { runId } = await page.evaluate(() => window.__kyuubikiPwdt.state().beamDesignBatch);
      const { selection } = await batchControl(page, { scope: "design", action: "observe", runId });
      assert.equal(selection.first.maxMassG, 34.906464);
      assert.equal(selection.first.peakDisplacement.tipForceN, -3.3);
    }));

  test("Beam designs: PWDT runs a bounded grid and reads a sub-micron constraint margin",
    { timeout: 140000 }, async () => usingWorkbench(async page => {
      const inputs = await fixture(page, "beam_1d");
      await invoke(page, "settings/patch", { language: "en" });
      await selectBeamSample(page);
      await runPython(page, "beam-design-sweep.py", "verified-beam-designs:");
      assert.equal(inputs.length, 24);
      const { runId } = await page.evaluate(() => window.__kyuubikiPwdt.state().beamDesignBatch);
      const { report } = await invoke(page, "state/beamDesignReport", { runId });
      assert.deepEqual(report.lightestIds, ["D3"]);
      assert.equal(report.designs[0].passed, false);
      const margin = report.designs[2].margins.displacement * 1e6;
      assert.ok(margin > 0.051 && margin < 0.053);
    }));
}
