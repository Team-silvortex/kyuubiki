// Local acceptance: npm run build in apps/frontend, build release CLI + runtime,
// compile the Web test environment, then node tests/integration/hub-research-live.mjs.
// Synthetic Tauri status and native Save picker; real Hub, editor, proxy, Orchestra, Agents. Decisions
// are fixtures unless --live-model or --replay <output-directory-name> is explicit.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { verifyReceipts } from "./workbench-beam-design-live.shared.mjs";
import { initial, launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { routeLeselangBridge, runShellLese } from "./leselang-browser-bridge.shared.mjs";
import { readStudyCandidate, verifyStudyCandidate } from "./hub-leselang-authoring.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { sampleProvider } from "./hub-research-provider.shared.mjs";

const planner = process.env.KYUUBIKI_STUDY_TEST_PLANNER;
const candidateFile = process.env.KYUUBIKI_LESELANG_STUDY_SOURCE;
const testRecovery = process.env.KYUUBIKI_STUDY_TEST_RECOVERY === "1";
if (candidateFile !== undefined) assert.ok(planner, "Candidate Lese source requires a single-round fixture planner");
if (planner !== undefined) {
  assert.ok(["chat", "responses", "ollama"].includes(planner) && !testRecovery &&
    process.argv.length === 2 && process.env.KYUUBIKI_LESELANG_ROOT,
  "The one-call test requires Lese and one fixture protocol. It cannot run with a provider or replay.");
}
const candidate = candidateFile === undefined ? undefined : await readStudyCandidate(candidateFile);
const output = path.join(ROOT, "outputs");
await mkdir(output, { recursive: true });
const out = await mkdtemp(path.join(output, "hub-beam-live-"));
console.log("Local evidence:", path.relative(ROOT, out));
const log = [];
const at = performance.now();
const mark = (event, data = {}) => log.push({ event, ms: Math.round(performance.now() - at), ...data });
const provider = sampleProvider(out, mark);
if (testRecovery) assert.ok(!provider && process.env.KYUUBIKI_LESELANG_ROOT,
  "Recovery requires the pinned Lese worker and fixture provider, never a paid request or replay.");
async function save(name, obj) {
  await writeFile(path.join(out, name + ".json"), JSON.stringify(obj, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}
async function attachObserver(page) {
  const root = process.env.KYUUBIKI_LESELANG_ROOT;
  if (!root) { mark("lese-skipped"); return; }
  const { revision } = await describeLeselang(root);
  const dist = path.resolve(root, "packages/javascript/dist");
  const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
  const program = candidate ?? await readFile(path.join(ROOT, "apps/hub-gui/examples/leselang/observe-study.lese"), "utf8");
  const open = candidate ?? await readFile(path.join(ROOT, "apps/hub-gui/examples/leselang/open-study.lese"), "utf8");
  const endpoint = { window: "hub", epoch: randomUUID() };
  const bridge = await routeLeselangBridge(page, page.url(), dist);
  const carrier = createNodeAgentTransport({ executable: leseWorker(root), catalog: raw => raw });
  mark("lese", { revision, candidateSha256: candidate && createHash("sha256").update(candidate).digest("hex") });
  return {
    async open() {
      const modelProfile = { protocol: planner ?? "responses", model: "design-model",
        baseUrl: planner === "ollama" ? "https://model.example" : "https://model.example/v1" };
      const { report, trace } = await runShellLese({ page, carrier, endpoint, sdk: bridge.sdk, program: open,
        profile: "study", modelProfile });
      if (candidate) {
        const state = verifyStudyCandidate({ report, trace }, 1);
        assert.deepEqual(state, { visible: true, phase: "connection", jobs: 0, round: 0, feasible: null });
      } else assert.equal(report.result.value, true);
      assert.deepEqual(trace.filter(row => row.op === "gui.click").map(row => row.target), ["open_study"]);
      mark("lese-open");
    },
    async expect(phase, failure) {
      const { report, trace } = await runShellLese({ page, carrier, endpoint, sdk: bridge.sdk, program, profile: "study-read" });
      assert.ok(!trace.some(t => t.op === "gui.click"));
      const snapshot = candidate ? verifyStudyCandidate({ report, trace }, 0) : JSON.parse(report.result.value);
      if (phase === "failed") {
        assert.deepEqual(snapshot, { visible: true, jobs: 0, round: 1, phase, feasible: null, failure });
      } else assert.deepEqual(Object.keys(snapshot).sort(), ["feasible", "jobs", "phase", "round", "visible"]);
      assert.equal(snapshot.phase, phase);
      assert.ok(snapshot.visible);
      if (phase === "review") assert.equal(snapshot.jobs, 0);
      if (phase === "solving") assert.ok(snapshot.jobs > 0 && snapshot.jobs <= 192);
      if (phase === "done" && !provider) assert.deepEqual(snapshot,
        { phase, visible: true, round: planner ? 1 : 3, jobs: planner ? 192 : 240, feasible: true });
      mark("lese-read", snapshot);
      return snapshot;
    },
    async close() {
      await carrier.close(endpoint);
      await bridge.close();
    },
  };
}
async function experiment({ frontend, api }) {
  const browser = await launchStudyBrowser();
  mark("browser", { engine: browser.browserType().name(), version: browser.version() });
  const language = process.env.KYUUBIKI_STUDY_LANGUAGE ?? "zh";
  assert.ok(["zh", "en", "ja", "es"].includes(language));
  let denyOnce = testRecovery;
  const run = await missionBrowser(browser, { frontend, language, width: 1440, height: 900, provider,
    advise: async (n, input, body) => {
      if (planner) {
        assert.equal(n, 1);
        assert.equal(input.maxRounds, 1);
        assert.equal(body.model, "design-model");
        assert.deepEqual(input.verified, []);
        if (planner === "chat") assert.equal(body.response_format.type, "json_object");
        if (planner === "responses") assert.equal(body.text.format.type, "json_object");
        if (planner === "ollama") assert.equal(body.format, "json");
        mark("one-call-fixture", { protocol: planner });
        return initial;
      }
      if (denyOnce) {
        denyOnce = false;
        assert.equal(n, 1);
        assert.ok(body.input);
        return { status: 403, requestId: "req_0123456789abcdef0123456789abcdef" };
      }
      assert.ok(body.messages);
      if (testRecovery && body.model === "fixture-model-missing") {
        assert.equal(n, 1);
        return { status: 404, json: { error: { code: "model_not_found", message: "private-test-response" } } };
      }
      mark("model-fixture", { n, batches: input.verified.length });
      if (n === 1) return initial;
      assert.equal(input.verified[0].length, 32);
      const [material, width, height, mass] = input.verified[0].filter(row => row[4] <= 1 && row[5] <= 15)
        .sort((a, b) => a[3] - b[3])[0];
      assert.deepEqual([material, width, height], [0, 12839, 5000]);
      assert.ok(Math.abs(mass - 34.906464) < 1e-8);
      if (n === 3) return { finish: true };
      return {
        a: { width_um: width - 1, thickness_um: height },
        b: { width_um: width + 1, thickness_um: height },
        inside: { width_um: width + 1, thickness_um: height - 25 },
        control: { width_um: width - 1, thickness_um: height - 25 },
      };
    } });
  const { page, frame, errors, submissions, requests } = run;
  const capture = name => page.screenshot({ path: path.join(out, name + ".png"), timeout: 5000 });
  const summary = () => page.locator("#mission-status").innerText({ timeout: 1000 }).catch(() => "missing");
  async function saveDocument(name) {
    const count = await page.evaluate(() => window.__studySaves?.length ?? 0);
    await page.locator("#mission-" + name).click();
    await page.waitForFunction(n => window.__studySaves?.length === n + 1, count);
    const doc = await page.evaluate(() => window.__studySaves.at(-1));
    assert.equal(doc.kind, name);
    const data = doc.content;
    assert.doesNotMatch(data, /test-session-only|model\.example|Authorization/i);
    await writeFile(path.join(out, name + ".json"), data, { flag: "wx", mode: 0o600 });
    return JSON.parse(data);
  }
  let observer;
  try {
    page.on("console", msg => {
      if (msg.type() === "error") mark("console", { name: msg.text().slice(0, 140) });
    });
    if (testRecovery || planner) {
      await run.open(async () => {
        observer = await attachObserver(page);
        await observer.open();
      });
      // The host can prefill a profile but cannot supply the session key.
      await observer.expect("connection");
      assert.equal(await page.locator("#assistant-api-key").inputValue(), "");
      await page.locator("#assistant-api-key").fill("test-session-only");
      assert.equal(requests.length + submissions.length, 0);
    } else {
      await run.open();
      observer = await attachObserver(page);
    }
    if (testRecovery) {
      mark("approve-denied-fixture");
      await run.start();
      await page.locator("#mission-new").waitFor();
      await frame.locator('[data-mission-failure="http"]').waitFor();
      await observer.expect("failed", { code: "http", status: 403 });
      assert.match(await summary(), /HTTP 403.*Chat Completions/);
      await capture("denied");
      await page.locator("#mission-new").click();
      assert.equal(await page.evaluate(() => document.activeElement.id), "assistant-model-preset");
      assert.equal(requests.length, 1);
      assert.equal(submissions.length, 0);
      requests.length = 0;
      await run.configure("chat");
      await page.locator("#assistant-model-name").fill("fixture-model-missing");
      mark("approve-unavailable-fixture");
      await run.start();
      await page.locator("#mission-new").waitFor();
      await frame.locator('[data-mission-failure="http"]').filter({ hasText: "model_not_found" }).waitFor();
      await observer.expect("failed", { code: "http", status: 404, providerCode: "model_not_found" });
      assert.match(await summary(), /HTTP 404.*model_not_found/);
      assert.doesNotMatch(await summary(), /private-test-response/);
      assert.ok(await page.locator("#mission-request-id").isHidden());
      await capture("model-missing");
      await page.locator("#mission-new").click();
      assert.equal(await page.evaluate(() => document.activeElement.id), "assistant-model-name");
      assert.equal(requests.length, 1);
      assert.equal(submissions.length, 0);
      requests.length = 0;
    }
    await capture("setup");
    if (planner) {
      assert.equal(await page.locator("#assistant-model-preset").inputValue(), planner);
      await page.locator("#mission-settings").click();
      await page.locator("#mission-rounds").selectOption("1");
    } else await run.configure();
    await page.locator("#mission-provider").click();
    await observer?.expect("review");
    await capture("consent");
    assert.equal(requests.length + submissions.length, 0);
    mark("approve");
    await run.start();
    // Observe only; no actions between approval and terminal result.
    const timeout = provider ? 155_000 : 40_000;
    await Promise.race([frame.locator('[data-mission-phase="solving"]').waitFor({ timeout }),
      page.locator("#mission-new").waitFor({ timeout }).then(() => { throw Error("ended before solving"); })]);
    mark("solving");
    await frame.locator("[data-mission-jobs]").filter({ hasText: /^[1-9]/ }).waitFor();
    await frame.locator("[data-mission-trial]").filter({ hasText: /D\d+ · [AB] · [\d.]+ × [\d.]+ mm/ }).waitFor();
    await observer?.expect("solving");
    await capture("progress");
    await page.locator("#mission-new").waitFor({ timeout: provider ? 900_000 : 120_000 });
    mark("terminal", { requests: requests.length, submissions: submissions.length });
    const observed = await observer?.expect("done");
    await frame.locator('[data-mission-phase="done"]').waitFor();
    await capture("result");
    assert.equal(await page.locator("#mission-room").getAttribute("data-tone"), "done", await summary());
    assert.deepEqual(errors, []);
    if (planner) assert.equal(requests.length, 1);
    else assert.ok(requests.length >= 2 && requests.length <= 3);
    assert.ok(submissions.length > 0 && submissions.length <= 576);
    assert.equal(await frame.locator("[data-mission-jobs]").innerText(), String(submissions.length));
    assert.equal(await page.locator("#mission-format").inputValue(), "page");
    await page.locator("#mission-report").click();
    await page.waitForFunction(() => window.__studySaves?.length === 1);
    const printable = await page.evaluate(() => window.__studySaves.pop());
    assert.equal(printable.kind, "page");
    await page.locator("#mission-format").selectOption("report");
    const record = await saveDocument("report");
    assert.deepEqual(JSON.parse(printable.content), record);
    assert.equal(await frame.locator("h1").innerText(), record.readout.title);
    assert.ok(record.readout.spec.includes("15 MPa"));
    const model = await saveDocument("design");
    assert.equal(model.kind, "beam_1d");
    assert.equal(model.load_cases.entries.length, 3);
    const winner = record.winners[0];
    assert.ok(winner.passed);
    const design = record.batches[winner.round - 1].report.designs.find(d => d.id === winner.id);
    const worst = design.results.find(r => r.scenario === "adverse" && r.tipForceN === -3.3);
    const beforeRead = [requests.length, submissions.length], readCount = run.reads.length;
    await frame.locator("[data-mission-verify]").click();
    const readback = frame.locator('[data-mission-readback="verified"]');
    await readback.waitFor({ timeout: 15_000 });
    assert.equal(await readback.locator("code").innerText(), worst.jobId);
    const content = await readback.innerText();
    for (const value of ["-3.3 N", "GPa", "mm⁴", "-" + winner.displacementMm.toFixed(6) + " mm",
      winner.stressMPa.toFixed(3) + " MPa"]) assert.ok(content.includes(value), value);
    assert.deepEqual(run.reads.slice(readCount), ["/api/v1/jobs/" + worst.jobId]);
    assert.deepEqual([requests.length, submissions.length], beforeRead);
    await capture("readback");
    assert.ok(Math.abs(model.elements[0].moment_of_inertia - winner.widthMm * winner.thicknessMm ** 3 / 12e12) < 1e-22);
    assert.deepEqual(record.modelCalls.map(c => c.round), requests.map(r => r.round));
    assert.ok(record.modelCalls.every(c => c.ms >= 0 && !!c.tokens === !!provider));
    if (observed) assert.deepEqual([observed.round, observed.jobs, observed.feasible],
      [requests.length, submissions.length, true]);
    if (!provider) {
      assert.equal(requests.length, planner ? 1 : 3);
      assert.equal(submissions.length, planner ? 192 : 240);
      assert.match(await frame.locator("[data-mission-winner]").innerText(), /34\.906464/);
      assert.equal(record.progress.reason, planner ? "budget" : "finish");
      assert.equal(record.batches.length, planner ? 1 : 2);
      assert.equal(winner.round, 1);
    }
    const validMasses = record.batches.flatMap(({ report }) => report.designs)
      .filter(d => d.results.every(row => row.passed))
      .map(d => 0.0002 * (d.material.name === "A" ? 2700 : 7800) * (d.widthMm + 0.025) * (d.thicknessMm + 0.025));
    assert.ok(Math.abs(winner.massG - Math.min(...validMasses)) < 1e-10);
    const ids = new Set(), checks = [];
    assert.ok(submissions.every(input => input.project_id === record.jobGroup));
    for (const { report } of record.batches) await verifyReceipts(page, api, record.jobGroup, report, ids, true, row => checks.push(row));
    assert.equal(ids.size, submissions.length);
    await save("checks", checks);
    await save("observations", requests);
    mark("verified", { jobs: ids.size, workers: record.progress.workers, winner: record.winners[0],
      maxDisplacementErrorMm: Math.max(...checks.map(row => row.displacementErrorMm)),
      maxStressErrorMPa: Math.max(...checks.map(row => row.stressErrorMPa)),
      maxEnergyErrorJ: Math.max(...checks.map(row => row.energyErrorJ)) });
    console.log(log.at(-1));
  } catch (error) {
    console.error("Study state:", await summary(), requests.length, submissions.length, errors.slice(0, 3));
    await capture("failure").catch(() => {});
    throw error;
  } finally {
    try { await observer?.close(); } finally { await browser.close(); }
  }
}
try {
  await withStudyServices(experiment);
  mark("closed");
} finally {
  await save("timeline", log);
}
