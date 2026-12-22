// Opt-in local rehearsal. stdin contains only names of staged Lese files, never JS or API keys.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { chromium, ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";
import { verifyBeamStudy } from "./workbench-beam-authoring-check.shared.mjs";
import { beamCheckpoint, beamDraftWindow, beamInventory, digest } from "./workbench-beam-handoff.shared.mjs";

const root = process.env.KYUUBIKI_LESELANG_ROOT;
const [trial, mode, contrast] = process.argv.slice(2);
const transfer = mode === "--handoff";
const suspend = mode === "--suspend";
const spent = mode === "--check-spent";
const screened = mode === "--resume-screened";
const restart = mode === "--resume" || screened || spent;
assert.ok(root && /^lese-beam-loop\.[a-zA-Z0-9]+$/.test(trial));
assert.equal(process.argv.length, restart || (transfer && contrast) ? 5 : transfer || suspend ? 4 : 3);
if (contrast) assert.match(contrast, /^session-[a-zA-Z0-9]{6}$/);
const dir = path.join(ROOT, "outputs", trial);
assert.ok((await lstat(dir)).isDirectory());
const out = await mkdtemp(path.join(dir, "session-"));
const previous = restart ? path.join(dir, contrast) : undefined;
const library = suspend || restart ? path.join(previous ?? out, "study-db") : undefined;
if (suspend) await mkdir(library, { mode: 0o700 });
if (restart) {
  assert.ok((await lstat(previous)).isDirectory());
  assert.ok((await lstat(path.join(library, "research.sqlite3"))).isFile());
  assert.ok((await lstat(path.join(previous, "closed.json"))).isFile(), "incomplete checkpoint");
}
let checkpointDigest;
const publish = (event, detail) => console.log(JSON.stringify({ event, ...detail }));
const save = (name, value) => writeFile(path.join(out, name + ".json"), JSON.stringify(value, null, 2) + "\n",
  { flag: "wx", mode: 0o600 });
const timeline = [], writes = [], errors = [];
const cards = JSON.parse(await readFile(path.join(ROOT, "apps/frontend/examples/leselang/beam-authoring-cards.json"), "utf8"));
const started = performance.now();
const version = await describeLeselang(root);
const dist = path.join(root, "packages/javascript/dist");
const { createNodeAgentTransport } = await import(pathToFileURL(path.join(dist, "node/index.js")));
const worker = () => createNodeAgentTransport({ executable: leseWorker(root), catalog: raw => raw });
let endpoint = { window: "workbench", epoch: randomUUID() };
let carrier = worker();
const input = createInterface({ input: process.stdin, terminal: false });
const lines = input[Symbol.asyncIterator]();
const mark = (event, data) => timeline.push({ event, ms: Math.round(performance.now() - started), ...data });

async function readProgram() {
  const { done, value } = await lines.next();
  assert.ok(!done && value !== "STOP", "Stopped by caller");
  assert.match(value, /^[a-z0-9-]{1,60}\.lese$/);
  const file = path.join(dir, value);
  const stat = await lstat(file);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 16384);
  const program = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file));
  return { file: value, program, sha256: createHash("sha256").update(program).digest("hex") };
}

function checkTrace(stage, { report, trace }) {
  assert.equal(trace[0].op, "gui.list");
  const count = trace[0].value.length;
  // Exclude the pinned worker's initial and final inventory. Require an authored read.
  assert.deepEqual(trace.slice(1, 1 + 2 * count).map(t => t.op),
    trace[0].value.flatMap(() => ["gui.find", "gui.observe"]));
  assert.ok(trace.slice(-count).every(t => t.op === "gui.observe"));
  const body = trace.slice(1 + 2 * count, -count);
  const actions = body.filter(t => t.op === "gui.click" || t.op === "gui.set_text");
  const clicks = body.filter(t => t.op === "gui.click");
  assert.equal(clicks.length, stage === "result" ? 0 : 1, "Incorrect number of committed buttons");
  if (stage === "result") assert.equal(actions.length, 0);
  const final = body.slice(body.lastIndexOf(actions.at(-1)) + 1)
    .findLast(t => t.op === "gui.observe" && t.target === "receipt");
  assert.ok(final && report.result.type === "string" && report.result.value === final.value.value,
    "Return the actual receipt string after the last action");
  return { receipt: JSON.parse(report.result.value), ops: body.map(t => [t.op, t.target]) };
}

