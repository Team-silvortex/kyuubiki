import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { exportWorkflowPackage } from "./workbench-subgraph-package.shared.mjs";
import { describe } from "./workbench-leselang-parameter.shared.mjs";

// Recreate the author's panel through Workbench. Do not let a prior result
// or a pre-filled layout supply an answer or an implicit temperature scale.
export async function conductionPanel(page, builder, posts, { importGraph, file, shots, readback, confirmedResult }) {
  const example = JSON.parse(await readFile(new URL(
    "../../docs/assets/workflows/conduction-two-sections.workflow-package.json", import.meta.url)));
  const { editor_results: layout, ...workflow } = example.workflow;
  const count = posts.length;
  await importGraph(page, builder, file({ ...example, workflow }));
  await builder.getByRole("button", { name: "Result panel", exact: true }).click();
  const editor = page.locator("dialog[data-wr-designer][open]");
  const add = editor.locator("[data-wr-add]");
  const title = editor.locator("[data-wr-title]");
  const pointer = editor.locator("[data-wr-pointer]");
  const accept = editor.locator("[data-wr-accept]");
  const source = editor.locator("[data-wr-source]");
  await add.click();
  assert.equal(await pointer.inputValue(), "/max_heat_flux");
  assert.ok(await source.isDisabled());
  await pointer.fill("/max_temperature");
  assert.equal(await source.inputValue(), "", "changing source cannot carry W/m² into temperature");
  assert.deepEqual(await source.locator("option:not(:disabled)").allTextContents(), ["°C", "K"]);
  assert.ok(await accept.isDisabled());
  await title.fill("Peak temperature");
  await source.selectOption("°C");
  await add.click();
  await title.fill("Heat flux magnitude");
  await editor.locator("[data-wr-unit]").selectOption("kW/m²");
  await editor.locator("[data-wr-new]").selectOption("xy");
  await add.click();
  assert.equal(await editor.locator("[data-wr-rows]").inputValue(), "/nodes");
  assert.equal(await pointer.first().inputValue(), "/x");
  assert.equal(await pointer.last().inputValue(), "/temperature");
  assert.ok(await editor.locator("[data-wr-x-source]").isDisabled());
  await editor.locator("[data-wr-x-name]").fill("Position");
  await editor.locator("[data-wr-x-unit]").selectOption("mm");
  await title.fill("Temperature");
  await source.selectOption("K");
  assert.ok(await accept.isDisabled(), "all temperature values on one output must use the same source scale");
  await source.selectOption("°C");
  assert.ok(await accept.isEnabled(), await editor.innerText());
  assert.equal(await editor.locator("[data-wr-widget]").count(), 0);
  await accept.click();
  const rebuilt = JSON.parse((await exportWorkflowPackage(page, builder)).buffer);
  assert.deepEqual(rebuilt.workflow.editor_results, layout);
  assert.equal(posts.length, count);
  await importGraph(page, builder, file(example));
  await builder.locator('[data-workflow-builder-action="run-draft"]').click();
  const dialog = page.locator("dialog[data-workflow-run-panel][open]");
  assert.equal(await dialog.locator("[data-wr-job], [data-wr-widget]").count(), 0);
  const run = dialog.locator("[data-wr-submit]");
  assert.ok(await run.isEnabled(), await dialog.innerText());
  await run.click();
  await confirmedResult(dialog);
  assert.equal(await dialog.locator(".sg-param").count(), 0);
  assert.equal(await describe(page), null, "an output-only layout does not authorize parameter edits");
  assert.equal(posts.length, count + 1);
  const job = posts.at(-1);
  assert.equal(job.graph.editor_results, undefined);
  const rod = JSON.parse(workflow.input_artifact_texts.rod);
  assert.deepEqual(job.input_artifacts, { rod });
  const id = await dialog.locator("[data-wr-job]").innerText();
  const stored = (await readback(id, job.graph, ["conduction"]))["probe.result"];
  return verifyConduction(dialog, id, stored, rod, shots);
}

async function verifyConduction(dialog, id, stored, rod, shots) {
  const close = (a, b) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < 1e-8, a + " != " + b);
  // Constant area, 120 mm at k=15 then 180 mm at k=45. Compare the actual
  // submitted stations against two thermal resistances in series, not FEM.
  const flux = (80 - 20) / (0.12 / 15 + 0.18 / 45);
  assert.equal(stored.nodes.length, 8);
  assert.equal(stored.elements.length, 7);
  close(stored.max_heat_flux, flux);
  close(stored.max_temperature, 80);
  for (const el of stored.elements) close(el.heat_flux, flux);
  const metric = path => dialog.locator('[data-wr-path="/' + path + '"]').getAttribute("value");
  close(Number(await metric("max_heat_flux")), flux / 1000);
  close(Number(await metric("max_temperature")), 80);
  const profile = dialog.locator('[data-wr-widget="xy"]');
  const cursor = profile.getByRole("slider");
  await cursor.press("Home");
  const marks = await profile.locator("polyline").evaluate(line => Array.from(line.points, p => p.x));
  const readings = [];
  for (const [i, node] of stored.nodes.entries()) {
    const x = rod.nodes[i].x;
    const temperature = 80 - flux * (Math.min(x, 0.12) / 15 + Math.max(0, x - 0.12) / 45);
    close(node.x, x);
    close(node.temperature, temperature);
    assert.ok(Math.abs((marks[i] - marks[0]) / (marks.at(-1) - marks[0]) - x / 0.3) < 1e-6);
    if (i) await cursor.press("ArrowRight");
    const shown = await profile.locator("data").evaluateAll(nodes => nodes.map(n => +n.value));
    close(shown[0], x * 1000);
    close(shown[1], temperature);
    readings.push(shown);
  }
  await cursor.press("Home");
  for (let i = 0; i < 4; i++) await cursor.press("ArrowRight");
  await cursor.evaluate(el => el.blur());
  if (shots) await dialog.screenshot({ path: shots + "/conduction.png" });
  if (process.env.KYUUBIKI_WORKFLOW_RECALL_SHOTS === "1")
    await dialog.screenshot({ path: "docs/assets/screenshots/workbench-workflow-conduction.png" });
  await dialog.locator("[data-wr-close]").click();
  return { id, flux_W_m2:stored.max_heat_flux, mm_degC:readings };
}
