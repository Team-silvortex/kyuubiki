// macOS only. Same build prerequisites as hub-research-live.mjs; no account,
// developer runtime or browser profile. The two isolated Agents do real work.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { initial, studyShellMock } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { localStudyArgs, reviewsEnabled } from "./hub-research-loopback.shared.mjs";
import { verifyReceipts } from "./workbench-beam-design-live.shared.mjs";
import { checkGuidedDocuments, readGuidedVersions } from "./hub-guided-check.shared.mjs";

assert.equal(process.platform, "darwin");
// --local-editor <model> <isolated-loopback-port> <-2|-3|-5> --show-editor:
// an opt-in, nonactivating visible test panel, one local request and two versions.
const probe = process.argv[2] === "--probe-occluded";
const viewOnly = process.argv[2] === "--probe-visible";
const editorMode = probe || process.argv[2] === "--local-editor";
const local = viewOnly ? { viewOnly } : probe ? { probe, editor: true, forceN: -3, model: "no-request" } :
  localStudyArgs(editorMode ? ["--local-model", ...process.argv.slice(3, 5)] : process.argv.slice(2));
if (probe || viewOnly) assert.equal(process.argv.length, 3);
else if (editorMode) {
  assert.equal(process.argv.length, 7);
  assert.equal(process.argv[6], "--show-editor");
  assert.ok(["-2", "-3", "-5"].includes(process.argv[5]));
  Object.assign(local, { editor: true, forceN: Number(process.argv[5]), goal: "editor" });
} else if (local) assert.ok((local.rounds === 1 && local.goal === "bands") || reviewsEnabled(local.goal),
  "Mac check: one stratified request, or two to three calls with compact review");
else assert.equal(process.argv.length, 2);
const read = file => readFile(file, "utf8");
const exec = promisify(execFile);
const ui = path.join(ROOT, "apps/hub-gui/ui");
const fixture = path.join(ROOT, "tests/integration/fixtures/macos-hub-study");
const temp = await mkdtemp(path.join(os.tmpdir(), "kyuubiki-wk-study-"));
const host = path.join(temp, "study-host");
const put = (file, text) => writeFile(path.join(temp, file), text, { flag: "wx" });
const origin = "tauri://localhost";