// Optional negative control for a replay in a second, blank library. Only
// execute a regenerated predicate identical to the previous run's archive.
async function rejectOtherProject(paused, controls, sdk, receipt) {
  const other = path.join(dir, contrast);
  assert.ok((await lstat(other)).isDirectory());
  const { receipt: old } = JSON.parse(await readFile(path.join(other, "first-readback.json"), "utf8"));
  for (const key of ["projectId", "modelId", "versionId", "jobId"]) assert.notEqual(old[key], receipt[key]);
  for (const key of ["beam", "tipMm", "peakStressMPa", "strainEnergyJ"]) assert.deepEqual(old[key], receipt[key]);
  const prior = timeline.map(t => t.event === "accepted" && t.stage === "result" ? { ...t, receipt: old } : t);
  const program = beamCheckpoint(cards.mission, prior, JSON.stringify(old));
  assert.equal(program, await readFile(path.join(other, "checkpoint.lese"), "utf8"));
  const { report, trace } = await runGrantedLese({ controls, carrier, endpoint, sdk, program });
  assert.equal(report.result.type, "string");
  assert.equal(report.result.value, "mismatch");
  assert.ok(trace.every(t => ["gui.list", "gui.find", "gui.observe"].includes(t.op)));
  await assert.rejects(paused.evaluate((p, value) => p.accept(value), report.result.value), /beam:handoff_mismatch/);
  assert.equal(writes.length, 3);
  mark("foreign_checkpoint_rejected", { sha256: digest(program), oldJobId: old.jobId, jobId: receipt.jobId,
    decision: report.result.value, writes: writes.length });
}

async function cutover(session, bridge, page, api, receipt) {
  assert.deepEqual(writes.map(w => w.stage), ["project", "save", "solve"]);
  const paused = await session.evaluateHandle(s => s.handoff());
  const controls = await paused.evaluateHandle(p => p.controls);
  try {
    assert.equal(await session.evaluate(s => s.next), null);
    assert.deepEqual(await controls.evaluate(c => Object.keys(c)), ["receipt"]);
    if (!suspend) {
      await carrier.close(endpoint);
      endpoint = { window: "workbench", epoch: randomUUID() };
      carrier = worker();
    }
    const inventory = await beamInventory(page.request, api, [receipt]);
    const expected = beamCheckpoint(cards.mission, timeline, JSON.stringify(receipt));
    const chain = expected.match(/Prefix SHA-256: ([a-f0-9]{64})/)[1];
    const source = await paused.evaluate((p, args) => p.archive(...args), [cards.mission, chain]);
    assert.equal(source, expected);
    const file = path.join(out, "checkpoint.lese");
    await writeFile(file, source, { flag: "wx", mode: 0o600, flush: true });
    await save("first-readback", { inventory, receipt });
    const sha256 = digest(source);
    mark("paused", { inventory, sha256, writes: writes.length });
    if (suspend) {
      checkpointDigest = sha256;
      return;
    }
    publish("paused", { sha256, stage: "resize" });
    // The controller must disconnect the first author. A file from the old
    // author, an EOF or a missing acknowledgement cannot act as a takeover.
    const next = await lines.next();
    assert.ok(!next.done && next.value === "TAKEOVER " + sha256, "handoff:missing_ack");
    const program = await readFile(file, "utf8");
    assert.equal(digest(program), sha256, "handoff:archive_changed");
    if (contrast) await rejectOtherProject(paused, controls, bridge.sdk, receipt);
    const executed = await runGrantedLese({ controls, carrier, endpoint, sdk: bridge.sdk, program });
    const observed = checkTrace("result", executed);
    assert.deepEqual(observed.receipt, receipt);
    assert.deepEqual(await beamInventory(page.request, api, [receipt]), inventory);
    assert.equal(writes.length, 3);
    assert.deepEqual(errors, []);
    const successor = await paused.evaluateHandle((p, text) => p.accept(text), executed.report.result.value);
    await session.dispose();
    mark("handoff", { sha256, ...observed, writes: writes.length });
    publish("handoff", { sha256, receipt: observed.receipt });
    return { successor, inventory };
  } finally {
    await controls.dispose();
    await paused.evaluate(p => p.close()).catch(() => {});
    await paused.dispose();
  }
}

