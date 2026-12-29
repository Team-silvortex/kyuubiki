import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { PROJECT_ID, exportProject, importProject, installProjectWorkbenchTestHooks, invoke, openProjectManager, openSavedModels,
  openWorkbench, runtime, usingWorkbench } from "./workbench-ui-project-fixture.shared.mjs";

installProjectWorkbenchTestHooks();
const pilot = process.env.KYUUBIKI_PILOT_LINUX_RUN;
const output = process.env.KYUUBIKI_PILOT_REOPEN_ARCHIVE;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const units = { x: "m", uy: "m", load_y: "N", youngs_modulus: "Pa", moment_of_inertia: "m^4" };
const cohort = new URL("../../evidence/lab-cantilever/cantilever-cross-host-20261127/", import.meta.url);
const currentRun = JSON.parse(await readFile(new URL(
  "../../releases/usability-evidence/current/cold-cantilever-3.10.3.json", import.meta.url), "utf8"));
const novemberManifest = "46a3c680f9a4e9d9b7f97f22b22352e0035896139edcf541cb49eef7abb52782";

async function sealedReview() {
  const archive = await readFile(new URL("cantilever-linux-review.kyuubiki", cohort));
  assert.equal(sha(archive), "97c0d229bc960e27a77b8521f0a4b3af5a35113a223b31e35182fd0324eb414a");
  return archive;
}

// The reference is the pinned solver run, never the project being inspected.
// Only read its known regular members in memory, without extracting a working tree.
async function sealedLinuxReader() {
  const bundle = await readFile(new URL("beam-cross-host-evidence.tar.gz", cohort));
  assert.equal(sha(bundle), "ac980743b633e8a82dbbc0fcc57dbe8d4d54d3e8bc06d485a8408a42b072a420");
  return retainedFiles(bundle, "tmp/cantilever-linux-week2-20261127/");
}

async function currentSdkReview() {
  const bundle = await readFile(new URL("../../evidence/lab-cantilever/cold-pair-3.10.3-20261223.tar.gz", import.meta.url));
  assert.equal(sha(bundle), currentRun.raw.sha256);
  const bytes = retainedFiles(bundle, "pilot-linux-3103/run/")("cantilever-review.kyuubiki.json");
  assert.equal(sha(bytes), currentRun.linux.sdk_review_sha256);
  const project = JSON.parse(bytes);
  assert.equal(project.jobs.length, 6);
  for (const job of project.jobs) {
    assert.equal(job.worker_id, currentRun.linux.agent_id);
    assert.equal(job.run_id, currentRun.linux.run_id);
    assert.equal(job.definition_sha256, currentRun.sdk_definition_sha256);
  }
  return bytes;
}

function retainedFiles(bundle, prefix) {
  const tar = gunzipSync(bundle, { maxOutputLength: 1024 * 1024 });
  return name => {
    const member = prefix + name;
    const header = tar.indexOf(member + "\0");
    assert.ok(header >= 0 && header % 512 === 0, `missing sealed member: ${name}`);
    assert.equal(tar[header + 156], 0x30, "expected a regular file");
    const size = Number.parseInt(tar.toString("ascii", header + 124, header + 136), 8);
    const start = header + 512;
    assert.ok(size > 0 && start + size <= tar.length);
    return tar.subarray(start, start + size);
  };
}