// Chromium's route adapter preserves :3000 as the document origin. WKWebView
// uses a real random port. Rebind only the editor's exact self-origin literal
// in a private asset copy; leave its parent, URL and capability checks intact.
async function bindEditorOrigin(assets, frontend) {
  const url = new URL(frontend);
  assert.equal(frontend, "http://127.0.0.1:" + url.port);
  assert.ok(+url.port > 1024 && ![3000, 4000, 5001, 5002].includes(+url.port));
  const root = path.join(temp, "editor-copy");
  await cp(assets, root, { recursive: true, filter: async file => {
    return !(await lstat(file)).isSymbolicLink();
  } });
  const chunks = path.join(root, "_next/static/chunks");
  let rebound = 0;
  for (const rel of await readdir(chunks, { recursive: true })) {
    if (!rel.endsWith(".js")) continue;
    const file = path.join(chunks, rel);
    const content = await read(file);
    const next = content.replace(/"http:\/\/127\.0\.0\.1:3000"(?=!==[\w$]+\.location\.origin\|\|[^;]{1,155}"&desktopLanguage=")/g,
      () => { rebound++; return JSON.stringify(frontend); });
    if (next !== content) await writeFile(file, next);
  }
  assert.equal(rebound, 1, "Expected exactly one compiled beam editor origin check");
  return root;
}
async function checkEditor({ state, documents, history, meter, elapsedMs }, api, out, save) {
  const name = "model-" + -local.forceN + "N";
  const read = async url => {
    const res = await fetch(api + url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(5000) });
    assert.equal(res.status, 200);
    return res.json();
  };
  assert.equal(state.jobs, 2);
  assert.ok(history.some(s => s.hidden && s.jobs === 0));
  assert.ok(history.some(s => !s.hidden && s.phase === "done"));
  assert.ok(history.some(s => s.phase === "solving" && s.jobs === 0));
  assert.ok(history.some(s => s.phase === "solving" && s.jobs === 1));
  const { jobs } = await read("/api/v1/jobs");
  assert.equal(jobs.length, 2);
  const { versions } = JSON.parse(documents[0].content);
  assert.deepEqual(jobs.map(j => j.job_id).sort(), versions.map(v => v.jobId).sort());
  const paths = versions.map(v => "/api/v1/jobs/" + v.jobId);
  const rows = await readGuidedVersions(read, paths, local.forceN);
  const data = checkGuidedDocuments(documents, rows);
  const [call] = data.modelCalls;
  assert.equal(call.round, 1);
  assert.ok(call.ms > 0 && call.tokens.input > 0 && call.tokens.output > 0);
  assert.ok(meter.includes("↑ " + call.tokens.input + " ↓ " + call.tokens.output + " tokens"));
  await save(name + "-verified", rows);
  await mkdir(path.join(out, name), { mode: 0o700 });
  await save(name + "/report", documents[0].content);
  console.log({ elapsedMs, call, readings: rows.map(({ depth, force, tipMm, peakStressMPa, jobId }) =>
    ({ depth, force, tipMm, peakStressMPa, jobId })) });
}
async function checkLocal(receipt, api, frontend) {
  const { state, history, elapsedMs, meter, documents } = receipt;
  const root = path.join(ROOT, "outputs");
  await mkdir(root, { recursive: true });
  const out = await mkdtemp(path.join(root, local.editor ? "guided-beam-" : "hub-beam-live-"));
  const save = (name, data) => writeFile(path.join(out, name + ".json"),
    typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  console.log("Local evidence:", path.relative(ROOT, out));
  await save("timeline", { engine: "WKWebView", origin, model: local.model, budget: local.rounds,
    goal: local.goal, elapsedMs, meter, history, state, ready: receipt.receive.length,
    ...(local.editor && { forceN: local.forceN, isolatedEditorOrigin: true }) });
  const image = await readFile(path.join(temp, "result.png"));
  assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  await writeFile(path.join(out, "result.png"), image, { flag: "wx", mode: 0o600 });
  assert.ok(receipt.receive.length && receipt.receive.every(value => value === frontend));
  assert.deepEqual([state.phase, state.feasible], ["done", true], "No accepted design; consult the study timeline");
  assert.ok(state.visible && state.round >= 1 && state.round <= local.rounds);
  if (local.editor) return checkEditor(receipt, api, out, save);
  assert.ok(history.some(s => s.phase === "solving" && s.jobs > 0));
  assert.ok(documents.length === 2 && documents[0].kind === "page" && documents[1].kind === "design");
  for (const doc of documents) assert.doesNotMatch(doc.content, /Authorization|127\.0\.0\.1|test-session-only/);
  const [record, design] = documents.map(d => JSON.parse(d.content));
  assert.equal(record.stratified, true);
  assert.equal(record.progress.jobs, state.jobs);
  assert.equal(!!record.compactReview, reviewsEnabled(local.goal));
  assert.equal(record.modelCalls.length, state.round);
  let input = 0, output = 0;
  for (const [index, call] of record.modelCalls.entries()) {
    assert.equal(call.round, index + 1);
    assert.equal(call.status, 200);
    assert.ok(call.tokens.input > 0 && call.tokens.output > 0);
    input += call.tokens.input;
    output += call.tokens.output;
  }
  assert.ok(meter.includes("↑ " + input + " ↓ " + output + " tokens"));
  assert.ok(["finish", "budget"].includes(record.progress.reason));
  if (record.progress.reason === "budget") assert.equal(state.round, local.rounds);
  assert.equal(record.batches.length, state.round - Number(record.progress.reason === "finish"));
  assert.equal(design.kind, "beam_1d");
  assert.equal(design.load_cases.entries.length, 3);
  const winner = record.winners[0];
  assert.ok(winner.passed && record.savedJob?.jobId);
  const { report } = record.batches[winner.round - 1];
  assert.equal(record.savedJob.jobId, report.designs.find(d => d.id === winner.id)
    .results.find(r => r.scenario === "adverse" && r.tipForceN === -3.3).jobId);
  assert.ok(Math.abs(record.savedJob.tipMm + winner.displacementMm) < 1e-9);
  assert.ok(Math.abs(record.savedJob.stressMPa - winner.stressMPa) < 1e-8);
  const seen = new Set(), checks = [];
  const request = { get: async url => {
    assert.ok(url.startsWith(api + "/api/v1/jobs/"));
    const r = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(5000) });
    return { status: () => r.status, json: () => r.json() };
  } };
  const sections = new Set(), probes = new Set();
  for (const [index, batch] of record.batches.entries()) {
    assert.equal(batch.round, index + 1);
    if (index > 0) {
      assert.ok(["boundary", "reserve"].includes(batch.probe) && !probes.has(batch.probe));
      probes.add(batch.probe);
    }
    for (const d of batch.report.designs) {
      const key = [d.material.name, d.widthMm, d.thicknessMm].join("/");
      assert.ok(!sections.has(key), "A compact review must not repeat checked designs");
      sections.add(key);
    }
    await verifyReceipts({ request }, api, record.jobGroup, batch.report, seen, true, row => checks.push(row));
  }
  assert.equal(seen.size, state.jobs);
  assert.equal(checks.length, state.jobs);
  assert.equal(sections.size * 6, state.jobs);
  const masses = record.batches.flatMap(b => b.report.designs).filter(d => d.results.every(r => r.passed))
    .map(d => (d.material.name === "A" ? 2700 : 7800) * 0.0002 * (d.widthMm + 0.025) * (d.thicknessMm + 0.025));
  assert.ok(Math.abs(Math.min(...masses) - winner.massG) < 1e-10);
  await save("checks", checks);
  await save("report", documents[0].content);
  await save("design", documents[1].content);
  console.log({ state, elapsedMs, meter, winner, savedJob: record.savedJob, workers: record.progress.workers });
}
let turns = 0;
const attempts = [];
const requests = [];
const model = createServer(async (req, res) => {
  requests.push([req.method, req.headers.origin, req.url]);
  if (req.headers.origin !== origin || req.url !== "/v1/chat/completions" || req.headers.authorization ||
      !["POST", "OPTIONS"].includes(req.method)) return res.writeHead(403).end();
  const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST",
    "Access-Control-Allow-Headers": "content-type", "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return res.writeHead(204, headers).end();
  try {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      assert.ok(body.length <= 100_000);
    }
    const data = JSON.parse(body);
    attempts.push(data.model);
    if (data.model === "fixture-no-readable-response") {
      // Server received the POST, but a WebView cannot read this response.
      return res.writeHead(200, { "Content-Type": "application/json" }).end('{"private":true}');
    }
    if (data.model === "fixture-denied") {
      return res.writeHead(403, { ...headers, "Access-Control-Expose-Headers": "x-request-id",
        "x-request-id": "req_0123456789abcdef0123456789abcdef" }).end("private-test-response");
    }
    if (data.model === "fixture-model-missing" || data.model === "fixture-route-missing") {
      const code = data.model === "fixture-model-missing" ? "model_not_found" : "endpoint_not_found";
      return res.writeHead(404, headers).end(JSON.stringify({ error: { code, message: "private-test-response" } }));
    }
    if (data.model === "fixture-invalid-section") {
      const content = JSON.stringify({ ...initial, control: initial.a });
      return res.writeHead(200, headers).end(JSON.stringify({ choices: [{ message: { content } }] }));
    }
    assert.equal(data.model, "local-beam-fixture");
    assert.ok(++turns <= 2);
    const message = { role: "assistant", content: JSON.stringify(turns === 1 ? initial : { finish: true }) };
    res.writeHead(200, headers).end(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }));
  } catch { res.writeHead(400).end(); }
});