async function reopen(page, bridge, api) {
  // Never inject a project, result or UI state from the old evidence files.
  // The only input to the editor is the pinned read-only Lese archive.
  const checkpoint = path.join(previous, "checkpoint.lese");
  const file = await lstat(checkpoint);
  assert.ok(file.isFile() && file.size <= 8192);
  const program = await readFile(checkpoint, "utf8");
  const sha256 = digest(program);
  publish("awaiting_ack", { stage: "restart" });
  const ack = await lines.next();
  assert.ok(!ack.done && ack.value === "TAKEOVER " + sha256, "handoff:missing_ack");
  const open = () => page.evaluateHandle(({ program, sha256 }) =>
    window.__kyuubikiResumeBeamLese(program, sha256), { program, sha256 });
  if (spent) {
    await assert.rejects(open(), /beam:checkpoint_superseded/);
    assert.equal(writes.length, 0);
    assert.deepEqual(errors, []);
    mark("superseded", { sha256, writes: 0 });
    publish("superseded", { sha256, writes: 0 });
    return;
  }
  const paused = await open();
  const controls = await paused.evaluateHandle(p => p.controls);
  try {
    assert.deepEqual(await controls.evaluate(c => Object.keys(c)), ["receipt"]);
    const executed = await runGrantedLese({ controls, carrier, endpoint, sdk: bridge.sdk, program });
    const observed = checkTrace("result", executed);
    const inventory = await beamInventory(page.request, api, [observed.receipt]);
    assert.equal(writes.length, 0);
    assert.deepEqual(errors, []);
    const successor = await paused.evaluateHandle((p, text) => p.accept(text), executed.report.result.value);
    assert.equal(await successor.evaluate(s => s.next), "resize");
    const modelName = await page.evaluate(() => window.__kyuubikiGui.state().loadedModelName);
    const lookup = await page.request.get(api + "/api/v1/models/" + encodeURIComponent(observed.receipt.modelId),
      { maxRedirects: 0 });
    assert.equal(lookup.status(), 200);
    assert.ok(modelName);
    assert.equal(modelName, (await lookup.json()).model.name);
    await page.screenshot({ path: path.join(out, "00-restored.png") });
    mark("handoff", { sha256, ...observed, writes: 0, inventory, modelName });
    publish("handoff", { sha256, receipt: observed.receipt });
    return { successor, inventory };
  } finally {
    await controls.dispose();
    await paused.evaluate(p => p.close()).catch(() => {});
    await paused.dispose();
  }
}

// Audit the earlier evidence only after the successor has finished its own work.
async function auditPrefix(before) {
  const read = async name => JSON.parse(await readFile(path.join(previous, name + ".json"), "utf8"));
  const first = await read("first-readback");
  assert.deepEqual(before, first.inventory);
  const prefix = await read("timeline");
  const assembled = beamCheckpoint(cards.mission, prefix, JSON.stringify(first.receipt));
  assert.equal(digest(assembled), timeline.find(e => e.event === "handoff").sha256);
  return { allWrites: [...await read("writes"), ...writes], allStages: [...prefix, ...timeline] };
}

