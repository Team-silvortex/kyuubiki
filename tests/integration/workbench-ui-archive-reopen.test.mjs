import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { PROJECT_ID, installProjectWorkbenchTestHooks, openProjectManager, openSavedModels,
  openWorkbench, runtime, usingWorkbench } from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();
const pilot = process.env.KYUUBIKI_PILOT_LINUX_RUN;
const output = process.env.KYUUBIKI_PILOT_REOPEN_ARCHIVE;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const units = { x: "m", uy: "m", load_y: "N", youngs_modulus: "Pa", moment_of_inertia: "m^4" };

async function casesForRehearsal() {
  if (!pilot) {
    assert.ok(!output, "do not publish a synthetic fixture as a pilot archive");
    const { nodes, elements } = JSON.parse(await readFile(new URL(
      "../../apps/frontend/public/models/cantilever-beam-1d.json", import.meta.url)));
    const input = { nodes, elements, job_id: "archive-fixture-job" };
    return [{ id: "fixture-only", worker: "fixture-agent", input, result: { input: { nodes, elements }, marker: 42 } }];
  }
  const bytes = await readFile(path.join(pilot, "predictions.json"));
  assert.equal(sha(bytes), "46a3c680f9a4e9d9b7f97f22b22352e0035896139edcf541cb49eef7abb52782");
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.rows.length, 6);
  return Promise.all(manifest.rows.map(async (row) => {
    const retained = async (kind) => {
      const bytes = await readFile(path.join(pilot, row.case + "-" + kind + ".json"));
      assert.equal(sha(bytes), row[kind + "_sha256"]);
      return JSON.parse(bytes);
    };
    const input = await retained("input"), result = await retained("result");
    assert.equal(input.job_id, row.job_id);
    assert.deepEqual(result.input, { elements: input.elements, nodes: input.nodes });
    return { id: row.case, worker: manifest.agent_id, input, result, metadata: {
      run_id: manifest.run_id, thickness_mm: row.thickness_mm, downward_force_n: row.downward_force_n,
      input_sha256: row.input_sha256, result_sha256: row.result_sha256,
    } };
  }));
}

async function exchange(page) {
  await openProjectManager(page);
  await page.locator('[data-workbench-library-project-page="exchange"]').click();
}

test("export archived cases, close the session, reopen from file without backend history", { timeout: 150_000 }, async () => {
  const cases = await casesForRehearsal();
  let archive;
  await usingWorkbench(async (page, library) => {
    const project = runtime.state.projects[0];
    project.project_id = pilot ? "pilot-" + cases[0].metadata.run_id : PROJECT_ID;
    project.inserted_at = project.updated_at = new Date().toISOString();
    project.name = pilot ? "Cantilever pilot - Linux nominal predictions" : "Archive UI fixture";
    project.description = "Isolated project for archive rehearsal. SI: x/uy in m, load_y in N, E in Pa. No specimen measurements.";
    for (const entry of cases) {
      const { id, worker, input, result, metadata } = entry;
      const { nodes, elements, job_id } = input;
      const eGpa = elements[0].youngs_modulus / 1e9;
      const model = { model_id: "model-" + id, project_id: project.project_id, name: id, kind: "beam_1d",
        latest_version_id: "version-" + id, latest_version_number: 1, model_schema_version: "kyuubiki.model/v1",
        payload: { nodes, elements, name: id, kind: "beam_1d", material: String(eGpa), youngs_modulus_gpa: eGpa },
        inserted_at: project.inserted_at, updated_at: project.updated_at };
      project.models.push(model);
      library.models.push(model);
      library.versions.push({ ...model, version_number: 1, version_id: model.latest_version_id });
      const job = { job_id, project_id: project.project_id, simulation_case_id: id, model_version_id: model.latest_version_id,
        status: "completed", worker_id: worker, progress: 1, has_result: true, units, input, ...metadata };
      runtime.state.adminJobs.push(job);
      await page.route("**/api/v1/jobs/" + job_id, (route) => route.fulfill({ json: { job, result } }));
    }
    await openWorkbench(page, project.project_id);
    await openSavedModels(page);
    await page.locator("button.history-item").filter({ hasText: cases[0].id }).first().click();
    await page.evaluate((name) => window.__kyuubikiPwdt.waitForState({ loadedModelName: name }), cases[0].id);
    await exchange(page);
    const source = page.locator("[data-workbench-exchange-source]");
    assert.equal(await source.getAttribute("data-workbench-exchange-source"), project.project_id);
    assert.equal(await source.innerText(), project.name, "show the full project name when no choice is needed");
    if (process.env.KYUUBIKI_EXCHANGE_SCREENSHOT) {
      await page.locator('[data-workbench-library-projects="panel"]').screenshot({path:process.env.KYUUBIKI_EXCHANGE_SCREENSHOT});
    }
    const download = page.waitForEvent("download");
    await page.locator('[data-workbench-library-project-action="export-zip"]').click();
    archive = await readFile(await (await download).path());
  });
  // usingWorkbench now supplies a fresh browser context and clears the mock backend.
  await reopenArchive(cases, archive);
  if (output) await writeFile(output, archive, { flag: "wx" });
});

