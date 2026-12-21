// macOS only. Same build prerequisites as hub-research-live.mjs; no account,
// developer runtime or browser profile. The two isolated Agents do real work.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { initial, studyShellMock } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";

assert.equal(process.platform, "darwin");
const read = file => readFile(file, "utf8");
const exec = promisify(execFile);
const ui = path.join(ROOT, "apps/hub-gui/ui");
const fixture = path.join(ROOT, "tests/integration/fixtures/macos-hub-study");
const temp = await mkdtemp(path.join(os.tmpdir(), "kyuubiki-wk-study-"));
const host = path.join(temp, "study-host");
const put = (file, text) => writeFile(path.join(temp, file), text, { flag: "wx" });
const origin = "tauri://localhost";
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
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const port = model.address().port;
  assert.ok(port > 1024 && ![3000, 4000, 5001, 5002].includes(port));
  const localModel = "http://127.0.0.1:" + port;
  await withStudyServices(async ({ frontend }) => {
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
    await put("test-driver.js", (await read(path.join(fixture, "test-driver.js"))).replace("__FIXTURE__", localModel));
    const bridge = await read(path.join(ui, "hub-research-session.js"));
    assert.ok(bridge.includes(standard));
    await put("hub-research-session.js", bridge.replace(standard, frontend));
    const run = await exec(host, [ui, temp, frontend], { timeout: 105_000 });
    const receipt = JSON.parse(run.stdout);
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
  });
} catch (error) {
  console.error(JSON.stringify({ requests, status: error.code, receipt: error.stdout?.slice(-800) }));
  throw error;
} finally {
  model.close();
  model.closeAllConnections();
  await rm(temp, { force: true, recursive: true });
}
