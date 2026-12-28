// Opt-in macOS test. No install, real project, solver, model API or desktop discovery.
// A private loopback fixture supplies only text documents and a read-only receipt route.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { buildStudyCandidate } from "./hub-lese-macos.shared.mjs";
import { closeHttpPreview } from "./http-preview-lifecycle.shared.mjs";
import { pendingStep } from "./playwright-browser.shared.mjs";
import { checkpointReservations } from "./workbench-installed-transaction.shared.mjs";
import { checkpointReply } from "./checkpoint-receipt.shared.mjs";
import { documentPanelAssets } from "./workbench-checkpoint-documents.shared.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const byLetter = {
  A: { project_id: "collection-river-2026-A", model_id: "article-17", version_id: "draft-08-A" },
  B: { project_id: "documents", model_id: "collection-river-2026-B", version_id: "draft-08-B" },
};
const savePaths = {
  A: "/api/v1/projects/collection-river-2026-A/models",
  B: "/api/v1/models/collection-river-2026-B/versions/after/draft-07-B",
};
const checkPaths = {
  A: "/api/v1/checkpoints/model/collection-river-2026-A/article-save-attempt-A",
  B: "/api/v1/checkpoints/version/collection-river-2026-B/article-save-attempt-B",
};
const letterFor = (routes, url) => Object.keys(routes).find(key => routes[key] === url);
const expectedIds = letter => Object.values(byLetter[letter]);
const documentId = entry => entry.requestId.at(-1);
const pendingRef = intent => sha(JSON.stringify(["checkpoint-recovery/v1", intent.scope, intent.operation,
  intent.parentId, intent.key, intent.requestId, intent.createdAt]));
const text = letter => "River notes " + letter;

