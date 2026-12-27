// Opt-in browser qualification. Only the Hub shell adapter is simulated;
// the editor build, local project store, Orchestra and Rust solvers are real.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { observeStudyProgress } from "./hub-leselang-authoring.shared.mjs";
import { analytical, compareBeamResult, compareInput } from "./workbench-beam-authoring-check.shared.mjs";
import { checkGuidedDocuments, lightest, readGuidedVersions } from "./hub-guided-check.shared.mjs";
import { conflictCases, conflictProbe } from "./hub-guided-conflicts.shared.mjs";

const away = process.argv[2] === "--local-away";
const takeover = process.argv[2] === "--local-take" || away;
const chat = process.argv[2] === "--local-chat";
const local = process.argv[2] === "--local-model" || chat || takeover;
const modelPath = local && !chat ? "/api/chat" : "/v1/chat/completions";
const interruption = process.argv[2] === "--interruption";
const expiry = process.argv[2] === "--wall-expiry";
const interruptions = ["cold", "take", "save", "solve", "decision", "pause", "reject", "background", "pause-away",
  "pause-advice", "pause-solve-check", "pause-save-check", "resume-solve-check", "resume-save-check", ...conflictCases];
const model = process.argv[3], port = process.argv[4];
const loads = local && !away && process.argv.length > 5 ? process.argv.slice(5).map(Number) : [-3];
const awayMinutes = away ? Number(process.argv[5]) : 0;
if (local) {
  if (away) {
    assert.equal(process.argv.length, 6);
    assert.ok(Number.isInteger(awayMinutes) && awayMinutes >= 16 && awayMinutes <= 360);
  }
  if (takeover) assert.deepEqual(loads, [-3]);
  assert.equal(new Set(loads).size, loads.length);
  assert.ok(loads.every(n => [-2, -3, -5].includes(n)));
  assert.match(model, /^[a-zA-Z0-9_.:-]{1,100}$/);
  assert.ok(/^\d{4,5}$/.test(port) && +port > 1024 && +port <= 65535 && ![3000,4000,5001,5002].includes(+port));
} else if (interruption) {
  assert.ok(process.argv.slice(3).every(s => interruptions.includes(s)));
} else if (expiry) {
  assert.equal(process.argv.length, 3);
} else assert.equal(process.argv.length, 2);

const output = path.join(ROOT, "outputs");
await mkdir(output, { recursive: true });
const out = await mkdtemp(path.join(output, "guided-beam-"));
console.log(path.relative(ROOT, out));
const save = (name, data) => writeFile(path.join(out, name + ".json"), JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });

async function checkStored(request, api, reads, writes, manual, approvedForce = -3) {
  const paths = [...new Set(reads.filter(r => /^\/api\/v1\/jobs\/[\w-]+$/.test(r)))];
  assert.equal(paths.length, 2);
  const read = async url => {
    const response = await request.get(api + url, { maxRedirects: 0 });
    assert.equal(response.status(), 200);
    return response.json();
  };
  const rows = await readGuidedVersions(read, paths, approvedForce, manual);
  for (const [i, row] of rows.entries()) {
    const submitted = writes[2 + i * 2].body;
    assert.equal(row.versionId, submitted.model_version_id);
    assert.equal(row.projectId, submitted.project_id);
    compareInput(writes[1 + i * 2].body.payload, row.depth, row.force);
    compareInput(submitted, row.depth, row.force);
  }
  return rows;
}

// Export only after the autonomous portion ends. The picker is a capture
// adapter; the actual native encoder is exercised from the captured content.
async function checkExport(page, scenario, rows, calls) {
  const button = page.locator("#mission-report");
  await button.waitFor();
  assert.ok(await page.locator("#mission-design").isHidden());
  assert.equal(await page.locator("#mission-format").inputValue(), "page");
  await button.click();
  await page.waitForFunction(() => window.__studySaves?.length === 1);
  await page.locator("#mission-format").selectOption("report");
  await button.click();
  await page.waitForFunction(() => window.__studySaves?.length === 2);
  const documents = await page.evaluate(() => window.__studySaves);
  const data = checkGuidedDocuments(documents, rows);
  if (local) assert.deepEqual(data.modelCalls[0].tokens, { input: calls[0].input, output: calls[0].output });
  const [, report] = documents;
  await mkdir(path.join(out, scenario), { mode: 0o700 });
  await writeFile(path.join(out, scenario, "report.json"), report.content, { mode: 0o600, flag: "wx" });
}

