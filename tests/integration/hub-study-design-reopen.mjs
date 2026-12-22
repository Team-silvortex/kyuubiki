// Opt-in acceptance for the nominal JSON emitted by the native Hub writer.
// Use only a synthetic hub-beam-live-* run. No provider or user library.
import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { verifyBeamStudy } from "./hub-study-oracle.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

const [sample] = process.argv.slice(2);
assert.equal(process.argv.length, 3);
assert.match(sample, /^hub-beam-live-[A-Za-z0-9]{6}$/);
const leseRoot = process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(leseRoot, "Set KYUUBIKI_LESELANG_ROOT to the pinned distribution.");
const dir = path.join(ROOT, "outputs", sample);
assert.equal(await realpath(dir), dir);
async function file(name) {
  const p = path.join(dir, name);
  const meta = await lstat(p);
  assert.ok(meta.isFile() && meta.size > 0 && meta.size < 12 * 1024 * 1024);
  return readFile(p);
}
const record = JSON.parse(await file("report.json"));
const checks = JSON.parse(await file("checks.json"));
const verified = verifyBeamStudy(record, checks);
assert.ok(verified?.passing > 0);
const winner = record.winners[0];
const batch = record.batches[winner.round - 1].report;
const design = batch.designs.find(d => d.id === winner.id);
const nominal = design.results.filter(r => r.scenario === "nominal");
assert.equal(nominal.length, 3);
const buffer = await file("beam-design.json");
assert.deepEqual(buffer, await file("design.json"));
const saved = JSON.parse(buffer);
assert.equal(saved.kind, "beam_1d");
assert.equal(saved.youngs_modulus_gpa, design.material.modulusGPa);
assert.deepEqual(saved.load_cases.entries, batch.loadCases);
assert.equal(saved.name, ["Beam", winner.round, winner.id, winner.material].join("-"));
const out = await mkdtemp(path.join(ROOT, "outputs", "beam-roundtrip-"));
console.log(path.relative(ROOT, out));

async function observe(page, runId, name) {
  const grant = { action: "observe", runId, name };
  const controls = await page.evaluateHandle(g => window.__kyuubikiLoadCaseLeseControls(g), grant);
  const read = await runPanelLese(page, leseRoot, "observe-load-cases.lese", null, undefined, controls)
    .finally(() => controls.dispose());
  assert.equal(read.clicks, 0);
  const state = JSON.parse(read.value);
  assert.equal(state.runId, runId);
  assert.equal(state.status, "completed");
  assert.equal(state.completed, 3);
  assert.equal(state.active, 0);
  return state.row;
}

async function verify(page, api, submitted, runId) {
  const read = await page.evaluate(id => window.__kyuubikiGui.invoke("state/loadCaseReport", { runId: id }), runId);
  assert.equal(read.ok, true);
  const { report } = read;
  assert.equal(report.runId, runId);
  assert.equal(report.cases.length, 3);
  assert.equal(report.stressMeasure, "max_bending_stress");
  assert.deepEqual(report.units, { maxDisplacement: "m", maxStress: "Pa" });
  const seen = new Set(), rows = [];
  for (const [i, row] of report.cases.entries()) {
    const target = nominal[i];
    const prior = checks.find(c => c.jobId === target.jobId);
    const forceN = target.tipForceN;
    assert.equal(row.name, target.name);
    assert.equal(forceN, -(i + 1));
    assert.equal(row.status, "completed");
    assert.match(row.jobId, /^[a-zA-Z0-9_-]+$/);
    assert.ok(!seen.has(row.jobId) && !checks.some(v => v.jobId === row.jobId));
    seen.add(row.jobId);
    const reading = await observe(page, runId, row.name);
    assert.equal(reading.name, row.name);
    assert.equal(reading.jobId, row.jobId);
    assert.equal(reading.workerId, row.workerId);
    assert.equal(reading.displacement, row.maxDisplacement);
    assert.equal(reading.stress, row.maxStress);
    const res = await page.request.get(api + "/api/v1/jobs/" + row.jobId, { maxRedirects: 0 });
    assert.equal(res.status(), 200);
    const { job, result } = await res.json();
    assert.equal(job.status, "completed");
    assert.equal(job.job_id, row.jobId);
    assert.equal(job.worker_id, row.workerId);
    // Dispatch may interleave. Match by physical case and re-read the actual solver input.
    assert.deepEqual(submitted.filter(w => w.nodes[2].load_y === forceN), [prior.input]);
    assert.deepEqual(result.input, prior.input);
    assert.equal(row.maxDisplacement, target.maxDisplacement);
    assert.equal(row.maxStress, target.maxStress);
    assert.equal(result.nodes[2].uy, prior.tipM);
    assert.equal(result.total_strain_energy, prior.energyJ);
    assert.equal(result.max_stress, target.maxStress);
    rows.push({ caseName: row.name, jobId: row.jobId, sourceJobId: target.jobId, worker: row.workerId,
      forceN, tipMm: prior.tipM * 1000, stressMPa: row.maxStress / 1e6, energyJ: prior.energyJ, lese: reading });
  }
  return rows;
}