async function setupFixture(proof) {
  const assets = await documentPanelAssets({ library: true });
  const driver = await readFile(new URL("./fixtures/workbench-document-visit.js", import.meta.url), "utf8");
  proof.editorSha256 = sha(assets.js);
  const rows = new Map();
  let run, failure;
  const server = createServer((req, res) => handle(req, res).catch(error => {
    failure ??= error;
    run?.step.resolve();
    res.destroy();
  }));
  async function handle(req, res) {
    const url = new URL(req.url, "http://127.0.0.1").pathname;
    const send = (type, data) => res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(data);
    const json = object => send("application/json", JSON.stringify(object));
    const receive = async () => {
      let body = "";
      for await (const part of req) body += part;
      return JSON.parse(body);
    };
    if (req.method === "GET") {
      if (url === "/") {
        assert.equal(new URL(req.url, "http://127.0.0.1").searchParams.get("desktopLayout"), "1");
        return send("text/html; charset=utf-8", `<!doctype html><meta charset="utf-8">
          <title>Document receipt trial</title><link rel="stylesheet" href="/panel.css">
          <main style="max-width:340px;margin:auto"></main>
          <script src="/panel.js"></script><script src="/visit.js"></script>`);
      }
      if (url === "/panel.css") return send("text/css", assets.css);
      if (url === "/panel.js") return send("text/javascript", assets.js);
      if (url === "/visit.js") return send("text/javascript", "window.documentVisit=" + run.phase + ";\n" + driver);
      if (url === "/api/health") return json({});
      if (url === "/favicon.ico") return res.writeHead(204).end();
    }
    const { phase, evidence, step } = run;
    if (req.method === "POST" && url.startsWith("/_test/")) {
      const event = url.slice(7);
      const data = await receive();
      evidence.views.push({ event, ...data });
      if (event === "failure") throw new Error(data.message);
      if (phase === 2 && event === "bound") {
        assert.equal(data.status, "checking");
        assert.deepEqual(data.boundIds, expectedIds("B"));
        run.held = res;
        run.busy = true;
        step.resolve();
        return;
      }
      if (event === "busy") run.busy = true;
      if ((run.busy && run.held) || (phase === 4 && event === "cleared") || (phase === 5 && event === "empty")) step.resolve();
      return json({});
    }

    const letter = letterFor(savePaths, url);
    if (req.method === "POST" && letter) {
      const body = await receive();
      proof.writes.push({ phase, letter, requestId: body.request_id });
      assert.equal(phase, 1, "a check or relaunch must not submit a document");
      assert.equal(rows.has(letter), false, "duplicate document write");
      assert.equal(body.request_id, "article-save-attempt-" + letter);
      assert.deepEqual(body.payload, { text: text(letter) });
      rows.set(letter, { ...byLetter[letter], payload: body.payload });
      // Commit in the fixture, then lose the reply after the transport has started.
      res.writeHead(201, { "Content-Type": "application/json", "Content-Length": "128" });
      res.write("{", () => res.destroy());
      return;
    }
    const check = letterFor(checkPaths, url);
    if (req.method === "GET" && check) {
      assert.ok(rows.has(check));
      const held = (phase === 1 && check === "B") || (phase === 3 && check === "A");
      const count = evidence.checks.length;
      const firstWrong = phase === 1 && count === 0;
      const missing = phase === 1 && count === 1;
      const mismatch = phase === 1 && count === 2;
      const wrongRequest = phase === 2 && count === 0;
      const swapped = phase === 2 && check === "B" && count === 1;
      const older = (phase === 3 && [0, 2, 4].includes(count)) || (phase === 4 && count === 0);
      const response = held ? "held" : firstWrong ? "wrong-version" : missing ? "missing" :
        mismatch ? "index-conflict" : wrongRequest ? "wrong-request" : swapped ? "A" : older ? "older" : check;
      evidence.checks.push({ check, response });
      if (held) {
        assert.ok(!run.held);
        run.held = res;
        if (run.busy) step.resolve();
        return;
      }
      if (mismatch) return res.writeHead(422, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: "checkpoint_receipt_mismatch" }));
      const source = swapped ? "A" : check;
      const entry = { status: "committed", ...byLetter[source] };
      // A self-consistent late change still has to pass the original local pin.
      if (older || wrongRequest) entry.version_id = "draft-07-" + check;
      const checkpoint = missing ? entry : checkpointReply(source === "A" ? "model" : "version",
        "collection-river-2026-" + source,
        wrongRequest ? "article-other-attempt-B" : "article-save-attempt-" + source, entry);
      if (firstWrong) checkpoint.version_id = "draft-07-A";
      return json({ checkpoint });
    }
    if (req.method === "GET" && url.startsWith("/api/v1/model-versions/")) {
      const version = [...rows.values()].find(row => url === "/api/v1/model-versions/" + row.version_id);
      assert.ok(version);
      evidence.versionReads.push(version.version_id);
      return json({ version });
    }
    throw new Error("Unexpected request: " + req.method + " " + url);
  }

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  return {
    origin, rows,
    begin(phase) {
      const evidence = { phase, views: [], checks: [], versionReads: [] };
      proof.visits.push(evidence);
      run = { phase, evidence, step: pendingStep() };
      return run;
    },
    async finish() {
      await closeHttpPreview(server);
      if (failure) throw failure;
    },
    verify() { if (failure) throw failure; },
  };
}

async function stop(child, signal) {
  assert.ok(child.pid && child.exitCode === null && child.signalCode === null);
  const exit = once(child, "exit", { signal: AbortSignal.timeout(6000) });
  assert.ok(child.kill(signal));
  const [code, actual] = await exit;
  if (signal === "SIGKILL") assert.deepEqual([code, actual], [null, signal]);
  return actual ?? code;
}

async function verifiedJournal(home, expected, pins) {
  const bytes = await readFile(path.join(home, "Library/Application Support/kyuubiki/desktop-checkpoint-recovery.json"));
  const receipts = pins.map(letter => {
    const item = expected.find(entry => documentId(entry) === letter);
    const digest = sha(JSON.stringify(["checkpoint-receipt/v1", pendingRef(item), ...expectedIds(letter)]));
    return { key: item.key, digest };
  });
  assert.deepEqual(JSON.parse(bytes), receipts.length
    ? { version: 2, pending: expected, receipts } : { version: 1, pending: expected });
  return sha(bytes);
}

