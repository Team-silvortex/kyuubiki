import assert from "node:assert/strict";
import test from "node:test";
import { startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";
import { pendingStep } from "./playwright-browser.shared.mjs";
import { initial, launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";

// A small, independent response oracle. The opt-in hub-research-live driver
// separately sends the same browser flow through the Rust proxy and two Agents.
function receipt(input, n) {
  const { nodes, elements } = input;
  const e = elements[1], moment = -nodes[2].load_y * 0.2;
  return {
    job: { project_id: input.project_id, job_id: "study-" + n, worker_id: "solver-" + n % 2,
      status: "completed", progress: 1, has_result: true },
    result: { input, nodes, elements, max_stress: moment / e.section_modulus,
      max_displacement: moment / (75 * e.youngs_modulus * e.moment_of_inertia) },
  };
}

test("Hub study: visible consent, isolated Workbench, grants, supervision and stops", { timeout: 180_000 }, async t => {
  const frontend = await startIsolatedWorkbenchUiRuntime({ frontendOnly: true });
  t.after(() => frontend.stop());
  const browser = await launchStudyBrowser();
  t.after(() => browser.close());
  await fetch(frontend.frontendUrl + "/research/beam");
  async function setup(ctx, { alter, savedJob, healthy = true, ...options } = {}) {
    const run = await missionBrowser(browser, { frontend: frontend.frontendUrl, ...options,
      async intercept({ url, req, route, submissions }) {
        if (url.pathname === "/api/health") {
          await route.fulfill({ json: { service: "kyuubiki-orchestrator", status: "ok",
            transport: { solver_agents: healthy ? ["local"] : [] } } });
          return true;
        }
        if (req.method() === "GET" && url.pathname.startsWith("/api/v1/jobs/")) {
          const n = Number(url.pathname.split("/").at(-1).replace("study-", ""));
          const data = receipt(submissions[n - 1], n);
          data.result.nodes = data.result.nodes.map((node, i) => ({ ...node, uy: i === 2 ? -data.result.max_displacement : 0 }));
          await savedJob?.(data);
          await route.fulfill({ json: data });
          return true;
        }
        if (req.method() === "POST") {
          const data = receipt(req.postDataJSON(), submissions.length);
          await alter?.(data, submissions.length);
          await route.fulfill({ json: data });
          return true;
        }
        return false;
      } });
    ctx.after(() => run.context.close());
    const { page, requests, submissions } = run;
    await run.open();
    assert.equal(await page.locator("#assistant-api-key").count(), 1);
    assert.equal(await page.locator("#mission-connection[open]").count(), 1);
    await run.start();
    assert.equal(requests.length + submissions.length, 0);
    assert.equal(await page.locator("#mission-room").getAttribute("data-tone"), "failed");
    return run;
  }
  async function terminal(run, phase) {
    await run.page.locator("#mission-new").waitFor({ timeout: 35_000 });
    assert.equal(await run.page.locator("#mission-room").getAttribute("data-tone"), phase,
      await run.page.locator("#mission-status").innerText());
    assert.deepEqual(run.errors, []);
    assert.doesNotMatch(await run.page.evaluate(() => JSON.stringify([localStorage, sessionStorage, window.__mockInvocations])),
      /test-session-only|private-test-response/);
  }
  for (const [mode, boot] of [["batch", "stopped"], ["follow", "running"]]) {
    await t.test("resume after consent expires during readiness: " + mode, async ctx => {
      const run = await setup(ctx, { boot });
      await run.configure();
      const { page } = run;
      await page.locator("#mission-" + mode).click();
      await page.evaluate(() => {
        const bridge = window.__TAURI__.core;
        const invoke = bridge.invoke, now = Date.now;
        bridge.invoke = async (command, payload) => {
          const result = await invoke(command, payload);
          if (command === "service_status") Date.now = () => now() + 901_000;
          return result;
        };
      });
      await run.start();
      await terminal(run, "failed");
      assert.match(await page.locator("#mission-status").innerText(), /15-minute approval expired/);
      assert.equal(await page.locator("#mission-stage iframe").count(), 0);
      assert.equal(run.windows.opened, 0);
      assert.equal(await page.evaluate(() => window.__studyBoot), boot);
      assert.equal(run.requests.length + run.submissions.length, 0);
    });
  }
  await t.test("setup does not contact a provider; cancelling consent cannot start a stopped stack", async ctx => {
    const run = await setup(ctx, { language: "zh", boot: "stopped", confirm: () => false });
    const { page, requests, submissions } = run;
    assert.equal(await page.locator("#assistant-provider").inputValue(), "");
    assert.ok(await page.locator("#assistant-base-url").isHidden());
    assert.ok(await page.locator("#assistant-model-name").isHidden());
    await page.locator("#assistant-provider").selectOption("openai");
    await page.locator("#assistant-model-preset").selectOption("responses");
    await page.locator("#assistant-model-picker").selectOption("gpt-4.1-mini");
    assert.equal(await page.locator("#assistant-model-preset").inputValue(), "responses");
    assert.equal(await page.locator("#assistant-base-url").inputValue(), "https://api.openai.com/v1");
    await run.start();
    assert.ok(await page.locator("#assistant-api-key[aria-invalid=true]").isVisible());
    assert.equal(run.confirmations.length, 0);
    await page.locator("#assistant-api-key").fill("test-session-only");
    await page.locator("#assistant-provider").selectOption("custom");
    assert.equal(await page.locator("#assistant-api-key").inputValue(), "");
    await page.locator("#assistant-model-preset").selectOption("responses");
    await page.locator("#assistant-model-name").fill("test-model");
    await page.locator("#assistant-base-url").fill("https://model.example/v1/chat/completions");
    await run.start();
    assert.match(await page.locator("#mission-status").innerText(), /协议不一致/);
    assert.equal(await page.evaluate(() => document.activeElement.id), "assistant-base-url");
    assert.equal(run.confirmations.length, 0);
    await page.locator("#assistant-base-url").fill("https://model.example/v1/responses/");
    assert.match(await page.locator("#mission-provider").textContent(), /\/v1\/responses.*test-model/);
    assert.equal(await page.locator("#assistant-api-key").inputValue(), "");
    await run.start();
    assert.equal(run.confirmations.length, 1);
    assert.match(await page.locator("#mission-status").innerText(), /没有发送/);
    assert.equal(requests.length + submissions.length, 0);
    assert.deepEqual(run.errors, []);
    assert.equal(await page.evaluate(() => window.__mockInvocations.some(x => x.command === "guarded_mutation_action")), false);
  });
  const requestId = "req_0123456789abcdef0123456789abcdef";
  const missing = code => ({ status: 404, json: { error: { code, message: "private-test-response" } } });
  for (const [code, protocol, reply, hint, field, providerCode] of [
    ["transport", "chat", { transportFailure: true }, /无法确认是否送达/, "base-url"],
    ["http", "responses", { status: 403, requestId }, /HTTP 403.*Chat Completions/, "model-preset"],
    ["http", "chat", missing("model_not_found"), /HTTP 404.*model_not_found.*模型 ID/, "model-name", "model_not_found"],
    ["http", "chat", missing("route_not_found"), /HTTP 404.*route_not_found.*接口路径/, "base-url", "route_not_found"],
    ["http", "chat", missing("private-test-response"), /HTTP 404.*接口路径或模型不可用/, "base-url"],
    ["http", "chat", { status: 429, requestId: "private-test-response" }, /HTTP 429.*额度/, "model-name"],
    ["envelope", "chat", { status: 200, requestId }, /HTTP 200.*协议/, "model-preset"],
    ["proposal_json", "chat", { status: 200, body: JSON.stringify({
      choices: [{ message: { content: "private-test-response" } }],
    }) }, /HTTP 200.*JSON/, "model-name"],
    ["clearance", "chat", { ...initial, inside: { ...initial.inside, thickness_um: 4990 } }, /25 µm/, "model-name"],
    ["duplicate", "chat", { ...initial, control: initial.a }, /尺寸重复/, "model-name"],
  ]) await t.test("one sanitized diagnosis, no retry: " + [code, protocol, reply.status, providerCode].filter(Boolean).join(" "), async ctx => {
    const checkRoute = reply.status === 404;
    const run = await setup(ctx, { language: "zh", width: 1080, height: 760, openAISetup: checkRoute, advise: async () => reply });
    const { page, frame } = run;
    if (checkRoute) {
      await page.locator("#assistant-provider").selectOption("openai");
      await page.locator("#assistant-model-picker").selectOption("gpt-5");
      await page.locator("#assistant-api-key").fill("test-session-only");
      await page.locator("#mission-settings").click();
      await page.locator("#mission-rounds").selectOption("1");
    } else await run.configure(protocol);
    await page.locator("#mission-goal").fill("private-note");
    await run.start();
    await terminal(run, "failed");
    assert.match(await page.locator("#mission-status").innerText(), hint);
    await frame.locator('[data-mission-failure="' + code + '"]').waitFor();
    const projected = await page.evaluate(async () => {
      const controls = (await import("./app.js")).createHubLeselangSessionControls("study");
      return JSON.parse(controls.study_progress.read().value);
    });
    const failure = code === "transport" ? { code } : { code, status: reply.status ?? 200 };
    if (providerCode) {
      failure.providerCode = providerCode;
      assert.ok((await frame.locator("[data-mission-failure]").innerText()).includes(providerCode));
    }
    assert.deepEqual(projected, { visible: true, jobs: 0, round: 1, feasible: null, phase: "failed", failure });
    const visibleId = reply.requestId === requestId;
    assert.equal(await page.locator("#mission-request-id").isVisible(), visibleId);
    assert.equal(await page.locator("#mission-design").isVisible(), false);
    await page.locator("#mission-report").click();
    await page.locator("#mission-report:enabled").waitFor();
    const saved = await page.evaluate(() => window.__studySaves[0].content);
    const report = JSON.parse(saved);
    assert.deepEqual(report.modelFailure, { protocol, ...failure });
    if (providerCode) assert.ok(report.readout.notes[0].includes(providerCode));
    assert.equal(report.modelCalls[0].requestId, visibleId ? requestId : undefined);
    assert.equal(report.readout.title, await frame.locator("h1").innerText());
    assert.equal(report.progress.jobs, 0);
    assert.deepEqual(report.winners, []);
    assert.doesNotMatch(saved + await page.locator("#mission-room").innerText() + await frame.locator("body").innerText(),
      /private-test-response|test-session-only|private-note|Authorization/);
    await page.locator("#mission-new").click();
    const focus = checkRoute ? (field === "model-name" ? "model-picker" : "provider") : field;
    assert.equal(await page.evaluate(() => document.activeElement.id), "assistant-" + focus);
    assert.equal(await page.locator("#mission-goal").inputValue(), "private-note");
    assert.equal(await page.locator("#mission-request-id").textContent(), "");
    assert.equal(run.requests.length, 1);
    assert.equal(run.submissions.length, 0);
  });
  await t.test("Chat Completions-only setup shows the real route; failed refinement preserves checked jobs only", async ctx => {
    const run = await setup(ctx, { openAISetup: true, advise: async (n, _, body) => {
      assert.equal(body.model, "gpt-5");
      assert.equal(body.messages.length, 2);
      assert.equal(body.input, undefined);
      return n === 1 ? initial : { status: 503, requestId };
    } });
    const { page, frame } = run;
    await page.locator("#assistant-provider").selectOption("openai");
    assert.equal(await page.locator("#assistant-model-preset").inputValue(), "chat");
    assert.equal(await page.locator("#assistant-base-url").inputValue(), "https://api.openai.com/v1");
    assert.equal(await page.locator("#assistant-model-name").inputValue(), "");
    await page.locator("#assistant-model-picker").selectOption("gpt-5");
    await page.locator("#assistant-api-key").fill("test-session-only");
    assert.match(await page.locator("#mission-route").innerText(), /https:\/\/api.openai.com\/v1\/chat\/completions/);
    await page.locator("#mission-provider").click();
    assert.match(await page.locator("#mission-provider").innerText(), /OpenAI.*gpt-5/);
    assert.equal(run.requests.length, 0);
    await run.start();
    await terminal(run, "failed");
    assert.match(await page.locator("#mission-status").innerText(), /HTTP 503/);
    assert.match(await page.locator("#mission-usage").innerText(), /API × 2 · HTTP 503 .*tokens: \?/);
    await frame.locator('[data-mission-failure="http"]').waitFor();
    assert.equal(await frame.locator("[data-mission-jobs]").innerText(), "192");
    assert.ok(await page.locator("#mission-design").isHidden());
    await page.locator("#mission-report").click();
    const record = await page.evaluate(() => JSON.parse(window.__studySaves[0].content));
    assert.equal(record.progress.round, 2);
    assert.deepEqual(record.modelCalls.map(c => c.status), [200, 503]);
    assert.match(await page.locator("#mission-status").innerText(), /HTTP 503.*Report saved/);
    assert.ok(record.readout.notes.includes(await frame.locator("[data-mission-plan]").textContent()));
    assert.equal(record.batches.length, 1);
    assert.deepEqual(record.winners, []);
    assert.equal(run.requests.length, 2);
    assert.equal(run.submissions.length, 192);
  });
  const seeds = {
    a: initial.a, b: { width_um: 18000, thickness_um: 3750 },
    inside: { width_um: 18000, thickness_um: 4250 }, control: { width_um: 12839, thickness_um: 3100 },
  };
  for (const [name, decision, phase, failure] of [
    ["heavier follow-up", { probe: "reserve" }, "done"],
    ["wrong schema", { probe: "reserve", a: initial.a }, "failed", "proposal_shape"],
    ["unavailable choice", { probe: "not-offered" }, "failed", "decision"],
    ["oversized response", { probe: "x".repeat(257) }, "failed", "proposal_size"],
    ["provider unavailable", { status: 503, requestId }, "failed", "http"],
  ]) await t.test("compact review: " + name, async ctx => {
    const run = await setup(ctx, { width: 1080, height: 760, advise: async n => n === 1 ? seeds : decision });
    const { page, frame } = run;
    await run.configure();
    await page.locator("#mission-settings").click();
    await page.locator("#mission-rounds").selectOption("1");
    assert.ok(await page.locator("#mission-compact").isHidden());
    await page.locator("#mission-rounds").selectOption("2");
    await page.locator("#mission-bands").check();
    await page.locator("#mission-compact").check();
    await run.start();
    await terminal(run, phase);
    assert.equal(run.requests.length, 2);
    const review = run.requests[1];
    assert.deepEqual(review.grids.map(g => g.probe), ["boundary", "reserve"]);
    assert.equal(review.verified[0].tested, 16);
    assert.ok(Math.abs(review.verified[0].min_upper_mass_g - 34.906464) < 1e-9);
    assert.equal(review.grids.some(g => g.improves), false);
    await page.locator("#mission-report").click();
    await page.waitForFunction(() => window.__studySaves?.length === 1);
    const record = await page.evaluate(() => JSON.parse(window.__studySaves[0].content));
    assert.ok(record.compactReview && record.stratified);
    assert.equal(record.progress.jobs, run.submissions.length);
    assert.equal(record.batches[0].report.completed, 96);
    assert.deepEqual(record.batches[0].points, seeds);
    if (phase === "failed") {
      assert.equal(record.progress.reason, "proposal");
      assert.equal(record.modelCalls[1].status, decision.status ?? 200);
      const message = await page.locator("#mission-status").innerText();
      assert.equal(record.modelFailure.code, failure);
      assert.equal(record.readout.title, await frame.locator("h1[role=status]").textContent());
      assert.ok(message.includes(record.readout.title));
      assert.ok(message.includes(record.readout.notes[1]));
      if (failure === "http") {
        assert.match(message, /HTTP 503/);
        assert.doesNotMatch(message, /probe/);
      } else {
        assert.match(message, /probe/);
        assert.match(message, /finish/);
        assert.doesNotMatch(message, /width_um|thickness_um|4096|not-offered/);
        if (failure === "proposal_size") assert.match(message, /256/);
      }
      assert.equal(record.batches.length, 1);
      assert.deepEqual(record.winners, []);
      assert.equal(record.savedJob, undefined);
      assert.equal(run.submissions.length, 96);
      assert.equal(await frame.locator("[data-recommended], [data-mission-winner], [data-mission-sampling]").count(), 0);
      assert.ok(await page.locator("#mission-design").isHidden());
      return;
    }
    assert.equal(record.batches.length, 2);
    assert.equal(record.progress.reason, "budget");
    assert.equal(record.batches[1].probe, "reserve");
    assert.equal(record.winners[0].round, 1);
    assert.equal(run.submissions.length, 240);
    const sampling = await frame.locator("[data-mission-sampling]").innerText();
    assert.match(sampling, /width \(n=\d+\): .* mm · thickness \(n=\d+\): .* mm/);
    assert.ok(record.readout.notes[0].endsWith(sampling.trim()));
    assert.equal(await frame.locator("[data-mission-plan]").getAttribute("data-mission-plan"), "1");
    assert.equal(await frame.locator("[data-mission-winner] bdi").innerText(), "1 · " + record.winners[0].id);
    assert.equal(await frame.locator("tr[data-recommended] td:first-child").textContent(), "1 · " + record.winners[0].id);
    for (const [width, height] of [[1440, 900], [1280, 800], [1080, 760], [390, 760]]) {
      await page.setViewportSize({ width, height });
      const box = await frame.locator("[data-mission-readback]").evaluate(async receipt => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const panel = receipt.closest("main");
        const { top, bottom } = receipt.getBoundingClientRect();
        return { top, bottom, height: panel.clientHeight, spill: panel.scrollWidth - panel.clientWidth };
      });
      assert.ok(box.spill <= 1, "Study overflows at " + width + ": " + JSON.stringify(box));
      if (width >= 1080) assert.ok(box.top >= 0 && box.bottom <= box.height + 1,
        "Receipt clipped at " + width + ": " + JSON.stringify(box));
    }
    const plans = await frame.locator("[data-batch-plan]").allTextContents();
    assert.equal(plans[0], await frame.locator("[data-mission-plan]").textContent());
    assert.match(plans[1], /Target utilization 95%/);
    const summary = record.readout.notes.find(note => note.includes("≤ 95%"));
    assert.match(summary, /reserve grid tested/);
    assert.ok(summary.includes("36.735363 g (+1.828899 g)"));
    assert.ok((await frame.locator("p").allTextContents()).includes(summary));
    assert.ok(plans.every(p => record.readout.notes.includes(p)));
    assert.equal(await frame.locator('[data-mission-readback="verified"] code').innerText(), record.savedJob.jobId);
  });
  await t.test("after approval, returning to Hub keeps the same run; a new approval receives a new group", async ctx => {
    const gate = pendingStep();
    ctx.after(() => gate.resolve());
    const run = await setup(ctx, { boot: "stopped", width: 1080, height: 760,
      alter: (_, n) => n <= 4 ? gate.promise : undefined });
    const { page, frame } = run;
    await run.configure("ollama");
    await page.locator("#mission-goal").fill("Look near the deflection limit");
    await run.start();
    await frame.locator('[data-mission-phase="solving"]').waitFor();
    await page.locator("#mission-hide").click();
    const entry = page.locator('button[aria-controls="mission-room"]');
    await entry.waitFor();
    assert.equal(await entry.count(), 1);
    assert.equal(await entry.getAttribute("id"), "hub-mission-open");
    assert.equal(await page.locator("#model-run-strip button:visible").count(), 1);
    assert.ok(await page.locator("#model-run-strip [data-model-stop]").isVisible());
    assert.ok(await page.locator("#assistant-model-name").isDisabled());
    gate.resolve();
    await page.locator('#mission-room[data-tone="done"]').waitFor({ state: "attached", timeout: 35_000 });
    await entry.click();
    assert.ok(await page.locator("#model-run-strip").isHidden());
    await terminal(run, "done");
    assert.equal(run.submissions.length, 192);
    assert.equal(run.requests.length, 2);
    assert.equal(run.requests[1].goal, "Look near the deflection limit");
    assert.equal(run.requests[1].verified[0].length, 32);
    assert.equal(new Set(run.submissions.map(row => row.project_id)).size, 1);
    const group = run.submissions[0].project_id;
    const starts = await page.evaluate(() => window.__mockInvocations.filter(x => x.command === "guarded_mutation_action"));
    assert.deepEqual(starts.map(x => x.payload.payload.action), ["service_start"]);
    assert.match(await frame.locator("[data-mission-winner]").innerText(), /34\.906464/);
    assert.equal(await page.evaluate(() => window.__studySaves), undefined);
    for (const state of ["cancel", "fail", "save"]) {
      await page.evaluate(s => { window.__saveResult = s; }, state);
      await page.locator("#mission-report").click();
      await page.locator("#mission-report:enabled").waitFor();
      if (state !== "save") assert.equal(await page.evaluate(() => window.__studySaves), undefined);
      if (state === "fail") assert.match(await page.locator("#mission-status").innerText(), /Not saved/);
    }
    assert.match(await page.locator("#mission-status").innerText(), /Report saved/);
    assert.match(await page.locator("#mission-design").innerText(), /nominal/i);
    await page.locator("#mission-design").click();
    await page.locator("#mission-status").filter({ hasText: "-1 / -2 / -3 N" }).waitFor();
    const files = await page.evaluate(() => window.__studySaves);
    assert.deepEqual(files.map(x => x.kind), ["page", "design"]);
    const record = JSON.parse(files[0].content);
    assert.equal(record.jobGroup, group);
    assert.equal(record.readout.title, "Lightest passing design tested");
    assert.deepEqual(record.batches[0].points, initial);
    assert.equal(record.savedJob.forceN, -3.3);
    assert.equal(record.savedJob.tipMm, -record.winners[0].displacementMm);
    assert.equal(record.savedJob.stressMPa, record.winners[0].stressMPa);
    assert.deepEqual(run.reads.filter(path => path.includes("/jobs/")), ["/api/v1/jobs/" + record.savedJob.jobId]);
    assert.match(await frame.locator("[data-mission-plan]").innerText(), /12\.839 × 5/);
    assert.equal(await frame.locator('[data-mission-readback="verified"] code').innerText(), record.savedJob.jobId);
    assert.equal(JSON.parse(files[1].content).kind, "beam_1d");
    assert.equal(run.submissions.length, 192);
    await page.locator("#mission-new").click();
    assert.ok(await page.locator("#mission-report").isHidden());
    assert.ok(await page.locator("#mission-design").isHidden());
    await page.locator("#mission-settings").click();
    await page.locator("#mission-rounds").selectOption("1");
    run.requests.length = 0;
    run.submissions.length = 0;
    await run.start();
    await terminal(run, "done");
    assert.equal(run.requests.length, 1);
    assert.equal(run.submissions.length, 192);
    assert.notEqual(run.submissions[0].project_id, group);
    assert.equal(run.confirmations.length, 1);
  });
  await t.test("a mismatched automatic readback retains the batch, not a winner or exportable design", async ctx => {
    const run = await setup(ctx, { savedJob(data) { data.job.project_id = "another-run"; } });
    await run.configure();
    await run.page.locator("#mission-settings").click();
    await run.page.locator("#mission-rounds").selectOption("1");
    await run.start();
    await terminal(run, "failed");
    assert.equal(await run.frame.locator("[data-mission-winner]").count(), 0);
    assert.ok(await run.page.locator("#mission-design").isHidden());
    await run.page.locator("#mission-report").click();
    const record = await run.page.evaluate(() => JSON.parse(window.__studySaves[0].content));
    assert.equal(record.progress.reason, "mismatch");
    assert.equal(record.progress.jobs, 192);
    assert.equal(record.batches[0].report.completed, 192);
    assert.deepEqual(record.winners, []);
    assert.equal(record.savedJob, undefined);
    assert.equal(run.reads.filter(path => path.includes("/jobs/")).length, 1);
    assert.equal(run.requests.length, 1);
    assert.equal(run.submissions.length, 192);
  });
  await t.test("stop during the last read wins over a late correct job, without a new solve", async ctx => {
    const read = pendingStep(), gate = pendingStep();
    ctx.after(() => gate.resolve());
    const run = await setup(ctx, { savedJob: () => { read.resolve(); return gate.promise; } });
    await run.configure();
    await run.page.locator("#mission-settings").click();
    await run.page.locator("#mission-rounds").selectOption("1");
    await run.start();
    await run.frame.locator("h1").filter({ hasText: "Reading saved job" }).waitFor();
    await read.wait("saved job read");
    assert.ok(await run.page.locator("#mission-design").isHidden());
    await run.page.locator("#mission-stop").click();
    gate.resolve();
    await terminal(run, "stopped");
    assert.ok(await run.page.locator("#mission-design").isHidden());
    assert.equal(await run.frame.locator("[data-mission-winner]").count(), 0);
    assert.equal(run.requests.length, 1);
    assert.equal(run.submissions.length, 192);
    assert.equal(run.reads.filter(path => path.includes("/jobs/")).length, 1);
  });
  await t.test("reading a mismatched saved job cannot claim a match; a retry does not re-run the study", async ctx => {
    let reads = 0;
    const run = await setup(ctx, { savedJob(data) {
      if (++reads % 2 === 0) data.job.project_id = "different-group";
    } });
    await run.configure();
    await run.page.locator("#mission-settings").click();
    await run.page.locator("#mission-rounds").selectOption("1");
    await run.start();
    await terminal(run, "done");
    const before = run.reads.length;
    for (const expected of ["failed", "verified", "failed"]) {
      await run.frame.locator("[data-mission-verify]").click();
      await run.frame.locator('[data-mission-readback="' + expected + '"]').waitFor();
      const content = await run.frame.locator("[data-mission-readback]").innerText();
      if (expected === "failed") assert.doesNotMatch(content, /Saved job matches|study-\d+/);
      else assert.match(content, /Saved job matches.*study-\d+/);
    }
    assert.equal(reads, 4);
    assert.equal(new Set(run.reads.slice(before)).size, 1);
    assert.equal(run.reads.length, before + 3);
    assert.equal(run.requests.length, 1);
    assert.equal(run.submissions.length, 192);
    assert.deepEqual(run.errors, []);
  });
  await t.test("stop while admitted jobs drain submits no new jobs and does not rank a partial batch", async ctx => {
    const gate = pendingStep();
    ctx.after(() => gate.resolve());
    const admitted = pendingStep();
    const run = await setup(ctx, { alter: (_, n) => {
      if (n === 4) admitted.resolve();
      return gate.promise;
    } });
    await run.configure("responses");
    await run.start();
    await run.frame.locator('[data-mission-phase="solving"]').waitFor();
    await admitted.wait("four admitted jobs");
    await run.page.locator("#mission-stop").click();
    await run.frame.locator('[data-mission-phase="draining"]').waitFor();
    gate.resolve();
    await terminal(run, "stopped");
    assert.equal(run.requests.length, 1);
    assert.equal(run.submissions.length, 4);
    assert.ok(await run.page.locator("#mission-design").isHidden());
    await run.page.locator("#mission-report").click();
    const record = await run.page.evaluate(() => JSON.parse(window.__studySaves[0].content));
    assert.deepEqual(record.winners, []);
    assert.equal(record.progress.phase, "stopped");
    assert.equal(run.confirmations.length, 2);
    assert.equal(await run.frame.locator("[data-mission-winner]").count(), 0);
  });
  await t.test("stop at the model boundary discards late replies; ordinary Hub controls are restored", async ctx => {
    const gate = pendingStep();
    ctx.after(() => gate.resolve());
    const run = await setup(ctx, { advise: async () => { await gate.promise; return { finish: true }; } });
    await run.configure();
    await run.start();
    await run.frame.locator('[data-mission-phase="planning"]').waitFor();
    await run.page.locator("#mission-hide").click();
    await run.page.locator("#model-run-strip [data-model-stop]").click();
    gate.resolve();
    await run.page.locator("#hub-mission-open").click();
    await terminal(run, "stopped");
    assert.equal(run.submissions.length, 0);
    await run.page.locator("#mission-hide").click();
    await run.page.locator("#model-control-open").click();
    await run.page.locator("#assistant-llm-panel #assistant-model-name").waitFor();
    assert.ok(await run.page.locator("#assistant-model-name").isEnabled());
  });
  for (const view of ["services", "updates"]) {
    await t.test("service recovery only accepts the requested Installer destination: " + view, async ctx => {
      const run = await setup(ctx, { boot: "blocked", servicesView: view });
      const { page } = run;
      await run.configure();
      await page.locator("#mission-goal").fill("Keep this request");
      await page.locator("#mission-settings").click();
      await page.locator("#mission-rounds").selectOption("2");
      await run.start();
      await terminal(run, "failed");
      assert.equal(await page.evaluate(() => window.__installerVisits), undefined);
      await page.locator("#mission-services").click();
      const pattern = view === "services" ? /Services opened/ : /Could not confirm/;
      await page.locator("#mission-status").filter({ hasText: pattern }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.__installerVisits), [{ view: "services" }]);
      await page.locator("#mission-new").click();
      assert.equal(await page.locator("#mission-goal").inputValue(), "Keep this request");
      assert.equal(await page.locator("#mission-rounds").inputValue(), "2");
      assert.equal(await page.locator("#mission-stage iframe").count(), 0);
      assert.equal(run.requests.length + run.submissions.length, 0);
      assert.deepEqual(run.errors, []);
    });
  }
  await t.test("lost editor during a pending model turn revokes the port, not another run", async ctx => {
    const reply = pendingStep(), sent = pendingStep();
    ctx.after(() => reply.resolve());
    const run = await setup(ctx, { advise: async () => { sent.resolve(); await reply.promise; return { finish: true }; } });
    // Exercise a late IPC attachment without relying on a scheduling delay.
    run.windows.beforeAttach = async editor => {
      await editor.waitForLoadState("load");
      assert.equal(await editor.evaluate(() => document.readyState), "complete");
    };
    await run.configure();
    await run.start();
    await sent.wait("first model request");
    assert.equal(run.windows.opened, 1);
    // Reassigning a URL with #desktopCheckpoint can stay in the same document.
    const editor = await (await run.workbench.locator("#workbench-frame").elementHandle()).contentFrame();
    assert.ok(editor);
    const original = editor.url();
    await editor.evaluate(() => window.location.reload());
    await editor.waitForFunction(() => performance.getEntriesByType("navigation")[0]?.type === "reload");
    assert.equal(editor.url(), original);
    await terminal(run, "failed");
    reply.resolve();
    assert.equal(run.requests.length, 1);
    assert.equal(run.windows.opened, 1);
    assert.equal(run.submissions.length, 0);
    assert.match(await run.page.locator("#mission-status").innerText(), /Workbench unavailable/);
    assert.equal(await run.page.locator("#mission-stage iframe").count(), 0);
    assert.ok(await run.page.locator("#mission-report").isHidden());
  });
  for (const [why, opts, expected] of [
    ["runtime incomplete", { boot: "blocked" }, /Installer/],
    ["no solver", { healthy: false }, /Installer/],
    ["denied", { advise: async () => ({ status: 401 }) }, /denied/],
    ["wrong receipt", { alter: data => { data.job.project_id = "other"; } }, /unconfirmed/],
    ["mismatched physics", { alter: data => { data.result.max_stress *= 2; } }, /Verification failed/],
  ]) await t.test(why, async ctx => {
    const run = await setup(ctx, opts);
    await run.configure();
    await run.start();
    await terminal(run, "failed");
    assert.match(await run.page.locator("#mission-status").innerText(), expected);
    assert.ok(run.submissions.length <= (opts.alter ? 4 : 0));
    assert.equal(run.requests.length, opts.boot || opts.healthy === false ? 0 : 1);
    assert.equal(await run.page.locator("iframe").count(), 0);
    assert.equal(run.windows.opened, opts.boot ? 0 : 1);
    if (run.windows.opened) {
      assert.equal(await run.frame.locator("[data-mission-winner]").count(), 0);
    }
    if (why === "denied") {
      await run.page.locator("#mission-new").click();
      assert.equal(await run.page.locator("#mission-connection[open]").count(), 1);
      assert.equal(await run.page.evaluate(() => document.activeElement.id), "assistant-api-key");
      assert.equal(run.requests.length, 1);
    }
  });
});
