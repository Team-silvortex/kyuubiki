// Opt-in UI acceptance after building apps/frontend and the local study services.
// Run from the repo root: node tests/integration/workbench-history-live.mjs
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { readArchive } from "./hub-harness-readback.shared.mjs";
import "../../apps/frontend/test/support/register-alias-loader.mjs";

const { WORKBENCH_STUDY_KINDS: kinds } = await import("../../apps/frontend/src/components/workbench/workbench-study-kind-controller.ts");
const out = path.join(ROOT, "outputs");
await mkdir(out, { recursive: true });
const folder = await mkdtemp(path.join(out, "history-live-"));
console.log(path.relative(ROOT, folder));

async function invoke(page, action, payload = {}) {
  const reply = await page.evaluate(([a, p]) => window.__kyuubikiGui.invoke(a, p), [action, payload]);
  assert.ok(reply.ok && !reply.contextChanged, action);
  return reply;
}

async function readStored(api, resource, forExport = false) {
  const response = await fetch(api + "/api/v1/" + resource, { redirect: "error", signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  // JSON.stringify emits -0 as 0. Keep the original sign for the direct
  // history comparison and normalize only negative zero for the file check.
  if (forExport) return JSON.parse(await response.text(), (_, v) => Object.is(v, -0) ? 0 : v);
  return response.json();
}

async function runStudy(page, api, projectId, studyKind) {
  await invoke(page, "nav/setStudyKind", { studyKind });
  await page.waitForFunction(kind => window.__kyuubikiGui.state().studyKind === kind, studyKind);
  const { modelId } = await invoke(page, "model/saveAs", { name: "history_" + studyKind });
  await page.waitForFunction(id => window.__kyuubikiGui.state().selectedModelId === id, modelId);
  const versionId = await page.evaluate(() => window.__kyuubikiGui.state().selectedVersionId);
  assert.ok(versionId && modelId);
  const { status, jobId } = await invoke(page, "job/run");
  assert.equal(status, "completed");

  // Observe the service independently, not through the UI's result checker.
  const { job, result } = await readStored(api, "jobs/" + jobId);
  const { version } = await readStored(api, "model-versions/" + versionId);
  assert.deepEqual([version.project_id, version.model_id, version.version_id, version.kind], [projectId, modelId, versionId, studyKind]);
  assert.deepEqual([job.job_id, job.project_id, job.model_version_id, job.status], [jobId, projectId, versionId, "completed"]);
  assert.ok(job.worker_id && result.nodes.length && result.elements.length);

  // Force a different editor before returning via the real History tab.
  const other = studyKind === "beam_1d" ? "spring_1d" : "beam_1d";
  await invoke(page, "nav/setStudyKind", { studyKind: other });
  await page.waitForFunction(kind => {
    const s = window.__kyuubikiGui.state();
    return s.studyKind === kind && !s.hasResult;
  }, other);
  const archive = await readArchive({ pane: page, workbench: page, job }, 7000);
  assert.equal(archive.job.job_id, jobId);
  assert.equal(archive.job.model_version_id, versionId);
  assert.deepEqual(archive.result, result);
  await page.waitForFunction(() => window.__kyuubikiGui.state().hasResult);
  const restored = await page.evaluate(() => {
    const s = window.__kyuubikiGui.state();
    return [s.selectedProjectId, s.selectedModelId, s.selectedVersionId, s.jobStatus, s.studyKind];
  });
  assert.deepEqual(restored, [projectId, null, null, "completed", studyKind]);
  const receipt = page.locator('[data-workbench-research="receipt"][data-phase="completed"]');
  await receipt.waitFor();
  assert.ok((await receipt.innerText()).includes(jobId));
  assert.equal(await page.locator('[data-workbench-research-action="result"]').isEnabled(), true);
  await verifyCsv(page, studyKind, jobId, result);
  return { studyKind, projectId, modelId, versionId, jobId, worker: job.worker_id,
    nodes: result.nodes.length, elements: result.elements.length, restored };
}

async function verifyCsv(page, kind, jobId, result) {
  await page.locator('[data-workbench-inspector-tab-target="actions"]').click();
  const panel = page.locator("[data-workbench-inspector-actions-export]");
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 10_000 }),
    panel.getByRole("button", { name: "Export Data CSV", exact: true }).click({ timeout: 10_000 }),
  ]);
  const file = path.join(folder, kind + ".csv");
  await download.saveAs(file);
  const lines = (await readFile(file, "utf8")).trimEnd().split(/\r?\n/);
  assert.equal(lines[1], "study_kind," + kind);
  assert.equal(lines[2], "job_id," + jobId);
  for (const section of ["nodes", "elements"]) {
    const rows = result[section];
    const start = lines.indexOf(section);
    assert.ok(start > 0);
    const fields = lines[start + 1].split(",");
    // A reaction belongs to a constrained DOF, not to every node. Check the
    // entire column set and distinguish no reaction from a reaction of zero.
    const expected = [...new Set(rows.flatMap(row => Object.keys(row)))].sort();
    assert.deepEqual([...fields].sort(), expected, kind + " " + section);
    // These native fixtures use simple ids; escaped user text has its own unit tests.
    for (const [index, row] of rows.entries()) {
      assert.deepEqual(lines[start + 2 + index].split(","), fields.map(key => {
        if ((key === "reaction_x" || key === "reaction_y") && !Object.hasOwn(row, key)) return "";
        return String(row[key]);
      }),
        kind + " " + section + " row " + index);
    }
    assert.ok(!lines[start + 2 + rows.length]);
  }
}