try {
  await exec("xcrun", ["swiftc", path.join(fixture, "host.swift"), "-o", host], { timeout: 120_000 });
  let localModel;
  if (!local || probe) {
    model.listen(0, "127.0.0.1");
    await once(model, "listening");
    const port = model.address().port;
    assert.ok(port > 1024 && ![3000, 4000, 5001, 5002].includes(port));
    localModel = "http://127.0.0.1:" + port;
    if (probe) local.origin = localModel;
  }
  await withStudyServices(async ({ frontend, api }) => {
    const standard = "http://127.0.0.1:3000";
    const config = JSON.parse(await read(path.join(ui, "../src-tauri/tauri.conf.json")));
    assert.equal(config.app.windows.find(w => w.label === "main").backgroundThrottling, "throttle");
    assert.ok(config.app.security.csp.includes("frame-src " + standard + "/research/beam"));
    const csp = config.app.security.csp.replace(standard, frontend).replace("frame-ancestors 'none'; ", "");
    const page = (await read(path.join(ui, "index.html")))
      .replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="' + csp + '">')
      .replace('<script src="./hub-boot-probe.js">', '<script src="./mock-tauri.js"></script>$&')
      .replace("</body>", '<script type="module" src="./test-driver.js"></script></body>');
    assert.ok(page.includes("Content-Security-Policy") && page.includes("mock-tauri.js"));
    await put("index.html", page);
    await put("mock-tauri.js", studyShellMock("en"));
    const driver = await read(path.join(fixture, "test-driver.js"));
    await put("test-driver.js", local ? driver.replace("/*LOCAL*/null", JSON.stringify(local)) :
      driver.replace("__FIXTURE__", localModel));
    const channel = "hub-study-channel.js";
    const bridge = await read(path.join(ui, channel));
    assert.equal(bridge.split(standard).length, 2);
    await put(channel, bridge.replace(standard, frontend));
    const args = [ui, temp, frontend];
    if (viewOnly || (editorMode && !probe)) args.push("--show-editor");
    const run = await exec(host, args, { timeout: 105_000, maxBuffer: 2500000 });
    const receipt = JSON.parse(run.stdout);
    if (viewOnly) {
      console.log(receipt, run.stderr.trim());
      assert.deepEqual([receipt.before, receipt.after, receipt.state.jobs], [true, false, 0]);
      return;
    }
    if (probe) {
      const get = async collection => {
        const response = await fetch(api + "/api/v1/" + collection, {
          redirect: "error", credentials: "omit", signal: AbortSignal.timeout(5000) });
        assert.equal(response.status, 200);
        return (await response.json())[collection].length;
      };
      const evidence = { ...receipt, projects: await get("projects"), jobs: await get("jobs"), requests: requests.length };
      console.log(evidence);
      assert.ok(receipt.receive.length && receipt.receive.every(value => value === frontend));
      assert.equal(receipt.hidden, true);
      assert.equal(receipt.before.phase, "waiting_visibility");
      assert.ok(receipt.history.some(s => s.label?.includes("Waiting for Workbench to be visible")));
      assert.equal(receipt.state.phase, "stopped");
      assert.deepEqual([evidence.projects, evidence.jobs, evidence.requests], [0, 0, 0]);
      return;
    }
    if (local) return checkLocal(receipt, api, frontend);
    assert.deepEqual(attempts, ["fixture-no-readable-response", "fixture-denied", "fixture-model-missing",
      "fixture-route-missing", "fixture-invalid-section", "local-beam-fixture", "local-beam-fixture"]);
    assert.deepEqual(receipt.failures, [{ code: "transport" }, { code: "http", status: 403 },
      { code: "http", status: 404, providerCode: "model_not_found" },
      { code: "http", status: 404, providerCode: "endpoint_not_found" },
      { code: "duplicate", status: 200 }]);
    assert.equal(turns, 2);
    assert.ok(receipt.receive.length && receipt.receive.every(value => value === frontend));
    assert.equal(receipt.turns, 2);
    assert.equal(receipt.kind, "beam_1d");
    assert.equal(receipt.loadCases, 3);
    assert.equal(receipt.winner.id, "D12");
    assert.ok(Math.abs(receipt.winner.massG - 34.906464) < 1e-8);
    const workers = Object.values(receipt.workers);
    assert.equal(workers.length, 2);
    assert.equal(workers[0] + workers[1], 192);
    assert.ok(workers.every(n => n > 0));
    console.log(JSON.stringify({ origin, requests, ...receipt }));
  }, { prepareAssets: editorMode ? bindEditorOrigin : undefined });
} catch (error) {
  console.error(JSON.stringify({ requests, status: error.code, receipt: error.stdout?.slice(-800) }));
  throw error;
} finally {
  if (model.listening) model.close();
  model.closeAllConnections();
  await rm(temp, { force: true, recursive: true });
}
