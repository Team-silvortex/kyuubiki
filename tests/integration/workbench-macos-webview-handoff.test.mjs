import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, request } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ROOT, startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";

const exec = promisify(execFile);
const assets = fileURLToPath(new URL("./fixtures/macos-project-handoff/", import.meta.url));
const enabled = process.platform === "darwin" && process.env.KYUUBIKI_TEST_MACOS_WEBVIEW === "1";

test("system WKWebView hands off to an editable project from the desktop scheme", {
  skip: enabled ? false : "requires a macOS desktop and KYUUBIKI_TEST_MACOS_WEBVIEW=1", timeout: 240_000,
}, async t => {
  const tmp = await mkdtemp(path.join(tmpdir(), "kyuubiki-wk-handoff-"));
  try {
    const exe = path.join(tmp, "webview");
    await exec("/usr/bin/xcrun", ["swiftc", path.join(assets, "host.swift"), "-o", exe], { timeout: 100_000 });
    const runtime = await startIsolatedWorkbenchUiRuntime();
    try {
      const seed = runtime.state.projects[0];
      runtime.state.projects.push({ ...seed, project_id: "wk-second" });
      let reads = 0, writes = 0;
      const proxy = createServer((req, res) => {
        if (!req.url.startsWith("/") || req.url.startsWith("//")) { res.writeHead(400).end(); return; }
        const api = req.url.startsWith("/api/");
        if (api && req.method !== "GET" && req.method !== "HEAD") { writes++; res.writeHead(405).end(); return; }
        if (req.url === "/api/v1/projects") reads++;
        // The embedded editor's API and assets share an origin, exactly as in local deployment.
        // Neither path routes to the user's installed runtime.
        const target = new URL(api ? runtime.backendUrl : runtime.frontendUrl);
        const upstream = request({ hostname: target.hostname, port: target.port, path: req.url,
          method: req.method, headers: { ...req.headers, host: target.host } }, reply => {
          const headers = { ...reply.headers };
          if (String(headers["content-type"]).includes("text/html"))
            headers["content-security-policy"] = "connect-src 'self'";
          res.writeHead(reply.statusCode, headers);
          reply.pipe(res);
        });
        upstream.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
        res.on("close", () => upstream.destroy());
        req.pipe(upstream);
      });
      try {
        await new Promise((resolve, reject) => proxy.once("error", reject).listen(0, "127.0.0.1", resolve));
        const origin = "http://127.0.0.1:" + proxy.address().port;
        const args = [assets, path.join(ROOT, "apps/workbench-gui/ui/project-handoff.js"), origin];
        const { stdout } = await exec(exe, args, { timeout: 80_000 }).catch(e => {
          throw Error(`Native test failed (${e.code}): ${e.stdout} ${e.stderr}; project reads=${reads}`);
        });
        const result = JSON.parse(stdout);
        assert.deepEqual(result.revealed, ["wk-second", "wk-second", "qualification-project"]);
        assert.equal(result.receipts.length, 4);
        assert.equal(result.receipts[2].selected, null);
        assert.equal(result.frameLoads, 1);
        assert.ok(reads >= 5);
        assert.equal(writes, 0);
        assert.deepEqual(runtime.state.projectMutations, []);
        t.diagnostic(`WKWebView: 4 receipts, ${reads} project reads, 0 API writes, 1 editor load`);
      } finally {
        const closed = new Promise(resolve => proxy.close(resolve));
        proxy.closeAllConnections();
        await closed;
      }
    } finally { await runtime.stop(); }
  } finally { await rm(tmp, { recursive: true, force: true }); }
});