async function trial(browser, { frontend, api }, scenario, forceN = -3) {
  const { page, frame, workbench, context, open, configure, start, errors } = await missionBrowser(browser, {
    frontend, width: 1512, height: 940, language: "zh",
    recordVideo: local && !away ? { dir: out, size: { width: 1512, height: 940 } } : undefined,
  });
  const began = performance.now(), events = [], writes = [], calls = [], reads = [];
  const mark = (name, data = {}) => events.push({ ms: Math.round(performance.now() - began), name, ...data });
  async function observe(expected) {
    if (!process.env.KYUUBIKI_LESELANG_ROOT) return;
    const { revision, snapshot } = await observeStudyProgress(page);
    mark("lese-read", { revision, ...snapshot });
    assert.deepEqual(snapshot, expected);
  }
  const conflict = conflictProbe({ scenario, request: page.request, api, mark, mutations: writes });
  const snap = name => (name === "hub" || workbench.url() === "about:blank" ? page : workbench)
    .screenshot({ path: path.join(out, scenario + "-" + name + ".png") });
  const origin = local ? "http://127.0.0.1:" + port : "https://model.example";
  if (local) {
    // Only this ephemeral browser context, only the synthetic Tauri origin.
    // The route allowlist still admits exactly one credential-free model POST.
    if (browser.browserType().name() === "chromium") {
      await context.grantPermissions(["local-network-access"], { origin: "http://tauri.localhost" });
    }
    page.on("requestfailed", req => {
      if (req.url().startsWith(origin)) mark("transport", { failure: req.failure()?.errorText });
    });
    page.on("console", msg => {
      if (msg.type() === "error" && msg.text().includes(origin)) mark("browser", { error: msg.text().slice(0, 280) });
    });
  }
  const bar = frame.locator("[data-beam-follow]");
  const hold = scenario === "save" || scenario === "solve" || scenario === "decision";
  const pauseAt = /^(?:pause|resume)-(solve|save)-check$/.exec(scenario)?.[1];
  const quickResume = pauseAt && scenario.startsWith("resume-");
  let checkedModel = "", resumeReads = 0, heldId;
  const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
  };
  const blocked = deferred(), allow = deferred(), delivered = deferred();
  const catalog = deferred();
  let health = 0, waitingHealth = false;
  async function delay() {
    mark("held");
    blocked.resolve();
    await allow.promise;
    mark("released");
  }
  const view = frame.locator("[data-editor-mode]");
  const final = frame.locator('[data-editor-mode]:is([data-editor-mode="manual"],[data-editor-mode="done"],[data-editor-mode="failed"])');
  await page.route(origin + "/**", async route => {
    const req = route.request();
    const headers = { "access-control-allow-origin": "http://tauri.localhost", "access-control-allow-methods": "POST",
      "access-control-allow-headers": "authorization, content-type" };
    try {
      assert.equal(req.url(), origin + modelPath);
      if (local) assert.ok(!req.headers().authorization && !req.headers().cookie);
      if (req.method() === "OPTIONS") return local ? route.continue() : route.fulfill({ status: 204, headers });
      assert.equal(req.method(), "POST");
      const body = req.postDataJSON();
      assert.equal(body.model, local ? model : "design-model");
      assert.equal(body.messages.length, 2);
      assert.match(body.messages[1].content, /depth_mm/);
      const initial = analytical(4, forceN);
      assert.ok(body.messages[1].content.includes(Math.abs(initial.tipMm).toFixed(5) + " mm"));
      assert.ok(body.messages[1].content.includes(initial.peakStressMPa.toFixed(2) + " MPa"));
      assert.doesNotMatch(req.postData(), /test-session-only|job_id|worker_id|model_version_id|Cantilever [a-f0-9]{8}|project(Id|_id)/);
      assert.equal(calls.length, 0);
      assert.equal(writes.length, 3);
      if (chat) assert.deepEqual(body.response_format, { type: "json_object" });
      const call = { start: performance.now(), model: body.model, protocol: local && !chat ? "ollama" : "chat" };
      calls.push(call);
      mark("model");
      if (local) {
        return await route.continue();
      }
      if (scenario === "decision" || scenario === "pause-advice") await delay();
      await conflict?.onAdvice();
      try { return await route.fulfill({ headers, json: { choices: [{ message: {
        role: "assistant", content: JSON.stringify({ depth_mm: scenario === "reject" ? 4.8 : 4.9 }),
      }, finish_reason: "stop" }] } }); }
      finally { if (scenario === "decision") delivered.resolve(); }
    } catch (e) { errors.push(e.message); await route.abort().catch(() => {}); }
  });
  if (local) page.on("response", async response => {
    if (response.url() !== origin + modelPath || response.request().method() !== "POST") return;
    const raw = await response.json().catch(() => ({}));
    try {
      const depth = JSON.parse(chat ? raw.choices[0].message.content : raw.message.content).depth_mm;
      if (Number.isFinite(depth)) calls[0].depth = depth;
    } catch { /* Never retain a provider body. */ }
    Object.assign(calls[0], { http: response.status(), ms: Math.round(performance.now() - calls[0].start),
      input: chat ? raw.usage?.prompt_tokens : raw.prompt_eval_count,
      output: chat ? raw.usage?.completion_tokens : raw.eval_count });
  });
  await workbench.route("http://127.0.0.1:3000/**", async route => {
    const req = route.request(), url = new URL(req.url());
    try {
      assert.equal(req.headers().authorization, undefined);
      assert.ok(!req.postData()?.includes("test-session-only"));
      if (req.method() === "POST") {
        if (url.pathname !== "/api/v1/security-events") {
          assert.ok(!waitingHealth, "A mutation was attempted before the editor knew its runtime was ready");
          const kinds = [/^projects$/, /^projects\/[\w-]+\/models$/, /^fem\/beam-1d\/jobs$/,
            /^models\/[\w-]+\/versions(?:\/after\/[\w-]+)?$/, /^fem\/beam-1d\/jobs$/];
          assert.match(url.pathname, /^\/api\/v1\//);
          assert.match(url.pathname.slice(8), kinds[writes.length]);
          if (writes.length === 3 && scenario !== "decision") {
            assert.ok(url.pathname.endsWith("/after/" + writes[2].body.model_version_id));
          }
          mark("write", { path: url.pathname });
          writes.push({ path: url.pathname, body: req.postDataJSON() });
        }
      } else {
        assert.ok(["GET","HEAD"].includes(req.method()));
        if (url.pathname.startsWith("/api/")) reads.push(url.pathname);
      }
      const response = await route.fetch({ url: frontend + url.pathname + url.search, maxRedirects: 0 });
      const checking = pauseAt && req.method() === "GET" && /^\/api\/v1\/models\/[\w-]+$/.test(url.pathname) &&
        writes.length === (pauseAt === "solve" ? 2 : 3) &&
        await bar.getAttribute("data-step") === pauseAt && await bar.getAttribute("data-phase") === "working";
      const late = req.method() === "POST" && ((scenario === "save" && url.pathname.endsWith("/models")) ||
        (scenario === "solve" && url.pathname.endsWith("/beam-1d/jobs")));
      try {
        if (checking) {
          if (!checkedModel) {
            checkedModel = url.pathname;
            await delay();
          } else if (checkedModel === url.pathname) {
            resumeReads++;
            mark("rechecked-before-dispatch", { writes: writes.length });
          }
        }
        if (await conflict?.intercept(req, url, response, bar)) return await route.abort("failed");
        if (scenario === "cold" && url.pathname === "/api/health" && ++health > 1) {
          waitingHealth = true;
          await Promise.race([catalog.promise, new Promise(done => setTimeout(done, 2000))]);
          await page.waitForTimeout(950);
          mark("editor-health", { writes: writes.length });
          waitingHealth = false;
        }
        if (url.pathname === "/api/v1/projects" && req.method() === "GET") catalog.resolve();
        if (late) {
          assert.ok(response.ok());
          const { model, job } = await response.json();
          heldId = scenario === "save" ? model.model_id : job.job_id;
          assert.match(heldId, /^[\w-]+$/);
          await delay();
        }
        if (!response.ok() && url.pathname.startsWith("/api/")) mark("http", { path: url.pathname, status: response.status() });
        return await route.fulfill({ response });
      } finally {
        await response.dispose();
        if (late || checking) delivered.resolve();
      }
    } catch (e) {
      if (!/closed|aborted/i.test(e.message)) errors.push(url.pathname + " " + e.message.slice(0, 170));
      await route.abort().catch(() => {});
    }
  });
  try {
    await open();
    await page.locator("#mission-follow").click();
    const force = page.locator("#mission-force");
    assert.equal(await force.inputValue(), "-3");
    if (forceN !== -3) await force.selectOption(String(forceN));
    assert.ok((await page.locator("#mission-spec").textContent()).includes(forceN + " N"));
    if (local) {
      await page.locator("#assistant-provider").selectOption("custom");
      await page.locator("#assistant-model-preset").selectOption(chat ? "chat" : "ollama");
      await page.locator("#assistant-base-url").fill(chat ? origin + "/v1" : origin);
      await page.locator("#assistant-model-name").fill(model);
      assert.equal(await page.locator("#assistant-api-key").inputValue(), "");
      await page.locator("#mission-provider").click();
    } else await configure();
    assert.equal(await page.locator("#mission-goal").isVisible(), false);
    await snap("approval");
    mark("approved");
    await start();
    await bar.waitFor({ timeout: 30000 });
    if (expiry) {
      // Deliberately use the unmodified clock, heartbeat and approval lifetime.
      await frame.locator('[data-step="result"][data-phase="confirmed"]').waitFor({ timeout: 40000 });
      await frame.locator("[data-follow-pause]").click();
      await frame.locator('[data-paused="true"]').waitFor();
      const before = performance.now();
      mark("paused-after-first");
      await snap("held");
      assert.equal(calls.length, 0);
      assert.equal(writes.length, 3);
      await final.waitFor({ timeout: 16 * 60_000 });
      await page.locator("#mission-new").waitFor({ timeout: 8000 });
      const heldMs = Math.round(performance.now() - before);
      assert.ok(heldMs > 14 * 60_000, "grant broke before its natural deadline");
      assert.equal(await view.getAttribute("data-editor-mode"), "failed");
      const message = await page.locator("#mission-status").innerText();
      assert.match(message, /15 分钟授权已到期/);
      assert.equal(await frame.locator("[data-grant-expired]").innerText(), message);
      assert.equal(await page.locator("#mission-room").getAttribute("data-tone"), "failed");
      assert.ok(await page.locator("#mission-save").isHidden());
      assert.equal(await frame.locator("[data-follow-pause]").count(), 0);
      await page.waitForTimeout(2000);
      assert.equal(writes.length, 3);
      assert.equal(calls.length, 0);
      const jobs = [...new Set(reads.filter(r => /^\/api\/v1\/jobs\/[\w-]+$/.test(r)))];
      assert.equal(jobs.length, 1);
      const response = await page.request.get(api + jobs[0], { maxRedirects: 0 });
      assert.equal(response.status(), 200);
      const { job, result } = await response.json();
      assert.equal(job.model_version_id, writes[2].body.model_version_id);
      assert.equal(job.project_id, writes[2].body.project_id);
      compareInput(result.input, 4, -3);
      compareBeamResult(result, 4, -3);
      assert.deepEqual(errors, []);
      mark("expired", { heldMs, jobId: job.job_id, calls: 0, writes: 3 });
      await snap("expired");
      console.log(events.at(-1));
      return;
    }
    if (pauseAt) {
      await Promise.race([blocked.promise, final.waitFor({ timeout: 30000 }).then(() => {
        throw Error("Editor stopped before the version check");
      })]);
      const before = writes.length;
      await frame.locator("[data-follow-pause]").click();
      await frame.locator('[data-paused="true"]').waitFor();
      if (quickResume) {
        // Complete the *whole* pause cycle while the first head read is in
        // flight. Merely checking the current pause flag would miss this.
        await frame.locator("[data-follow-pause]").click();
        await frame.locator('[data-paused="true"]').waitFor({ state: "detached" });
        assert.equal(writes.length, before);
        mark("resumed-before-receipt", { before });
      }
      allow.resolve();
      await delivered.promise;
      if (!quickResume) {
        await page.waitForTimeout(1500);
        await snap("held");
        mark("paused-before-dispatch", { before, after: writes.length });
        assert.equal(writes.length, before, "no new write while paused after a read");
        assert.equal(resumeReads, 0);
        await frame.locator("[data-follow-pause]").click();
      }
    }
    if (hold && !takeover) {
      const timeout = AbortSignal.timeout(28000);
      await Promise.race([blocked.promise, final.waitFor({ timeout: 30000 }).then(() => {
        throw Error("Stopped before the expected operation");
      }), new Promise((_, reject) =>
        timeout.addEventListener("abort", () => reject(Error("No pending request")), { once: true }))]);
    }
    if (takeover) {
      // A real response, never withheld. Give the operator time to inspect a
      // recommendation by using the same pause control shown in the editor.
      await frame.locator('[data-step="decision"]').waitFor();
      await frame.locator("[data-follow-pause]").click();
      await frame.locator('[data-step="decision"][data-phase="confirmed"][data-paused="true"]').waitFor();
      await page.waitForTimeout(1650);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].http, 200);
      assert.equal(calls[0].depth, lightest(forceN));
      assert.equal(writes.length, 3);
      assert.match(await bar.innerText(), /4\.9 mm/);
      mark("paused-before-resize");
      await snap("paused");
      if (away) {
        // No virtual clock or heartbeat injection. Keep the already approved
        // editor idle, including after the grant dies, before touching it again.
        const pauseTime = performance.now();
        const v1 = writes[2].body.model_version_id;
        await observe({ visible: true, phase: "paused", jobs: 1, round: 1, feasible: null });
        await save("pause", { events, calls, v1, awayMinutes });
        await final.waitFor({ timeout: 16 * 60_000 });
        await page.locator("#mission-new").waitFor({ timeout: 8000 });
        assert.ok(performance.now() - pauseTime > 14 * 60_000);
        assert.equal(await view.getAttribute("data-editor-mode"), "failed");
        const expired = await frame.locator("[data-grant-expired]").innerText();
        assert.match(expired, /15 分钟授权已到期/);
        assert.equal(await page.locator("#mission-status").innerText(), expired);
        assert.equal(await page.locator("#mission-room").getAttribute("data-tone"), "failed");
        mark("expired-after-advice", { calls: calls.length, writes: writes.length });
        await observe({ visible: true, phase: "failed", jobs: 1, round: 1, feasible: null });
        await snap("expired");
        for (;;) {
          const elapsed = performance.now() - pauseTime;
          assert.deepEqual(errors, []);
          assert.equal(writes.length, 3);
          assert.equal(calls.length, 1);
          assert.equal(await frame.locator("[data-follow-pause],[data-follow-take]").count(), 0);
          assert.ok(await page.locator("#mission-save").isHidden());
          assert.equal(await bar.evaluate(() => window.__kyuubikiGui.state().selectedVersionId), v1);
          assert.match(await bar.locator("[data-live-beam]").innerText(), /h = 4 mm · Fy = -3 N/);
          mark("inactive", { elapsed, calls: calls.length, writes: writes.length, reads: reads.length });
          await save("idle", events);
          if (elapsed >= awayMinutes * 60_000) break;
          await page.waitForTimeout(Math.min(60_000, awayMinutes * 60_000 - elapsed));
        }
      }
    }
    if (hold) {
      const before = writes.length;
      if (scenario === "decision") {
        await frame.locator('[data-workbench-inspector-tab-target="status"]').click();
      } else if (scenario === "save") {
        await frame.locator("[data-follow-take]").click();
      }
      const load = frame.locator('[data-model-field="load_y"]');
      await load.click();
      await load.fill("-5");
      const released = away ? "failed" : "manual";
      await frame.locator('[data-editor-mode="' + released + '"]').waitFor();
      mark("edited", { before, forceN: -5 });
      const warning = bar.locator("[data-write-unconfirmed]");
      if (scenario === "save" || scenario === "solve") {
        assert.ok(await warning.isVisible());
        assert.equal(await warning.getAttribute("data-write-unconfirmed"), scenario);
        assert.match(await warning.innerText(), /未完成核对.*项目库或任务历史/);
        mark("unconfirmed", { kind: scenario });
      }
      allow.resolve();
      if (!takeover) await Promise.race([delivered.promise, new Promise((_, reject) =>
        AbortSignal.timeout(12000).addEventListener("abort", () => reject(Error("Receipt not released")), { once: true }))]);
      await page.waitForTimeout(1500);
      const live = await bar.evaluate(() => {
        const state = window.__kyuubikiGui.state();
        return { version: state.selectedVersionId, job: state.jobStatus, result: state.hasResult };
      });
      assert.equal(await load.inputValue(), "-5");
      assert.equal(live.result, false);
      assert.match(await bar.locator("[data-live-beam]").innerText(), /Fy = -5 N/);
      assert.equal(await bar.locator("[data-live-job], [data-verified-version]").count(), 0);
      assert.doesNotMatch(await bar.innerText(), /[−-]3 N|1\.8116/);
      if (scenario === "save") assert.ok(!live.version);
      if (scenario === "save" || scenario === "solve") {
        // A matching save receipt confirms the write. A job ID alone cannot confirm its result.
        if (scenario === "save") await warning.waitFor({ state: "detached", timeout: 5000 });
        else assert.equal(await warning.getAttribute("data-write-unconfirmed"), "solve");
        const kind = scenario === "save" ? "models" : "jobs";
        const inspect = async () => {
          const lookup = await page.request.get(api + "/api/v1/" + kind + "/" + heldId,
            { maxRedirects: 0, timeout: 5000 });
          assert.equal(lookup.status(), 200);
          return lookup.json();
        };
        const deadline = performance.now() + 15_000;
        let stored = await inspect();
        while (scenario === "solve" && !["completed", "failed", "cancelled"].includes(stored.job.status)
            && performance.now() < deadline) {
          await page.waitForTimeout(150);
          stored = await inspect();
        }
        const { model, job, result } = stored;
        if (scenario === "save") {
          assert.equal(model.model_id, heldId);
          compareInput(model.payload, 4, forceN);
        } else {
          assert.equal(job.job_id, heldId);
          assert.equal(job.model_version_id, writes[2].body.model_version_id);
          assert.equal(job.status, "completed");
          compareInput(result.input, 4, forceN);
          compareBeamResult(result, 4, forceN);
        }
        assert.equal(await load.inputValue(), "-5");
        assert.equal(await bar.locator("[data-live-job], [data-verified-version]").count(), 0);
        assert.equal(await warning.count(), scenario === "save" ? 0 : 1);
        mark("read-committed", { kind, id: heldId, original: forceN, draft: -5, unconfirmed: await warning.count() });
      }
      assert.equal(await frame.locator("[data-verified-version='2']").count(), 0);
      assert.ok(await page.locator("#mission-save").isHidden());
      assert.equal(writes.length, before);
      assert.equal(before, scenario === "save" ? 2 : 3);
      assert.equal(calls.length, scenario === "decision" ? 1 : 0);
      assert.deepEqual(errors, []);
      await snap("manual");
      console.log("manual intervention", scenario, before, live, "force -5 N");
      if (scenario === "decision") {
        const waitState = async test => {
          for (let i = 0; i < 100; ++i) {
            const state = await bar.evaluate(() => {
              const s = window.__kyuubikiGui.state();
              return { version: s.selectedVersionId, job: s.jobStatus, result: s.hasResult };
            });
            if (test(state)) return state;
            await page.waitForTimeout(100);
          }
          throw Error("Manual operation did not complete");
        };
        await frame.locator('[data-workbench-research-action="save"]').click();
        const panel = frame.locator('[data-workbench-research="save"]');
        await panel.locator('[data-workbench-immersive-save="save"]').click();
        const saved = await waitState(s => s.version && s.version !== live.version);
        await panel.locator("input").press("Escape");
        await panel.waitFor({ state: "detached" });
        await frame.locator('[data-workbench-research-action="run"]').click();
        const done = await waitState(s => s.result && s.job === "completed");
        assert.equal(done.version, saved.version);
        assert.equal(writes.length, 5);
        assert.equal(calls.length, 1);
        assert.equal(await view.getAttribute("data-editor-mode"), released);
        assert.equal(await frame.locator("[data-verified-version='2']").count(), 0);
        await frame.locator('[data-workbench-research-action="result"]').click();
        await frame.locator('[data-workbench-inspector-tab="result"]').waitFor();
        if (takeover) await page.waitForTimeout(1200);
        await snap("manual-solved");
        const rows = await checkStored(page.request, api, reads, writes, true);
        assert.equal(saved.version, rows[1].versionId);
        const output = bar.locator("[data-live-job]");
        assert.equal(await output.getAttribute("data-live-job"), rows[1].jobId);
        assert.match(await output.innerText(), /Uy = -3\.0193 mm · σ = 31\.25 MPa/);
        if (away) {
          assert.ok(await page.locator("#mission-save").isHidden());
          assert.equal(await page.locator("#mission-room").getAttribute("data-tone"), "failed");
          mark("manual-after-expiry", { writes: writes.length, calls: calls.length, jobId: rows[1].jobId });
          // The manual solve belongs to the operator, not to the expired grant.
          await observe({ visible: true, phase: "failed", jobs: 1, round: 1, feasible: null });
        }
        assert.deepEqual(errors, []);
        await save("manual-verified", rows);
        console.log("manual continuation", rows.map(r => [r.depth, r.force, r.tipMm, r.peakStressMPa]));
      }
      return;
    }
    if (scenario === "pause" || scenario === "take") {
      await frame.locator('[data-step="load"][data-phase="confirmed"]').waitFor();
      const load = frame.locator('[data-model-field="load_y"]');
      assert.equal(await load.inputValue(), "-3");
      if (scenario === "pause") {
        await frame.locator("[data-follow-pause]").click();
        await frame.locator('[data-paused="true"]').waitFor();
        await page.waitForTimeout(1550);
        assert.equal(writes.length, 1);
        await frame.locator("[data-follow-pause]").click();
      } else {
        await load.click();
        await load.fill("-5");
        await frame.locator('[data-editor-mode="manual"]').waitFor();
        await page.waitForTimeout(1450);
        assert.equal(await load.inputValue(), "-5");
        assert.equal(writes.length, 1);
        assert.equal(calls.length, 0);
        assert.deepEqual(errors, []);
        await snap("manual");
        console.log("direct edit took control without saving or submitting");
        return;
      }
    }
    if (scenario === "pause-advice") {
      const paused = { phase: "paused", visible: true, jobs: 1, round: 1, feasible: null };
      const timer = page.locator("#mission-clock");
      const status = page.locator("#mission-status");
      await Promise.race([blocked.promise, final.waitFor({ timeout: 30000 }).then(() => {
        throw Error("Editor stopped before a model decision");
      })]);
      await frame.locator("[data-follow-pause]").click();
      await status.filter({ hasText: "本步结束后暂停" }).waitFor();
      const started = await timer.innerText();
      assert.match(started, /^授权剩余 14:[0-5]\d$/);
      await observe(paused);
      // The normal 8s wait hint must not overwrite an operator's pause.
      await page.waitForTimeout(9100);
      assert.match(await status.innerText(), /本步结束后暂停/);
      assert.ok(await timer.innerText() < started);
      assert.equal(writes.length, 3);
      await snap("waiting");
      allow.resolve();
      await frame.locator('[data-step="decision"][data-paused="true"][data-phase="confirmed"]').waitFor();
      await status.filter({ hasText: "已暂停" }).waitFor();
      await page.waitForTimeout(1800);
      assert.equal(calls.length, 1);
      assert.equal(writes.length, 3);
      await observe(paused);
      await snap("answered");
      await frame.locator("[data-follow-pause]").click();
      await timer.filter({ hasText: /^0:\d\d$/ }).waitFor();
    }
    if (scenario === "background" || scenario === "pause-away") {
      const paused = scenario === "pause-away";
      const progress = paused ? { phase: "paused", jobs: 0, round: 0, feasible: null }
        : { phase: "done", jobs: 2, round: 1, feasible: true };
      await frame.locator('[data-step="load"][data-phase="confirmed"]').waitFor();
      const editor = await workbench.locator("#workbench-frame").elementHandle();
      if (paused) {
        await frame.locator("[data-follow-pause]").click();
        await frame.locator('[data-paused="true"]').waitFor();
      }
      await page.locator("#mission-hide").click();
      await page.locator("#hub-mission-open").waitFor();
      assert.ok(await page.locator("#assistant-model-name").isDisabled());
      if (paused) {
        await page.waitForTimeout(1900);
        assert.equal(writes.length, 1);
        assert.equal(calls.length, 0);
        await snap("hub");
        assert.match(await page.locator("#model-run-status").innerText(), /暂停/);
      } else {
        await page.locator('#mission-room[data-tone="done"]').waitFor({ state: "attached", timeout: 35_000 });
        await snap("hub");
      }
      await observe({ ...progress, visible: false });
      await page.locator("#hub-mission-open").click();
      assert.ok(await workbench.locator("#workbench-frame").evaluate((now, before) => now === before, editor));
      await observe({ ...progress, visible: true });
      if (paused) {
        await frame.locator('[data-step="load"][data-paused="true"]').waitFor();
        assert.ok(await page.locator("#mission-new").isHidden());
        assert.match(await page.locator("#mission-hide").innerText(), /保持暂停/);
        assert.match(await page.locator("#mission-clock").innerText(), /^授权剩余 14:[0-5]\d$/);
        assert.match(await page.locator("#mission-status").innerText(), /暂停/);
        await snap("returned");
        await frame.locator("[data-follow-pause]").click();
        await frame.locator('[data-paused="true"]').waitFor({ state: "detached" });
        await page.locator("#mission-hide").filter({ hasText: "继续运行" }).waitFor({ timeout: 2000 });
        assert.doesNotMatch(await page.locator("#mission-status").innerText(), /暂停/);
      }
    }
    // No action, script invocation, program injection or model change in the automated path.
    let prev;
    for (let n = 0; n < 640; ++n) {
      const key = await bar.getAttribute("data-index");
      if (key !== null && key !== prev && await bar.getAttribute("data-phase") === "confirmed") {
        prev = key;
        const step = await bar.getAttribute("data-step");
        mark("confirmed", { index: Number(key), step });
        await snap(key + "-" + step);
      }
      if (await final.count()) break;
      await page.waitForTimeout(215);
    }
    const mode = await view.getAttribute("data-editor-mode");
    mark("end", { mode });
    await snap("end");
    if (conflict) {
      await page.locator("#mission-new").waitFor();
      await conflict.check({ page, frame, mode, calls });
      assert.deepEqual(errors, []);
      return;
    }
    if (scenario === "reject") {
      assert.equal(mode, "failed");
      assert.match(await page.locator("#mission-status").textContent(), /depth_mm/);
      assert.equal(writes.length, 3);
      assert.equal(calls.length, 1);
      assert.deepEqual(errors, []);
      console.log("invalid depth stopped before the second version");
      return;
    }
    assert.equal(mode, "done");
    if (local) await observe({ visible: true, phase: "done", jobs: 2, round: 1, feasible: true });
    if (pauseAt) assert.ok(resumeReads > 0, "re-check head after a pause before writing");
    if (scenario === "cold") assert.equal(events.find(e => e.name === "editor-health")?.writes, 0);
    assert.equal(writes.length, 5);
    assert.equal(calls.length, 1);
    assert.equal(await frame.locator("[data-verified-version]").count(), 2);
    assert.equal(await frame.locator('[data-verified-version="2"]').getAttribute("data-passing"), "true");
    if (local) {
      assert.equal(calls[0].http, 200);
      assert.equal(calls[0].depth, lightest(forceN));
      assert.ok((await page.locator("#mission-usage").textContent()).includes(
        "↑ " + calls[0].input + " ↓ " + calls[0].output + " tokens"));
    }
    const rows = await checkStored(page.request, api, reads, writes, false, forceN);
    for (const [i, row] of rows.entries()) {
      const label = frame.locator('[data-verified-version="' + (i + 1) + '"]');
      assert.equal(await label.getAttribute("title"), row.workerId + " · " + row.jobId);
      assert.equal(await label.innerText(), "V" + (i + 1) + " · h = " + row.depth + " mm · Uy = " +
        row.tipMm.toFixed(4) + " mm · σ = " + row.peakStressMPa.toFixed(2) + " MPa");
    }
    await save(scenario + "-verified", rows);
    if (local || scenario === "fixture") {
      await checkExport(page, scenario, rows, calls);
      assert.equal(writes.length, 5);
      assert.equal(calls.length, 1);
      mark("documents-captured");
    }
    assert.deepEqual(errors, []);
    console.log({ scenario, mode, jobs: writes.filter(w => w.path.endsWith("/jobs")).length,
      calls, results: await frame.locator("[data-verified-version]").allTextContents() });
  } catch (e) {
    await snap("error").catch(() => {});
    console.log({ events: events.slice(-6), errors: errors.slice(0, 4), reads: reads.slice(-6),
      message: await page.locator("#mission-status").innerText().catch(() => null) });
    throw e;
  } finally {
    allow.resolve();
    const recording = page.video();
    await save(scenario, { events, writes, reads, calls, errors, forceN });
    await context.close();
    if (recording) {
      await recording.saveAs(path.join(out, scenario + ".webm"));
      await recording.delete();
    }
  }
}

await withStudyServices(async service => {
  const browser = await launchStudyBrowser();
  try {
    if (expiry) await trial(browser, service, "wall-expiry");
    else if (interruption) {
      const cases = process.argv.length > 3 ? process.argv.slice(3) : interruptions;
      const failures = [];
      for (const name of cases) {
        try { await trial(browser, service, name); }
        catch (error) { failures.push(error); }
      }
      if (failures.length) throw new AggregateError(failures, "One or more interruption cases failed");
    } else if (takeover) await trial(browser, service, "decision");
    else if (local) {
      const failed = [];
      for (const load of loads) {
        try { await trial(browser, service, "model-" + -load + "N", load); }
        catch (error) { failed.push(error); }
      }
      if (failed.length) throw new AggregateError(failed, "One or more approved beam cases failed");
    } else await trial(browser, service, "fixture");
  }
  finally { await browser.close(); }
});