const handoff = process.env.KYUUBIKI_PILOT_HANDOFF_ARCHIVE;
test("change export source on Exchange without going back to Manage", {timeout: 90_000}, async () => {
  await usingWorkbench(async page => {
    const second = {...runtime.state.projects[0], project_id: "another-project", name: "Second project", models: []};
    runtime.state.projects.push(second);
    await openWorkbench(page);
    await exchange(page);
    const select = page.locator('[data-workbench-library-project-field="selection"]');
    assert.equal(await select.inputValue(), PROJECT_ID);
    await select.selectOption(second.project_id);
    await page.evaluate(id => window.__kyuubikiPwdt.waitForState({selectedProjectId:id}), second.project_id);
    assert.equal(await select.inputValue(), second.project_id);
    assert.equal(await page.locator('[data-workbench-library-project-action="export-zip"]').isEnabled(), true);
  });
});

test("read the existing Hub handoff archive against the six retained Linux cases", {
  skip: !handoff && "set KYUUBIKI_PILOT_HANDOFF_ARCHIVE to the pilot export",
  timeout: 150_000,
}, async () => {
  assert.ok(pilot, "handoff acceptance requires KYUUBIKI_PILOT_LINUX_RUN, not synthetic cases");
  await reopenArchive(await casesForRehearsal(), await readFile(handoff));
});

async function reopenArchive(cases, archive) {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await exchange(page);
    let writes = 0;
    page.on("request", (req) => { if (req.url().includes("/api/") && !["GET", "OPTIONS", "HEAD"].includes(req.method())) writes++; });
    const picker = page.locator('[data-workbench-library-project-action="inspect-results"]');
    const importPicker = page.locator('[data-workbench-library-project-action="import"]');
    assert.equal(await picker.isVisible(), true);
    assert.equal(await importPicker.isVisible(), false, "read-only review must not default to writing models");
    const importSummary = page.locator(".project-exchange-import > summary");
    await importSummary.focus();
    await page.keyboard.press("Enter");
    assert.equal(await importPicker.isVisible(), true, "model import remains reachable by keyboard");
    await page.keyboard.press("Enter");
    const status = page.locator(".project-archive-reader").getByRole("status");
    await picker.setInputFiles({ name: "reopen.kyuubiki", mimeType: "application/zip", buffer: archive });
    const panel = page.locator('[data-workbench-archive="open"]');
    const select = panel.locator("select");
    await select.waitFor();
    assert.match(await status.innerText(), /reopen\.kyuubiki/);
    assert.equal(await select.locator("option").count(), cases.length);
    for (const { id, input, result, metadata, worker } of cases) {
      await select.selectOption(input.job_id);
      if (pilot) {
        const table = panel.locator('[data-workbench-archive="displacements"]');
        assert.equal(await table.locator("thead th").last().innerText(), "uy (m)");
        assert.deepEqual(await table.locator("tbody tr").evaluateAll((rows) =>
          rows.map((row) => [row.cells[0].textContent, Number(row.cells[1].textContent)])),
        result.nodes.map(({ id, uy }) => [id, uy]));
      }
      for (const [index, expected] of [input, result].entries()) {
        const details = panel.locator("details").nth(index);
        await details.locator("summary").click();
        const actual = JSON.parse(await details.locator("pre").innerText());
        if (index === 1) assert.deepEqual(actual, expected);
        else {
          assert.equal(actual.job_id, input.job_id);
          assert.equal(actual.simulation_case_id, id);
          assert.equal(actual.worker_id, worker);
          assert.deepEqual(actual.input, input);
          assert.deepEqual(actual.units, units);
          for (const [key, value] of Object.entries(metadata ?? {})) assert.equal(actual[key], value);
        }
      }
    }
    await panel.getByRole("button").click();
    assert.equal(await panel.count(), 0);
    assert.equal(await picker.evaluate(el => document.activeElement === el && el.value === ""), true);
    assert.equal(await status.innerText(), "");
    const minimal = { project_schema_version: "kyuubiki.project/v2", project: { project_id: "p", name: "partial" },
      models: [], model_versions: [], jobs: [{ project_id: "p", job_id: "j", has_result: true }], results: [] };
    const inspect = (value) => picker.setInputFiles({ name: "probe.kyuubiki.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(value)) });
    await inspect(minimal);
    await panel.waitFor();
    assert.equal(await panel.locator("details").count(), 1, "a partial export must not show an old result");
    for (const invalid of [
      { ...minimal, results: [{ job_id: "foreign", result: 42 }] },
      { ...minimal, jobs: [...minimal.jobs, ...minimal.jobs] },
      { ...minimal, jobs: [{ ...minimal.jobs[0], project_id: "other" }] },
      { ...minimal, jobs: [{ ...minimal.jobs[0], input: { job_id: "other" } }] },
    ]) {
      await inspect(invalid);
      await page.getByRole("alert").filter({ hasText: /[Aa]rchive/ }).waitFor();
      assert.match(await page.locator(".project-archive-reader").getByRole("alert").innerText(), /probe\.kyuubiki\.json/);
      assert.equal(await panel.count(), 0);
    }
    await inspect(minimal);
    await panel.waitFor();
    assert.equal(await page.locator(".project-archive-reader").getByRole("alert").count(), 0,
      "a corrected file can be retried under the same name");
    assert.equal(writes, 0);
    assert.equal(runtime.state.adminJobs.length, 0);
    assert.equal(library.writes.length, 0);
  });
}