async function run({ frontend, api }, page) {
  let stage, admission = false;
  const allowed = {
    project: /^\/api\/v1\/projects$/,
    save: /^\/api\/v1\/(projects\/[\w-]+\/models|models\/[\w-]+\/versions\/after\/[\w-]+)$/,
    solve: /^\/api\/v1\/fem\/beam-1d\/jobs$/,
  };
  page.on("pageerror", e => errors.push(e.name + ": " + e.message.slice(0, 200)));
  await page.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== frontend) return route.abort();
    if (request.method() === "POST" && url.pathname === "/api/v1/security-events") {
      mark("local-audit", {});
      return route.continue();
    }
    if (!["GET", "HEAD"].includes(request.method())) {
      if (!admission || request.method() !== "POST" || !allowed[stage]?.test(url.pathname)) {
        errors.push("Unexpected write " + request.method() + " " + url.pathname);
        return route.abort();
      }
      admission = false;
      writes.push({ stage, path: url.pathname, body: request.postDataJSON() });
    }
    return route.continue();
  });
  const bridge = await routeLeselangBridge(page, frontend, dist);
  // Keep the real standalone IndexedDB journal. No fake desktop host or seeded library.
  await page.goto(frontend + "/?newProject=manual", { waitUntil: "networkidle", timeout: 60000 });
  const editor = page;
  await editor.waitForFunction(() => window.__kyuubikiBeginBeamLese &&
    window.__kyuubikiGui?.state().projectCatalogLoaded, null, { timeout: 20000 });
  let session, before;
  const screen = screened ? beamDraftWindow(cards.depthScreen) : null;
  const capture = name => page.screenshot({ path: path.join(out, name + ".png") });
  try {
    await capture(restart ? "00-cold" : "00-blank");
    if (restart) {
      const restored = await reopen(page, bridge, api);
      if (spent) return;
      session = restored.successor;
      before = restored.inventory;
    } else {
      session = await editor.evaluateHandle(() => window.__kyuubikiBeginBeamLese());
    }
    for (let attempt = 1; attempt <= 32; ++attempt) {
      stage = await session.evaluate(s => s.next);
      if (!stage) break;
      // Lese deliberately hides adapter exceptions. Keep a bounded local reason
      // for the isolated rehearsal, without giving the program extra controls.
      const controls = await session.evaluateHandle((s, grant) => {
        const group = s.controls(grant);
        s.localIssue = undefined;
        for (const control of Object.values(group)) {
          if (!control.click) continue;
          const invoke = control.click.bind(control);
          control.click = async ctx => {
            try { return await invoke(ctx); }
            catch (err) {
              const message = String(err?.message ?? "");
              s.localIssue = /^[\w .:/-]{1,120}$/.test(message) ? message : "operation_failed";
              throw err;
            }
          };
        }
        return group;
      }, stage);
      // Advertise only the current grant. Names come from the actual bridge
      // adapters, not a second copy of the catalog or a previous model turn.
      const available = await controls.evaluate(group => Object.fromEntries(Object.entries(group)
        .map(([name, c]) => [name, c.click ? "click" : c.setText ? "set_text" : "read"])));
      assert.ok(cards.stages[stage]);
      const task = screen && stage === "resize"
        ? cards.stages.resize + " " + cards.depthScreen.card + screen.hint() : cards.stages[stage];
      const card = { stage, attempt, task, available };
      mark("card", card);
      publish("ready", card);
      const { file, program, sha256 } = await readProgram();
      const prior = writes.length;
      const staged = restart && stage !== "result";
      admission = !staged;
      let verified;
      try {
        const executed = await runGrantedLese({ controls, carrier, endpoint, sdk: bridge.sdk, program });
        verified = checkTrace(stage, executed);
        let value = executed.report.result.value;
        if (staged) {
          assert.equal(verified.receipt.status, "prepared");
          assert.equal(verified.receipt.step, stage);
          assert.equal(writes.length, prior);
          assert.equal(await session.evaluate(s => s.committed), false);
          const { estimate } = verified.receipt;
          mark("prepared", { stage, sha256, writes: writes.length, estimate });
          if (screen && stage === "resize") {
            const issue = screen.check(estimate);
            if (issue) throw Error(issue);
          }
          admission = true;
          await session.evaluate((s, proof) => s.commitPrepared(proof), value);
          value = await controls.evaluate(c => c.receipt.read().value);
          verified.receipt = JSON.parse(value);
          assert.notEqual(verified.receipt.status, "prepared");
        }
        await session.evaluate((s, value) => s.confirm(value), value);
        assert.equal(writes.length - prior, stage in allowed ? 1 : 0);
        assert.deepEqual(errors, []);
      } catch (e) {
        const committed = await session.evaluate(s => s.committed).catch(() => true);
        const reason = String(e.message).slice(0, 300);
        const localIssue = await session.evaluate(s => s.localIssue).catch(() => undefined);
        const safe = !committed && writes.length === prior && !errors.length;
        mark("rejected", { file, sha256, stage, reason, safe, localIssue });
        if (!safe) {
          publish("reconcile", { stage, localIssue });
          throw e;
        }
        if (screen?.stopped) {
          publish("screen_closed", { stage, reason });
          throw e;
        }
        const hint = reason.endsWith("catalog expression control source rejected")
          ? " Check choose: use the observed enabled boolean directly, not a text comparison. Both branches must return the same type."
          : "";
        publish("rejected", { stage, reason: reason + hint, available });
        continue;
      } finally {
        admission = false;
        await controls.dispose();
      }
      mark("accepted", { file, sha256, stage, ...verified });
      await capture(String(attempt).padStart(2, "0") + "-" + stage);
      publish("accepted", { stage, receipt: verified.receipt });
      if ((transfer || suspend) && !before && stage === "result") {
        const handoff = await cutover(session, bridge, page, api, verified.receipt);
        if (suspend) return;
        session = handoff.successor;
        before = handoff.inventory;
      }
    }
    assert.equal(await session.evaluate(s => s.next), null);
    const { allWrites, allStages } = restart ? await auditPrefix(before) : { allWrites: writes, allStages: timeline };
    const proof = await verifyBeamStudy(page.request, api, allWrites, allStages);
    if (transfer || restart) {
      assert.ok(before);
      const after = await beamInventory(page.request, api, proof.results);
      assert.deepEqual(after.records[0], before.records[0]);
      const handoff = timeline.find(t => t.event === "handoff");
      assert.equal(handoff.writes, restart ? 0 : 3);
      assert.deepEqual(writes.slice(handoff.writes).map(w => w.stage), ["save", "solve"]);
      await save("handoff", { before, after, sha256: handoff.sha256,
        writesBefore: allWrites.length - 2, writesAfter: writes.length - handoff.writes });
    }
    assert.deepEqual(errors, []);
    await save("verified", proof);
    const sources = timeline.filter(t => t.event === "accepted");
    await writeFile(path.join(out, "accepted.txt"), sources.map(t => t.file + "\n").join(""),
      { flag: "wx", mode: 0o600 });
    publish("verified", { results: proof.results, feasible: proof.feasible, minimum: proof.minimum,
      lightest: proof.lightest, design: proof.design });
  } finally {
    await session?.evaluate(s => s.close()).catch(() => {});
    await session?.dispose();
    await bridge.close();
  }
}