async function verifyViews(page, field, snapshot, rows, runId) {
  const mode = name => page.locator('[data-case-mode="' + name + '"]');
  const [low, , high] = rows;
  await field("view").selectOption(high.caseName);
  await mode("deformation").click();
  const bar = field("viewport");
  assert.equal(await bar.getAttribute("data-case-job"), high.jobId);
  assert.equal(await bar.getAttribute("data-case-field"), "deformation");
  assert.equal(await bar.getAttribute("data-case-layout"), "single");
  assert.ok(Number(await field("scale").getAttribute("data-case-scale")) > 0);
  await snapshot("nominal");

  await field("view").selectOption(low.caseName);
  await mode("stress").click();
  await field("difference").click();
  await field("peer").selectOption(high.caseName);
  const du = Math.abs(high.tipMm - low.tipMm) / 1000;
  const ds = (high.stressMPa - low.stressMPa) * 1e6;
  async function check(a, b, sign) {
    const state = await page.evaluate(() => window.__kyuubikiGui.invoke("state/listLoadCases", {}));
    assert.equal(state.ok, true);
    assert.equal(state.progress.runId, runId);
    const { preview } = state.progress;
    const { delta } = preview.comparison;
    assert.equal(preview.jobId, a.jobId);
    assert.equal(preview.comparison.jobId, b.jobId);
    assert.equal(await field("view").inputValue(), a.caseName);
    assert.equal(await field("peer").inputValue(), b.caseName);
    assert.equal(await bar.getAttribute("data-case-layout"), "difference");
    assert.equal(await bar.getAttribute("data-case-job"), a.jobId);
    assert.equal(await field("hotspot").getAttribute("data-case-hotspot"), "span-0");
    assert.equal(delta.member, "span-0");
    assert.equal(delta.node, "tip");
    assert.ok(Math.abs(delta.stress - sign * ds) < 1e-6);
    assert.ok(Math.abs(delta.displacement - du) < 1e-14);
    return delta;
  }
  const forward = await check(low, high, 1);
  await snapshot("comparison");
  await field("swap").click();
  const reverse = await check(high, low, -1);
  await mode("deformation").click();
  assert.equal(await field("hotspot").getAttribute("data-case-hotspot"), "tip");
  await field("exit").click();
  await mode("deformation").waitFor({ state: "detached" });

  const pending = page.waitForEvent("download");
  await field("report").click();
  const artifact = await pending;
  const report = JSON.parse(await readFile(await artifact.path(), "utf8"));
  const fresh = await page.evaluate(id => window.__kyuubikiGui.invoke("state/loadCaseReport", { runId: id }), runId);
  assert.equal(fresh.ok, true);
  assert.deepEqual(report, fresh.report);
  assert.deepEqual(report.cases.map(item => item.jobId), rows.map(r => r.jobId));
  await artifact.saveAs(path.join(out, "load-cases.json"));
  return { a: low.caseName, b: high.caseName, units: { stress: "Pa", displacement: "m" }, forward, reverse };
}

