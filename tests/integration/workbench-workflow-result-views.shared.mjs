import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe } from "./workbench-leselang-parameter.shared.mjs";
import { exportWorkflowPackage } from "./workbench-subgraph-package.shared.mjs";

// Delay two browser reads only. The real handlers must ignore both stale data and stale errors.
export async function importOutOfOrder(page, builder, pack, { chooseJson, importGraph }) {
  const old = JSON.parse(pack.buffer);
  const inputs = old.workflow.input_artifact_texts;
  inputs.start = JSON.stringify({ ...JSON.parse(inputs.start), tip_force: 321 });
  await page.evaluate(() => {
    const read = File.prototype.text;
    window.heldReads = new Map();
    File.prototype.text = async function () {
      if (!this.name.startsWith("delayed-")) return read.call(this);
      const text = await read.call(this);
      return new Promise(resolve => {
        window.heldReads.set(this.name, () => resolve(text));
        if (window.heldReads.size === 2) File.prototype.text = read;
      });
    };
  });
  const tools = builder.locator('[data-workflow-builder-tools="secondary"]');
  for (const [kind, content] of [["Dataset", "{"], ["Graph", JSON.stringify(old)]]) {
    await tools.locator("summary").click();
    const name = "delayed-" + kind + ".json";
    await chooseJson(page, tools.getByRole("menuitem", { name: "Import " + kind + " JSON", exact: true }),
      { ...pack, name, buffer: Buffer.from(content) });
    await page.waitForFunction(name => window.heldReads.has(name), name);
  }
  await importGraph(page, builder, pack);
  await page.evaluate(async () => {
    for (const release of [...window.heldReads.values()].reverse()) release();
    delete window.heldReads;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await builder.locator('[data-workbench-alert-id="workflow-builder-import-success"]').count(), 1);
  assert.equal(await page.locator('[data-workbench-alert-id="workflow-builder-dataset-error"]').count(), 0);
}

export async function checkDraftRoundTrip(page, dialog, posts, id) {
  const show = tab => page.locator('[data-workflow-surface-tab="' + tab + '"]').click();
  const draft = page.locator('[data-workflow-builder-action="run-draft"]');
  const apply = dialog.locator("[data-wr-edit]");
  const factor = dialog.getByLabel("Round 1 area factor", { exact: true });
  const visit = await describe(page);
  await factor.fill("0.65");
  await apply.click();
  await dialog.waitFor({ state: "detached", timeout: 2500 });
  assert.equal(posts.length, 1, "applying the focused field never clicks Run");
  await show("runs");
  await page.locator('[data-workflow-run-id="' + id + '"]').waitFor();
  const dismissReplacement = async () => {
    await page.locator('[data-wr-resume][data-phase="completed"]').click();
    assert.equal(await factor.inputValue(), "0.5", "the submitted version is separate from the working copy");
    assert.equal(await dialog.locator("[data-wr-job]").innerText(), id);
    let warning;
    page.once("dialog", async prompt => { warning = prompt.message(); await prompt.dismiss(); });
    await apply.click();
    assert.match(warning, /Replace the current draft/);
    await dialog.locator("[data-wr-close]").click();
  };
  await dismissReplacement();
  await show("builder");
  await draft.click();
  assert.equal(await factor.inputValue(), "0.65", "the user's working copy survives a visit to Runs");
  assert.equal(await dialog.locator("[data-field=tip_force]").innerText(), "160");
  assert.equal(await dialog.locator("[data-wr-job]").count(), 0);
  assert.notEqual((await describe(page)).binding, visit.binding);
  await dialog.locator("[data-wr-close]").click();
  await page.locator('[aria-label="workbench-rail:model"]').click();
  await draft.waitFor({ state: "hidden" });
  await page.locator('[aria-label="workbench-rail:workflow"]').click();
  await show("builder");
  await dismissReplacement();
  await draft.click();
  assert.equal(await factor.inputValue(), "0.65");
  assert.equal(await dialog.locator("[data-field=tip_force]").innerText(), "160");
  assert.equal(posts.length, 1);
  await factor.fill("0.5");
  await factor.press("Enter");
}

export async function startWithoutAnyEditorMetadata(page, builder, pack, { importGraph, file, shots }) {
  const plain = JSON.parse(pack.buffer);
  delete plain.workflow.editor_subgraphs;
  delete plain.workflow.editor_results;
  await importGraph(page, builder, file(plain));
  const open = builder.locator("[data-wr-design]");
  await builder.getByRole("button", { name: "Result panel", exact: true }).waitFor();
  await open.click();
  const designer = page.locator("dialog[data-wr-designer][open]");
  const add = designer.locator("[data-wr-add]");
  const accept = designer.locator("[data-wr-accept]");
  const pointer = designer.locator("[data-wr-pointer]");
  const title = designer.locator("[data-wr-title]");
  await add.click();
  await title.fill("Bar stress");
  await designer.locator("[data-wr-port]").selectOption("reached.pair");
  await pointer.fill("/thin_max_stress");
  assert.ok(await accept.isDisabled(), "unknown source units require a choice");
  await designer.locator("[data-wr-source]").selectOption("Pa");
  assert.equal(await designer.locator("[data-wr-unit] option[value=mm]").count(), 0);
  await designer.locator("[data-wr-unit]").selectOption("kPa");
  await designer.locator("[data-wr-new]").selectOption("xy");
  await add.click();
  await title.fill("Thin bar response");
  await designer.locator("[data-wr-rows]").fill("/thin_nodes");
  await designer.locator("[data-wr-x-name]").fill("Station");
  await pointer.first().fill("/x");
  await designer.locator("[data-wr-x-source]").selectOption("m");
  await designer.locator("[data-wr-x-unit]").selectOption("mm");
  await pointer.last().fill("/displacement");
  await designer.locator("[data-wr-source]").selectOption("m");
  await designer.locator("[data-wr-unit]").selectOption("µm");
  assert.ok(await accept.isEnabled());
  assert.equal(await designer.locator("canvas, svg, data").count(), 0);
  await designer.locator("[data-wr-index='0']").click();
  await pointer.fill("/thin_nodes/0/displacement");
  await designer.locator("[data-wr-source]").selectOption("mm");
  assert.ok(await accept.isDisabled());
  await designer.locator("[data-wr-invalid='1']").click();
  assert.equal(await title.inputValue(), "Thin bar response");
  await designer.locator("[data-wr-index='0']").click();
  await designer.locator("[data-wr-source]").selectOption("m");
  await designer.locator("[data-wr-unit]").selectOption("mm");
  assert.ok(await accept.isEnabled());
  await pointer.fill("/thin_max_stress");
  await designer.locator("[data-wr-source]").selectOption("Pa");
  await designer.locator("[data-wr-unit]").selectOption("kPa");
  await page.setViewportSize({ width: 390, height: 710 });
  assert.ok(await designer.evaluate(el => [el, ...el.querySelectorAll(".wr-body, section, .wr-foot, label")].every(
    item => item.scrollWidth <= item.clientWidth + 1)));
  const picker = designer.locator(".wr-picker");
  assert.ok(await picker.isVisible());
  await picker.selectOption("0");
  assert.equal(await title.inputValue(), "Bar stress");
  await picker.selectOption("1");
  assert.equal(await title.inputValue(), "Thin bar response");
  if (shots) await designer.screenshot({ path: shots + "/workflow-run-blank.png" });
  await accept.click();
  const exported = await exportWorkflowPackage(page, builder);
  const { workflow } = JSON.parse(exported.buffer);
  assert.deepEqual(workflow.graph, plain.workflow.graph);
  assert.deepEqual(workflow.editor_results.items.map(i => [i.kind, i.output, i.unit]), [
    ["metric", "reached.pair", "kPa"], ["xy", "reached.pair", "µm"],
  ]);
  assert.equal(workflow.editor_results.items[1].x_unit, "mm");
  await importGraph(page, builder, exported);
  await builder.locator('[data-workflow-builder-action="run-draft"]').click();
  const dialog = page.locator("dialog[data-workflow-run-panel][open]");
  await dialog.waitFor();
  assert.equal(await dialog.locator(".sg-param").count(), 0);
  assert.equal(await dialog.locator(".wr-read dt").allTextContents().then(v => v.join(",")), "Bar stress,Thin bar response");
  assert.equal(await describe(page), null, "a result layout does not grant parameter access");
  assert.ok(await dialog.locator("[data-wr-submit]").isEnabled());
  await dialog.locator("[data-wr-close]").click();
}

// From an unmodified SDK fixture, build a comparison across two native
// outputs. No adapter or summary operator is required to produce the chart.
export async function compareParallelBars(page, builder, sdk, posts, { importGraph, file, shots, readback }) {
  await page.evaluate(() => window.__kyuubikiPwdt.invoke("settings/patch", { language: "en" }));
  await page.locator('[data-workflow-surface-tab="builder"]').click();
  await importGraph(page, builder, file(sdk.graph));
  const count = posts.length;
  await builder.locator("[data-wr-design]").click();
  const editor = page.locator("dialog[data-wr-designer][open]");
  await editor.locator("[data-wr-new]").selectOption("bars");
  await editor.locator("[data-wr-add]").click();
  await editor.locator("[data-wr-title]").fill("Parallel · tip displacement");
  await editor.locator("[data-wr-port]").selectOption("pair.thin");
  const samples = editor.locator(".wr-bind-sample");
  for (const [index, label] of ["Thin", "Thick"].entries()) {
    const sample = samples.nth(index);
    await sample.locator('input[type="text"]').fill(label);
    await sample.locator("[data-wr-pointer]").fill("/tip_displacement");
  }
  const accept = editor.locator("[data-wr-accept]");
  assert.ok(await accept.isDisabled(), "twice the same port and pointer is not a comparison");
  await editor.locator("[data-wr-point-port]").selectOption("pair.thick");
  for (const key of ["source", "point-source"]) {
    const unit = editor.locator("[data-wr-" + key + "]");
    assert.equal(await unit.inputValue(), "m");
    assert.ok(await unit.isDisabled());
  }
  await editor.locator("[data-wr-unit]").selectOption("µm");
  await accept.click();
  const exported = await exportWorkflowPackage(page, builder);
  const { workflow } = JSON.parse(exported.buffer);
  assert.deepEqual(workflow.editor_results.items[0].points, [
    { label: "Thin", path: "/tip_displacement" },
    { label: "Thick", path: "/tip_displacement", output: "pair.thick", source_unit: "m" },
  ]);
  assert.deepEqual(workflow.input_artifact_texts, {});
  await importGraph(page, builder, file(sdk.graph));
  await builder.getByRole("button", { name: "Result panel", exact: true }).waitFor();
  await importGraph(page, builder, exported);
  await builder.getByRole("button", { name: "Result panel · 1", exact: true }).waitFor();
  await builder.locator('[data-workflow-builder-action="run-draft"]').click();
  const dialog = page.locator("dialog[data-workflow-run-panel][open]");
  await dialog.waitFor();
  assert.ok(await dialog.locator("[data-wr-submit]").isDisabled(), "an empty template must wait for complete inputs");
  await dialog.locator("[data-wr-input]").setInputFiles(file(sdk.input_artifacts));
  const run = dialog.locator("[data-wr-submit]");
  await run.click();
  await dialog.locator(".wr-state:is([data-phase=completed],[data-phase=failed],[data-phase=unconfirmed])")
    .waitFor({ timeout: 45_000 });
  assert.equal(await dialog.locator(".wr-state").getAttribute("data-phase"), "completed", await dialog.innerText());
  assert.equal(posts.length, count + 1);
  const job = posts.at(-1);
  assert.deepEqual(job.input_artifacts, sdk.input_artifacts);
  assert.equal(job.graph.editor_results, undefined);
  assert.deepEqual(job.graph.nodes.map(node => node.id), sdk.graph.nodes.map(node => node.id));
  const id = await dialog.locator("[data-wr-job]").innerText();
  const actual = await readback(id, job.graph, ["solve_thin", "solve_thick"]);
  const chart = dialog.locator('[data-wr-widget="bars"]');
  assert.equal(await chart.locator("small").innerText(), "µm");
  assert.equal(await dialog.locator(".wr-outlet").innerText(), "pair.thin · pair.thick");
  assert.equal(await dialog.locator(".wr-report .wr-raw:not([open])").count(), 2);
  assert.equal(await dialog.locator(".wr-report [data-wr-input]").count(), 1);
  const values = {};
  for (const side of ["thin", "thick"]) {
    const key = "pair." + side;
    const value = actual[key].tip_displacement;
    const { area, tip_force, length, youngs_modulus } = sdk.input_artifacts[side];
    assert.ok(Math.abs(value / (length * tip_force / (area * youngs_modulus)) - 1) < 1e-10);
    const point = chart.locator('data[data-wr-output="' + key + '"]');
    assert.equal(await point.getAttribute("data-native"), String(value));
    assert.equal(await point.getAttribute("value"), String(value * 1e6));
    values[key] = value * 1e6;
  }
  if (shots) await dialog.screenshot({ path: shots + "/workflow-run-parallel.png" });
  if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS === "1")
    await dialog.screenshot({ path: "docs/assets/screenshots/workbench-workflow-run-parallel.png" });
  await dialog.locator("[data-wr-close]").click();
  // Import the portable tutorial version, without test-specific placement tags.
  // The package supplies the two inputs but must never restore a prior job.
  const portable = JSON.parse(await readFile(new URL(
    "../../docs/assets/workflows/parallel-bars.workflow-package.json", import.meta.url)));
  assert.deepEqual(portable.workflow.editor_results, workflow.editor_results);
  await importGraph(page, builder, file(portable));
  await builder.locator('[data-workflow-builder-action="run-draft"]').click();
  await dialog.waitFor();
  assert.equal(await dialog.locator("[data-wr-job], [data-wr-widget]").count(), 0);
  assert.ok(await run.isEnabled(), await dialog.innerText());
  await run.click();
  await dialog.locator('.wr-state[data-phase=completed]').waitFor({ timeout: 45_000 });
  assert.equal(posts.length, count + 2);
  const next = posts.at(-1);
  assert.deepEqual(next.input_artifacts, job.input_artifacts);
  assert.ok(next.graph.nodes.every(n => !n.placement_tags?.length));
  assert.equal(next.graph.editor_results, undefined);
  const portableId = await dialog.locator("[data-wr-job]").innerText();
  assert.notEqual(portableId, id);
  const repeated = await readback(portableId, next.graph, ["solve_thin", "solve_thick"]);
  for (const [key, value] of Object.entries(values)) {
    assert.deepEqual(repeated[key], actual[key]);
    const point = chart.locator('data[data-wr-output="' + key + '"]');
    assert.equal(await point.getAttribute("value"), String(value));
  }
  await dialog.locator("[data-wr-close]").click();
  return { id, portableId, unit: "µm", values };
}