async function runTrial(home, fixture, proof) {
  const env = { HOME: home, LANG: "en_US.UTF-8", KYUUBIKI_RUNTIME_ROOT: path.join(home, "empty-runtime"),
    KYUUBIKI_RUNTIME_STATE_ROOT: path.join(home, "state"), KYUUBIKI_AGENT_DISCOVERY: "static" };
  // A trial changes the embedded editor origin. Never overwrite the normal
  // Workbench binary or copy a multi-GB cache onto a nearly full disk.
  const target = path.join(home, "target");
  await mkdir(target);
  await promisify(execFile)("/usr/bin/swift", ["-module-cache-path", path.join(home, "swift"),
    "-e", 'import Darwin; if clonefile(CommandLine.arguments[1], CommandLine.arguments[2], 0) != 0 { perror("clonefile"); exit(1) }',
    path.join(ROOT, "target/desktop-cache/macos/release"), path.join(target, "release")], { timeout: 60000 });
  const app = await buildStudyCandidate(home, "Workbench", fixture.origin, env, fixture.origin, false, undefined, target);
  proof.app = { version: app.version, sha256: app.sha256, id: app.id };
  assert.notEqual(app.id, "com.kyuubiki.workbench");
  assert.ok(app.destination.startsWith(path.join(home, "Applications") + path.sep));

  let original;
  for (const phase of [1, 2, 3, 4, 5]) {
    const state = fixture.begin(phase);
    const { evidence } = state;
    assert.equal(sha(await readFile(app.destination)), app.sha256);
    const child = spawn(app.destination, [], { cwd: home, stdio: "ignore", env: { ...env, PATH: process.env.PATH } });
    try {
      await once(child, "spawn");
      evidence.pid = child.pid;
      console.log("Document visit", phase, "PID", child.pid);
      await Promise.race([
        state.step.wait("visit " + phase, 24000),
        once(child, "exit").then(() => assert.fail("Workbench exited before the checkpoint")),
      ]);
      fixture.verify();
      const before = await checkpointReservations(home);
      original ??= before;
      assert.deepEqual(original.map(documentId), ["A", "B"]);
      const expected = phase <= 2 ? original : phase === 3 ? original.slice(0, 1) : [];
      assert.deepEqual(before, expected);
      const pins = phase === 2 ? ["A", "B"] : phase <= 3 ? ["A"] : [];
      const saved = await verifiedJournal(home, expected, pins);
      if (phase <= 3) {
        evidence.cut = phase === 2 ? "local-binding-before-panel" : "waiting-for-receipt";
        assert.ok(state.busy && state.held && !state.held.headersSent && !state.held.destroyed);
        evidence.signal = await stop(child, "SIGKILL");
        // The old request can no longer update this or a new renderer.
        state.held.destroy();
      } else {
        evidence.signal = await stop(child, "SIGTERM");
      }
      assert.deepEqual(await checkpointReservations(home), before);
      evidence.journalSha256 = await verifiedJournal(home, expected, pins);
      assert.equal(evidence.journalSha256, saved);
      evidence.boundAfterExit = pins;
      evidence.pendingAfterExit = before.map(documentId);
      verifyVisit(evidence, original);
      assert.equal(fixture.rows.size, 2);
      assert.deepEqual(proof.writes.map(item => item.letter), ["A", "B"]);
      console.log("Exit", evidence.signal, "pending:", evidence.pendingAfterExit, "writes:", proof.writes.length);
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) await stop(child, "SIGKILL");
    }
  }
}