publish("session", { out: path.relative(ROOT, out), revision: version.revision });
await save("runtime", version);
await save("cards", cards);
const timeout = setTimeout(() => input.close(), 15 * 60_000);
let browserPid;
try {
  await withStudyServices(async suite => {
    const browser = await launchIntegrationBrowser(chromium);
    try {
      if (library) {
        const cdp = await browser.newBrowserCDPSession();
        const processes = await cdp.send("SystemInfo.getProcessInfo");
        browserPid = processes.processInfo.find(p => p.type === "browser")?.id;
        assert.ok(Number.isInteger(browserPid) && browserPid > 0);
        await cdp.detach();
        mark("cold_start", { pid: process.pid, browserPid, at: new Date().toISOString() });
      }
      const page = await browser.newPage({ viewport: { width: 1500, height: 950 }, serviceWorkers: "block" });
      try { await run(suite, page); }
      catch (e) {
        const snapshot = await page.evaluate(() => {
          const s = window.__kyuubikiGui?.state();
          return s && { project: s.selectedProjectId, study: s.studyKind, model: s.selectedModelId,
            version: s.selectedVersionId, mode: s.frontendRuntimeMode, job: s.jobStatus, result: s.hasResult };
        }).catch(() => null);
        publish("stopped", { snapshot, writes: writes.map(w => w.path), errors });
        await page.screenshot({ path: path.join(out, "stopped.png") }).catch(() => {});
        throw e;
      }
    } finally { await browser.close(); }
  }, { library });
} finally {
  clearTimeout(timeout);
  input.close();
  await carrier.close(endpoint);
  await save("timeline", timeline);
  await save("writes", writes);
}
if (library) {
  const closed = { pid: process.pid, browserPid, at: new Date().toISOString() };
  await save("closed", closed);
  if (suspend) {
    assert.ok(checkpointDigest);
    publish("suspended", { sha256: checkpointDigest, ...closed });
  }
}
