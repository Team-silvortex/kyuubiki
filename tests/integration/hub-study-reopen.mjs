// Open the HTML produced by Hub's native writer from a synthetic test run.
// No external resources, user profile, renderer scripts or API access.
import assert from "node:assert/strict";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { analytical } from "./workbench-beam-authoring-check.shared.mjs";
import { verifyBeamStudy } from "./hub-study-oracle.shared.mjs";
import { checkGuidedRecord } from "./hub-guided-check.shared.mjs";

const [run, mode] = process.argv.slice(2);
const rejected = mode === "--rejected";
const trial = rejected ? undefined : mode;
const editor = trial !== undefined;
assert.equal(process.argv.length, editor || rejected ? 4 : 3);
if (editor) assert.match(trial, /^(fixture|model-[235]N)$/);
assert.match(run, editor ? /^guided-beam-[A-Za-z0-9]{6}$/ : /^hub-beam-live-[A-Za-z0-9]{6}$/);
const root = await realpath(path.join(ROOT, "outputs"));
const session = path.join(root, run);
const dir = path.join(session, trial ?? "");
assert.equal(await realpath(dir), dir);
async function file(name, folder = dir) {
  const p = path.join(folder, name);
  const info = await lstat(p);
  assert.ok(info.isFile() && info.size > 0 && info.size < 12 * 1024 * 1024);
  return p;
}
const html = await file(editor ? "beam-editor.html" : "beam-mission.html");
const json = await readFile(await file("report.json"), "utf8");
assert.equal(await readFile(await file(editor ? "beam-editor.json" : "beam-mission.json"), "utf8"), json);
const record = JSON.parse(json);
assert.equal(record.format, editor ? "kyuubiki.beam-editor/v1" : "kyuubiki.beam-mission/v1");
assert.equal(record.progress.phase, rejected ? "failed" : "done");
const { savedJob, readout, progress, winners, batches, versions } = record;
const crossCheck = !editor
  ? verifyBeamStudy(record, JSON.parse(await readFile(await file("checks.json"), "utf8"))) : undefined;
if (editor) {
  const receipts = await file(trial + "-verified.json", session);
  checkGuidedRecord(record, JSON.parse(await readFile(receipts, "utf8")));
  const force = trial === "fixture" ? -3 : -Number(trial[6]);
  assert.deepEqual(record.input, { spanMm: 200, widthMm: 12, modulusGPa: 69, clamp: "left", forceN: force });
  assert.equal(record.modelCalls.length, 1);
  assert.equal(progress.jobs, 2);
  assert.equal(versions.length, 2);
  assert.equal(versions[0].modelId, versions[1].modelId);
  assert.notEqual(versions[0].versionId, versions[1].versionId);
  assert.notEqual(versions[0].jobId, versions[1].jobId);
  for (const [i, version] of versions.entries()) {
    assert.equal(version.version, i + 1);
    assert.equal(record.jobGroup, version.projectId);
    const reference = analytical(version.depthMm, force);
    for (const field of ["tipMm", "peakStressMPa", "strainEnergyJ"]) {
      assert.ok(Math.abs(version[field] - reference[field]) < 1e-10);
    }
    assert.equal(reference.feasible, i === 1);
    if (i) assert.ok(!analytical(version.depthMm - 0.1, force).feasible);
    else assert.equal(version.depthMm, 4);
  }
} else if (rejected) {
  assert.equal(progress.reason, "proposal");
  assert.ok(record.modelFailure?.code);
  assert.deepEqual(winners, []);
  assert.equal(savedJob, undefined);
  assert.equal(batches.length, record.modelCalls.length - 1);
  assert.equal(progress.jobs, batches.reduce((n, b) => n + b.report.completed, 0));
  assert.deepEqual(readout.facts.map(([, v]) => v), [String(progress.jobs)]);
  assert.equal(readout.notes.length, batches.length + 2);
  assert.ok(batches.every(b => b.report.status === "completed"));
} else {
  assert.ok(winners[0]?.passed && savedJob?.jobId);
  assert.equal(progress.jobs, batches.reduce((n, b) => n + b.report.completed, 0));
}

const url = pathToFileURL(html).href;
const browser = await launchStudyBrowser();
try {
  // Playwright WebKit's offline switch also blocks file: before interception.
  // Allow exactly the local main document; no external resources or scripts.
  const webkit = browser.browserType().name() === "webkit";
  const context = await browser.newContext({ offline: !webkit, javaScriptEnabled: false, serviceWorkers: "block" });
  const attempted = [];
  await context.route("**/*", route => {
    const req = route.request();
    if (req.url() === url && req.isNavigationRequest() && req.method() === "GET") return route.continue();
    attempted.push(req.resourceType());
    return route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  page.on("request", r => { if (r.url() !== url) attempted.push(r.url()); });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto(url);
    assert.equal(await page.locator("script,iframe,img,link").count(), 0);
    assert.equal(await page.locator("h1").textContent(), readout.title);
    assert.equal(await page.locator("footer code").textContent(), record.jobGroup);
    const facts = await page.locator("dd").allTextContents();
    assert.deepEqual(facts, readout.facts.map(([, value]) => value));
    if (editor) {
      assert.ok((await page.locator("footer").textContent()).includes(record.input.forceN + " N"));
      assert.equal(await page.locator("aside").textContent(), readout.caution);
      for (const v of versions) {
        assert.ok(facts.includes(v.jobId));
        assert.ok(facts.includes("12 × " + v.depthMm + " mm"));
        assert.ok(facts.includes("Uy = " + v.tipMm.toFixed(6) + " mm · σ = " +
          v.peakStressMPa.toFixed(6) + " MPa · U = " + (1000 * v.strainEnergyJ).toFixed(6) + " mJ"));
      }
    } else if (rejected) {
      assert.deepEqual(facts, [String(progress.jobs)]);
      assert.equal(await page.locator("aside").count(), 0);
    } else {
      assert.ok(facts.includes(savedJob.jobId));
      assert.ok(facts.includes("≤ " + winners[0].massG.toFixed(6) + " g"));
      assert.ok(facts.includes(savedJob.stressMPa.toFixed(3) + " MPa"));
      assert.ok(facts.some(value => value.includes("Uy = " + savedJob.tipMm.toFixed(6) + " mm")));
      assert.ok(facts.some(value => value.includes("-3.3 N")));
    }
    assert.deepEqual(await page.locator("main p").allTextContents(), readout.notes);
    assert.ok(await page.locator("details pre").isHidden());
    await page.locator("summary").click();
    assert.ok(await page.locator("details pre").isVisible());
    assert.equal(await page.locator("details pre").textContent(), json);
    await page.locator("summary").click();
    const overflow = await page.evaluate(() => document.body.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, "report clips at " + width + " px by " + overflow + " px");
  }
  assert.deepEqual(attempted, []);
  console.log({ run, offline: true, phase: progress.phase, browser: browser.browserType().name(), jobs: progress.jobs,
    batches: batches?.length, calls: record.modelCalls.length, checkedWidths: [1280, 390],
    ...(editor ? { trial, versions: versions.length } : { crossCheck, savedJob }) });
} finally { await browser.close(); }