function verifyVisit({ phase, views, checks, versionReads }, original) {
  const refs = original.map(item => ({ ...item, key: pendingRef(item) }));
  const first = views[0];
  assert.deepEqual(first.items, phase < 4 ? refs : phase === 4 ? refs.slice(0, 1) : []);
  assert.deepEqual(first.actions, []);
  assert.deepEqual(first.opened, []);
  if (phase === 5) assert.deepEqual(first.displayed, []);
  if (phase < 5) {
    assert.equal(first.event, "reopened");
    assert.deepEqual(first.options, first.items.map(item => item.key));
    assert.equal(first.status, "unchecked");
    assert.deepEqual(first.disabled, [false, true, true]);
    assert.deepEqual(first.ids, [first.items.find(item => item.key === first.key).parentId]);
  }
  const expectedChecks = [
    ["A:wrong-version", "A:missing", "A:index-conflict", "A:A", "B:held"],
    ["B:wrong-request", "B:A", "B:B"],
    ["B:older", "B:B", "B:older", "B:B", "B:older", "B:B", "B:B", "B:B", "A:held"],
    ["A:older", "A:A", "A:A", "A:A"], [],
  ];
  assert.deepEqual(checks.map(item => item.check + ":" + item.response), expectedChecks[phase - 1]);
  const expectedEvents = [
    ["reopened", "failed", "failed", "failed", "committed", "busy"], ["reopened", "failed", "failed", "bound"],
    ["reopened", "failed", "committed", "failed", "committed", "failed", "committed", "committed", "cleared", "busy"],
    ["reopened", "failed", "committed", "committed", "cleared"], ["empty"],
  ];
  assert.deepEqual(views.map(item => item.event), expectedEvents[phase - 1]);
  const letter = phase === 2 || phase === 3 ? "B" : "A";
  for (const view of views.filter(item => item.event === "committed")) {
    assert.deepEqual(view.ids, expectedIds(letter));
    assert.equal(view.key, refs.find(item => documentId(item) === letter).key);
    assert.deepEqual(view.disabled, [false, false, false]);
  }
  for (const rejected of views.filter(item => item.event === "failed")) {
    const mismatch = checks[rejected.actions.length - 1].response;
    if (mismatch === "missing") assert.match(rejected.alert, /check the library service version/);
    else assert.match(rejected.alert, /does not match the original save/);
    assert.deepEqual(rejected.opened, []);
    assert.deepEqual(rejected.ids, [letter === "B" ? byLetter.B.model_id : byLetter.A.project_id]);
    assert.deepEqual(rejected.disabled, [false, true, true]);
  }
  if (phase <= 3) {
    const busy = views.at(-1);
    const checking = phase <= 2 ? refs[1] : refs[0];
    assert.equal(busy.status, "checking");
    assert.equal(busy.key, checking.key);
    assert.deepEqual(busy.ids, [checking.parentId]);
    assert.deepEqual(busy.disabled, [true, true, true]);
  }
  const cleared = views.find(item => item.event === "cleared");
  if (phase === 3 || phase === 4) {
    assert.deepEqual(cleared.items, phase === 3 ? refs.slice(0, 1) : []);
    assert.deepEqual(cleared.opened, [[byLetter[letter].version_id, text(letter)]]);
    assert.deepEqual(versionReads, [byLetter[letter].version_id]);
  } else assert.deepEqual(versionReads, []);
}

assert.equal(process.platform, "darwin");
assert.deepEqual(process.argv.slice(2), ["--isolated"]);
const home = await mkdtemp(path.join(tmpdir(), "kyuubiki-receipt-"));
const proof = {
  trial: "document-receipt-cut", passed: false, startedAt: new Date().toISOString(),
  scope: "Isolated native Workbench, production recovery panel and journal, synthetic loopback document library",
  platform: process.platform, arch: process.arch, writes: [], visits: [],
};
const output = path.join(ROOT, "outputs");
await mkdir(output, { recursive: true });
const destination = await mkdtemp(path.join(output, "document-receipt-cut-"));
console.log("Evidence:", path.relative(ROOT, destination));
try {
  proof.baseCommit = (await promisify(execFile)("git", ["rev-parse", "HEAD"], { cwd: ROOT })).stdout.trim();
  const fixture = await setupFixture(proof);
  try { await runTrial(home, fixture, proof); } finally { await fixture.finish(); }
  proof.passed = true;
} finally {
  proof.finishedAt = new Date().toISOString();
  await writeFile(path.join(destination, "receipt.json"), JSON.stringify(proof, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await rm(home, { recursive: true, force: true });
}