async function casesForRehearsal({ requireLinux = false } = {}) {
  if (!pilot && !requireLinux) {
    assert.ok(!output, "do not publish a synthetic fixture as a pilot archive");
    const { nodes, elements } = JSON.parse(await readFile(new URL(
      "../../apps/frontend/public/models/cantilever-beam-1d.json", import.meta.url)));
    const input = { nodes, elements, job_id: "archive-fixture-job" };
    return [{ id: "fixture-only", worker: "fixture-agent", input, result: { input: { nodes, elements }, marker: 42 } }];
  }
  const read = pilot ? name => readFile(path.join(pilot, name)) : await sealedLinuxReader();
  const bytes = await read("predictions.json");
  const manifest = JSON.parse(bytes);
  if (pilot && sha(bytes) === currentRun.linux.predictions_sha256) {
    assert.equal(manifest.run_id, currentRun.linux.run_id);
    assert.equal(manifest.agent_id, currentRun.linux.agent_id);
    assert.equal(manifest.sdk_version, currentRun.version);
    assert.equal(manifest.definition_sha256, currentRun.sdk_definition_sha256);
  } else {
    assert.equal(sha(bytes), novemberManifest, "expected a reviewed Linux run");
  }
  assert.equal(manifest.rows.length, 6);
  return Promise.all(manifest.rows.map(async (row) => {
    const retained = async (kind) => {
      const bytes = await read(row.case + "-" + kind + ".json");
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

test("read-only preview can reopen a revised document at the same path without an import", { timeout: 90_000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "kyuubiki-preview-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, "notes.kyuubiki.json");
  const put = name => writeFile(filename, JSON.stringify({
    project_schema_version: "kyuubiki.project/v2", project: { project_id: "notes", name },
    models: [], model_versions: [], jobs: [], results: [],
  }));
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await exchange(page);
    const preview = page.locator(".project-archive-reader");
    const picker = preview.locator('input[type="file"]');
    const selectFile = async () => {
      const choosing = page.waitForEvent("filechooser");
      await picker.press("Enter");
      // A buffer upload always fires change. A real path exposes same-file cancellation.
      await (await choosing).setFiles(filename);
    };
    const title = preview.locator('[data-workbench-archive="open"] > strong');
    await put("First notes");
    await selectFile();
    await title.waitFor();
    assert.equal(await title.innerText(), "First notes");
    await picker.dispatchEvent("cancel", { bubbles: true });
    assert.equal(await title.innerText(), "First notes");
    await put("Revised notes");
    await selectFile();
    await preview.getByText("Revised notes", { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await title.innerText(), "Revised notes");
    assert.equal(await title.count(), 1);
    await writeFile(filename, "incomplete");
    await selectFile();
    await preview.getByRole("alert").waitFor();
    assert.equal(await title.count(), 0, "an unreadable edition never shows a stale preview");
    await put("Repaired notes");
    await selectFile();
    await preview.getByText("Repaired notes", { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await preview.getByRole("alert").count(), 0);

    // Hold only the first reply, after the bytes were read. The same path can now be edited safely.
    for (const late of ["success", "error", "new-error", "closed"]) {
      if (late === "error") await writeFile(filename, "unfinished");
      else await put("Superseded notes");
      await page.evaluate(name => {
        const read = File.prototype.text;
        File.prototype.text = async function () {
          if (this.name !== name) return read.call(this);
          File.prototype.text = read;
          const bytes = await read.call(this);
          await new Promise(resolve => { window.releaseNote = resolve; });
          return bytes;
        };
      }, path.basename(filename));
      await selectFile();
      await page.waitForFunction(() => typeof window.releaseNote === "function");
      assert.equal(await title.count(), 0, "a pending file must not still show the previous edition");
      assert.equal(await preview.getByRole("alert").count(), 0);
      await preview.getByRole("progressbar").waitFor();
      if (late === "new-error") await writeFile(filename, "not finished");
      else await put("Current notes");
      await selectFile();
      if (late === "new-error") await preview.getByRole("alert").waitFor();
      else await preview.getByText("Current notes", { exact: true }).waitFor();
      if (late === "closed") await preview.locator('[data-workbench-archive="close"]').click();
      await page.evaluate(async () => {
        window.releaseNote();
        delete window.releaseNote;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const shown = late === "success" || late === "error";
      assert.deepEqual(await title.allTextContents(), shown ? ["Current notes"] : [], late);
      assert.equal(await preview.getByRole("alert").count(), late === "new-error" ? 1 : 0, late);
      assert.equal(await preview.getByRole("progressbar").count(), 0, late);
      if (late === "closed") assert.ok(await picker.evaluate(el => el === document.activeElement));
    }
    assert.equal(library.writes.length, 0);
    assert.equal(runtime.state.projectMutations.length, 0);
  });
});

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

test("project Lese attachments survive import as references to renamed model IDs, not runnable startup actions",
  { timeout: 90_000 }, async () => {
    await usingWorkbench(async (page, library) => {
      const records = new Map();
      const solves = [];
      page.on("request", req => {
        if (req.method() === "POST" && req.url().includes("/jobs")) solves.push(req.url());
      });
      await page.route("**/api/v1/projects/*/lese", async route => {
        const req = route.request();
        if (!["PATCH", "GET"].includes(req.method())) return route.fallback();
        const id = new URL(req.url()).pathname.split("/").at(-2);
        if (req.method() === "PATCH") {
          const { base_revision, lese } = req.postDataJSON();
          assert.equal(base_revision, 0);
          assert.ok(!records.has(id));
          records.set(id, { project_id: id, revision: 1, lese });
        }
        return records.has(id) ? route.fulfill({ json: { script_set: records.get(id) } }) : route.fallback();
      });
      await openWorkbench(page);
      const { modelId } = await invoke(page, "model/saveAs", { name: "Fixture frame" });
      library.versions.find(v => v.model_id === modelId).name = "Initial version";
      await openSavedModels(page);
      const ui = action => page.locator('[data-project-lese="' + action + '"]');
      await ui("open").click();
      await ui("new").click();
      await ui("name").fill("Selection.lese");
      await ui("source").fill("fn main() = 0");
      assert.equal(await page.locator('[data-lese-model="' + modelId + '"]').isChecked(), true);
      await ui("save").click();
      await page.locator('[data-project-lese="editor"][data-revision="1"]').waitFor();
      await ui("close").click();

      const archive = await exportProject(page);
      const { guid } = archive.lese.scripts[0];
      assert.deepEqual(archive.lese.bindings, [{ script_guid: guid, model_id: modelId }]);
      await importProject(page, archive);
      const copy = await invoke(page, "project/listScripts");
      assert.notEqual(copy.projectId, PROJECT_ID);
      assert.equal(records.size, 2);
      const owner = library.models.find(m => m.project_id === copy.projectId);
      assert.equal(owner?.name, "Fixture frame");
      assert.notEqual(owner.model_id, modelId);
      assert.equal(library.versions.find(v => v.model_id === owner.model_id).name, "Initial version");
      assert.deepEqual(records.get(copy.projectId).lese.bindings, [{ script_guid: guid, model_id: owner.model_id }]);
      assert.deepEqual(records.get(copy.projectId).lese.scripts, archive.lese.scripts);
      assert.deepEqual(copy.scripts[0].model_ids, [owner.model_id]);
      assert.equal(Object.hasOwn(copy.scripts[0], "source"), false);
      assert.deepEqual(solves, []);
    });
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
  timeout: 150_000,
}, async () => {
  if (handoff) assert.ok(pilot, "a custom handoff requires KYUUBIKI_PILOT_LINUX_RUN, not synthetic cases");
  const cases = await casesForRehearsal({ requireLinux: true });
  await reopenArchive(cases, handoff ? await readFile(handoff) : await sealedReview());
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
      if (metadata) {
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
    await panel.locator('[data-workbench-archive="close"]').click();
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

test("review the six nominal predictions by load without importing or re-dispatching", { timeout: 150_000 }, async () => {
  const linux = await sealedReview();
  const zip = createRequire(new URL("../../apps/frontend/package.json", import.meta.url))("jszip");
  const source = JSON.parse(await (await zip.loadAsync(linux)).file("project.json").async("string"));
  const sdk = process.env.KYUUBIKI_PILOT_SDK_REVIEW;
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await exchange(page);
    const writes = [];
    page.on("request", req => {
      if (req.url().includes("/api/") && !["GET", "OPTIONS", "HEAD"].includes(req.method())) writes.push(req.method());
    });
    const reader = page.locator(".project-archive-reader");
    const picker = reader.locator('input[type="file"]');
    const select = reader.locator('[data-workbench-archive="job"]');
    const target = reader.locator('[data-workbench-review="target"]');
    const compare = async (bytes, json, capture = false) => {
      await picker.setInputFiles({ name: json ? "sdk.kyuubiki.json" : "linux.kyuubiki",
        mimeType: json ? "application/json" : "application/zip", buffer: bytes });
      const grid = reader.locator('[data-workbench-review="matched"]');
      await grid.waitFor({ timeout: 10_000 });
      assert.match(await grid.innerText(), /6\/6/);
      assert.deepEqual(await target.locator("[data-over]").evaluateAll(els => els.map(el => el.dataset.over)), ["true", "false"]);
      const cells = grid.locator("button[data-case]");
      await grid.scrollIntoViewIfNeeded();
      const clipped = await grid.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        const clipped = [];
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          const box = parent.getBoundingClientRect();
          if (getComputedStyle(parent).overflowX !== "visible" &&
              (bounds.left < box.left - 1 || bounds.right > box.left + parent.clientWidth + 2)) {
            clipped.push([parent.className, parent.clientWidth, Math.round(bounds.width)]);
          }
        }
        return clipped;
      });
      assert.deepEqual(clipped, [], "both thicknesses must fit the visible project dock");
      assert.deepEqual(await cells.locator("span").allTextContents(),
        ["-0.429415", "-0.181159", "-0.858830", "-0.362319", "-1.717660", "-0.724638"]);
      assert.deepEqual(await cells.locator("small").allTextContents(), await cells.locator("span").allTextContents());
      for (const [i, name] of ["T3-F1", "T4-F1", "T3-F2", "T4-F2", "T3-F3", "T4-F3"].entries()) {
        const cell = cells.nth(i);
        await cell.focus();
        await page.keyboard.press("Enter");
        const id = await cell.getAttribute("data-case");
        assert.ok(id.endsWith("-" + name));
        assert.equal(await select.inputValue(), id);
        assert.equal(await cell.getAttribute("aria-pressed"), "true");
        const tip = reader.locator('[data-workbench-archive="displacements"] tbody tr').filter({ hasText: "tip" });
        assert.equal((Number(await tip.locator("td").textContent()) * 1000).toFixed(6), await cell.locator("span").textContent());
      }
      await select.selectOption(await cells.first().getAttribute("data-case"));
      assert.equal(await cells.first().getAttribute("aria-pressed"), "true");
      assert.equal(await grid.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      if (capture) {
        await invoke(page, "settings/patch", { language: "zh" });
        await grid.getByText(/自由端位移预测/).waitFor({ timeout: 5000 });
        await page.locator('[data-workbench-resize="sidebar"]').press("End");
        await cells.last().click();
        assert.match(await select.inputValue(), /-T4-F3$/);
        assert.equal(await grid.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
        if (process.env.KYUUBIKI_PILOT_REVIEW_SCREENSHOT) {
          await grid.screenshot({ path: process.env.KYUUBIKI_PILOT_REVIEW_SCREENSHOT });
        }
        await invoke(page, "settings/patch", { language: "en" });
      }
      await reader.locator('[data-workbench-archive="close"]').click();
      assert.equal(await grid.count(), 0);
    };
    await compare(linux, false);
    const installed = await currentSdkReview();
    const bytes = sdk ? await readFile(sdk) : installed;
    if (sdk && pilot && sha(await readFile(path.join(pilot, "predictions.json"))) === currentRun.linux.predictions_sha256) {
      assert.equal(sha(bytes), currentRun.linux.sdk_review_sha256);
    }
    if (!installed.equals(bytes)) await compare(installed, true);
    await compare(bytes, true, true);
    const copy = { ...source, models: [], model_versions: [], workspace_snapshot: null,
      store_manifest: null, jobs: source.jobs.toReversed(), results: source.results.toReversed() };
    await compare(Buffer.from(JSON.stringify(copy)), true);
    // Reuse recorded solver output, swapping the presentation order (A is
    // thicker than B). A real new SDK export can be replayed here as well.
    const swapped = structuredClone(copy);
    for (const job of swapped.jobs) {
      const result = swapped.results.find(r => r.job_id === job.job_id);
      job.study = "kyuubiki.cantilever-pilot/v2";
      job.method = "solve_beam_1d";
      job.parameters = { span_mm: 200, width_mm: 20, thickness_mm: [4, 3], youngs_gpa: [69, 69], loads_n: [0.5, 1, 2] };
      Object.assign(job.units, { max_stress: "Pa", max_moment: "N m", total_strain_energy: "J" });
      job.simulation_case_id = job.simulation_case_id.replace("T3", "B").replace("T4", "A");
      job.job_id = job.input.job_id = result.job_id = job.run_id + "-" + job.simulation_case_id;
    }
    const openVariant = async (data, state) => {
      await picker.setInputFiles({ name: "designs.kyuubiki.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(data)) });
      const grid = reader.locator(`[data-workbench-review="${state}"]`);
      await grid.waitFor({ timeout: 5000 });
      if (state === "matched") {
        const p = data.jobs[0].parameters;
        assert.deepEqual(await grid.locator("thead th").allTextContents(), ["F (N)",
          ...["A", "B"].map((label, i) => `${label} · ${p.thickness_mm[i]} mm · ${p.youngs_gpa[i]} GPa`)]);
        assert.deepEqual(await grid.locator("tbody th").allTextContents(), p.loads_n.map(String));
        assert.equal(await grid.locator("button[data-case]").count(), 6);
        const last = grid.locator("button[data-case]").last();
        await last.click();
        assert.match(await select.inputValue(), /-B-F3$/);
        const tip = data.results.find(r => r.job_id.endsWith("-B-F3")).result.nodes.find(n => n.id === "tip");
        assert.equal(await last.locator("span").textContent(), (tip.uy * 1000).toFixed(6));
        assert.equal(await grid.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      } else {
        assert.equal(await target.count(), 0);
      }
      await reader.locator('[data-workbench-archive="close"]').click();
    };
    await openVariant(swapped, "matched");
    const custom = process.env.KYUUBIKI_PILOT_CUSTOM_REVIEW;
    const designs = custom ? JSON.parse(await readFile(custom, "utf8")) : swapped;
    if (custom) await openVariant(designs, "matched");
    for (const change of [
      d => { d.jobs[0].parameters.youngs_gpa[1] += 1; },
      d => { d.jobs.forEach(j => j.parameters.width_mm += 1); },
      d => { d.jobs[0].study = "kyuubiki.cantilever-pilot/v1"; },
      d => { [d.results[0].result, d.results[3].result] = [d.results[3].result, d.results[0].result]; },
    ]) {
      const mixed = structuredClone(designs);
      change(mixed);
      await openVariant(mixed, "unavailable");
    }
    for (const [state, mutate] of [
      ["mismatch", data => { data.results[0].result.nodes[2].uy *= -1; }],
      ["mismatch", data => { data.results[0].result.total_strain_energy *= 2; }],
      ["unavailable", data => data.results.pop()],
      ["unavailable", data => { data.results[0].status = "failed"; }],
      ["unavailable", data => { data.results[0].worker_id = null; }],
      ["unavailable", data => { data.results[0].result.input.elements[0].section_modulus *= (1 + Number.EPSILON); }],
      ["unavailable", data => { data.jobs[0].units.uy = "mm"; }],
      ["unavailable", data => { data.jobs[0].input.nodes[0].fix_rz = false; }],
      ["unavailable", data => { data.results[0].result.input.elements[1].distributed_load_y = 1; }],
      ["unavailable", data => { data.jobs[0].thickness_mm = 3; }],
    ]) {
      const changed = structuredClone(copy);
      mutate(changed);
      await picker.setInputFiles({ name: "probe.kyuubiki.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(changed)) });
      await reader.locator(`[data-workbench-review="${state}"]`).waitFor({ timeout: 5000 });
      assert.equal(await target.count(), 0, "do not offer a design comparison on invalid records");
      if (state === "mismatch") assert.match(await reader.innerText(), /5\/6/);
      await reader.locator('[data-workbench-archive="close"]').click();
    }
    await importProject(page, copy);
    assert.match(await page.evaluate(() => window.__kyuubikiPwdt.state().message), /[Rr]ead-only/);
    assert.deepEqual(writes, []);
    assert.equal(library.writes.length, 0);
    assert.equal(runtime.state.projects.length, 1);
  });
});