async function verifyExport(page, api, runs) {
  page.once("dialog", dialog => dialog.accept());
  const [download, receipt] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }), invoke(page, "project/exportZip"),
  ]);
  assert.equal(receipt.partial, false);
  const file = path.join(folder, "history.kyuubiki");
  await download.saveAs(file);

  // Discard the in-memory project. Read the actual downloaded file through the
  // read-only browser, not the project import or historical job replay paths.
  await page.reload({ waitUntil: "networkidle", timeout: 30000 });
  await page.locator('[aria-label="workbench-rail:library"]').click();
  await page.locator('[data-workbench-library-tab="projects"]').click();
  await page.locator('[data-workbench-library-project-page="exchange"]').click();
  await page.locator('[data-workbench-library-project-action="inspect-results"]').setInputFiles(file);
  const panel = page.locator('[data-workbench-archive="open"]');
  await panel.waitFor();
  const picker = panel.locator('[data-workbench-archive="job"]');
  assert.equal(await picker.locator("option").count(), runs.length);
  for (const run of runs) {
    await picker.selectOption({ value: run.jobId });
    const details = panel.locator("details");
    assert.equal(await details.count(), 2, run.studyKind);
    const blocks = [];
    for (const detail of await details.all()) {
      if (await detail.getAttribute("open") === null) await detail.locator("summary").click();
      blocks.push(JSON.parse(await detail.locator("pre").innerText()));
    }
    const [job, result] = blocks;
    assert.deepEqual([job.job_id, job.model_version_id, job.project_id], [run.jobId, run.versionId, run.projectId]);
    const stored = await readStored(api, "jobs/" + run.jobId, true);
    assert.deepEqual(result, stored.result, run.studyKind);
  }
  return runs.length;
}

const browser = await launchStudyBrowser();
try {
  await withStudyServices(async ({ api, frontend }) => {
    const page = await browser.newPage({ viewport: { width: 1320, height: 920 }, serviceWorkers: "block" });
    page.setDefaultTimeout(7000);
    const errors = [], runs = [];
    let submissions = 0;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== frontend && url.origin !== api) {
        errors.push("Unexpected external request");
        return route.abort();
      }
      if (request.method() === "POST" && url.pathname.endsWith("/jobs")) submissions++;
      return route.continue();
    });
    await page.goto(frontend + "/?newProject=blank&desktopLanguage=en", { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForFunction(() => window.__kyuubikiGui?.state().projectCatalogLoaded);
    const { projectId } = await invoke(page, "project/create", { name: "History smoke" });
    assert.ok(projectId);
    await page.waitForFunction(id => window.__kyuubikiGui.state().selectedProjectId === id, projectId);
    for (const kind of kinds) {
      const run = await runStudy(page, api, projectId, kind);
      assert.equal(submissions, runs.length + 1, kind + ": opening history must not resubmit");
      assert.deepEqual(errors, []);
      runs.push(run);
      if (kind === "truss_3d") await page.screenshot({ path: path.join(folder, kind + ".png") });
      console.log(kind, run.jobId, run.worker);
    }
    assert.equal(new Set(runs.map(r => r.jobId)).size, kinds.length);
    const archived = await verifyExport(page, api, runs);
    assert.equal(submissions, runs.length, "opening the saved file must not submit work");
    assert.deepEqual(errors, []);
    await writeFile(path.join(folder, "verified.json"), JSON.stringify({ submissions, archived, runs }, null, 2));
    console.log(runs.length + "/" + kinds.length, "saved, solved, reopened and verified in export; no repeat submissions");
  });
} finally {
  await browser.close();
}
