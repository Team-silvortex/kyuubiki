import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { runPython } from "./workbench-pwdt-script.shared.mjs";
import { installProjectWorkbenchTestHooks, invoke, openSavedModels, openWorkbench, usingWorkbench }
  from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();

const kinds = { truss_3d: "Truss3d", truss_2d: "Truss2d", frame_2d: "Frame" };
function bar(kind) {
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
async function tree(page) {
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
  await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
  if ((await field(page, "toggle").getAttribute("aria-expanded")) !== "true") await field(page, "toggle").click();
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
        : axialFields(input);
      if (solver) {
        const expected = input.nodes[2].load_x * 2 / (200e9 * 0.001);
        assert.ok(Math.abs(result.nodes[2].ux - expected) < 1e-15, "Incorrect signed tip displacement");
      }
    } catch (error) {
      return route.fulfill({ json: { job: { job_id: id, status: "failed", message: error.message } } });
    }
    await route.fulfill({ json: { job: { job_id: id, status: "completed", progress: 1 }, result } });
  });
  await openWorkbench(page);
  await invoke(page, "state/replace" + kinds[kind] + "Model", bar(kind));
  await invoke(page, "selection/saveSet", { kind: "node", name: "Tip", ids: ["n2"] });
  return inputs;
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