await withStudyServices(async ({ api, frontend }) => {
  const browser = await launchStudyBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1460, height: 940 }, serviceWorkers: "block" });
    const page = await context.newPage();
    const snapshot = name => page.screenshot({ path: path.join(out, name + ".png") });
    const field = name => page.locator("[data-case-" + name + "]");
    page.setDefaultTimeout(18000);
    const errors = [], writes = [];
    let permit = false;
    page.on("pageerror", e => errors.push(e.name));
    await page.route("**/*", route => {
      const q = route.request(), url = new URL(q.url());
      if (url.origin !== frontend) return route.abort();
      if (["GET", "HEAD"].includes(q.method())) return route.continue();
      if (q.method() === "POST" && url.pathname === "/api/v1/security-events") return route.continue();
      if (!permit || q.method() !== "POST" || url.pathname !== "/api/v1/fem/beam-1d/jobs" || writes.length >= 3) {
        errors.push("unexpected write");
        return route.abort();
      }
      writes.push(q.postDataJSON());
      return route.continue();
    });
    await page.goto(frontend + "/?newProject=manual&desktopLanguage=en", { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForFunction(() => window.__kyuubikiGui?.state().projectCatalogLoaded);
    await page.locator('[aria-label="workbench-rail:library"]').click();
    await page.locator('[data-workbench-library-tab="samples"]').click();
    const panel = page.locator('[data-workbench-library="panel"]');
    await panel.locator('[data-workbench-library-sample-page="import"]').click();
    const upload = panel.locator('.import-box input[type="file"]');
    const alert = panel.locator('[data-model-import-error]');
    const opened = () => page.evaluate(() => window.__kyuubikiGui.state().loadedModelName);
    const before = await opened();
    const wrong = { name: "beam-design.json", mimeType: "application/json", buffer: await file("beam-mission.json") };
    // The user can rename either JSON. The payload, not the filename, should guide recovery.
    await upload.setInputFiles(wrong);
    await alert.waitFor({ timeout: 4000 });
    assert.match(await alert.innerText(), /report.*Hub.*Export nominal model/i);
    assert.equal(await opened(), before);
    assert.equal(await upload.inputValue(), "");
    assert.equal(writes.length, 0);
    const clipped = await alert.evaluate(el => el.scrollWidth > el.clientWidth + 1);
    assert.equal(clipped, false);
    await snapshot("report-not-model");
    await upload.setInputFiles({
      name: "beam-design.json", mimeType: "application/json", buffer,
    });
    await page.waitForFunction(name => window.__kyuubikiGui.state().loadedModelName === name, saved.name);
    if (!await page.locator('[data-workbench-sidebar-section="model"]').isVisible()) {
      await page.locator('[aria-label="workbench-rail:model"]').click();
    }
    await page.locator('.panel-tab[data-workbench-model-tab="tree"]').click();
    if (await field("toggle").getAttribute("aria-expanded") !== "true") await field("toggle").click();
    await field("list").waitFor();
    assert.equal(await alert.count(), 0);
    await field("parallel").selectOption("2");
    await snapshot("import");
    assert.deepEqual(errors, []);
    assert.equal(writes.length, 0);
    permit = true;
    await field("run").click();
    await page.waitForFunction(() => {
      const state = window.__kyuubikiGui.state().loadCaseBatch;
      return state?.runId && !["running", "stopping"].includes(state.status);
    }, undefined, { timeout: 45000 });
    permit = false;
    const batch = await page.evaluate(() => window.__kyuubikiGui.state().loadCaseBatch);
    assert.equal(writes.length, 3);
    assert.equal(batch.status, "completed");
    assert.equal(batch.maxParallel, 2);
    await snapshot("solved");
    const rows = await verify(page, api, writes, batch.runId);
    const comparison = await verifyViews(page, field, snapshot, rows, batch.runId);
    // A second kind of JSON is now in Downloads. Choosing it must not replace the completed study.
    await page.locator('[aria-label="workbench-rail:library"]').click();
    await page.locator('[data-workbench-library-tab="samples"]').click();
    await panel.locator('[data-workbench-library-sample-page="import"]').click();
    await upload.setInputFiles(path.join(out, "load-cases.json"));
    await alert.waitFor();
    assert.match(await alert.innerText(), /report.*model JSON/i);
    assert.doesNotMatch(await alert.innerText(), /Hub/);
    assert.equal(await opened(), saved.name);
    const intact = await page.evaluate(id => window.__kyuubikiGui.invoke("state/loadCaseReport", { runId: id }), batch.runId);
    assert.equal(intact.ok, true);
    assert.deepEqual(intact.report, JSON.parse(await readFile(path.join(out, "load-cases.json"), "utf8")));
    assert.deepEqual(errors, []);
    assert.equal(writes.length, 3);
    const result = { sample, browser: browser.browserType().name(), model: saved.name, nominal: rows,
      comparison, submissions: writes.length, adverse: record.savedJob };
    await writeFile(path.join(out, "verified.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log(result.browser, rows.map(({ forceN, tipMm, stressMPa }) => [forceN, tipMm, stressMPa]));
  } finally { await browser.close(); }
});
