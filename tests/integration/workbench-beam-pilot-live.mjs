// Explicit local acceptance driver. Not included in CI. No credential in the browser.
// The caller owns a fresh Orchestra, two Agents and a one-shot loopback model adapter.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { launchIntegrationBrowser } from "./playwright-browser.shared.mjs";
import { chromium, startIsolatedWorkbenchUiRuntime } from "./workbench-ui-isolated.shared.mjs";
import { invoke } from "./workbench-ui-project-fixture.shared.mjs";
import { verifyReceipts } from "./workbench-beam-design-live.shared.mjs";
import { openPilot, verifyProposalRequest } from "./workbench-beam-pilot.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

const [web, provider, model, out, native, mode] = process.argv.slice(2);
const interrupt = mode === "--interrupt";
assert.ok(!mode || (interrupt && native && model === "offline-control"));
const root = process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root && out && !process.env.KYUUBIKI_MODEL_API_KEY_FILE);
const ports = native ? [web, provider, native] : [web, provider];
for (const port of ports) {
  assert.match(port, /^[1-9]\d{3,4}$/);
  assert.ok(+port >= 1025 && +port <= 65535 && ![3000,4000,5001,5002].includes(+port));
}
assert.equal(new Set(ports).size, ports.length);
assert.ok(["gpt-6.1-sol","offline-control"].includes(model));
const api = "http://127.0.0.1:" + web;
const endpoint = "http://127.0.0.1:" + provider + "/v1";
const start = performance.now();
const elapsed = () => Math.round(performance.now() - start);
const events = [];
function note(phase, fields = {}) {
  events.push({ ms:elapsed(), phase, ...fields });
  if (phase !== "solving") console.log(JSON.stringify(events.at(-1)));
}
const save = (name, obj) => writeFile(path.join(out, name), JSON.stringify(obj, null, 2) + "\n", {flag:"wx", mode:0o600});
await mkdir(out, {mode:0o700});
const version = await describeLeselang(root);
await save("lese.json", version);
const runtime = native ? null : await startIsolatedWorkbenchUiRuntime({frontendOnly:true});
const home = runtime?.frontendUrl ?? "http://127.0.0.1:" + native;
const proposalUrl = native ? home + "/api/assistant/request" : endpoint + "/chat/completions";
console.log("WORKBENCH_READY " + home);
let browser, page;
const capture = name => page.screenshot({path:path.join(out,name + ".png"), timeout:10000});
try {
  browser = await launchIntegrationBrowser(chromium);
  const context = await browser.newContext({viewport:{width:1552,height:1000},serviceWorkers:"block"});
  const hmr = new URL("/_next/webpack-hmr", home);
  hmr.protocol = "ws:";
  await context.routeWebSocket(url => url.origin === hmr.origin && url.pathname === hmr.pathname, () => {});
  page = await context.newPage();
  page.setDefaultTimeout(18000);
  let calls = 0, admitted = false;
  const submissions = [], errors = [];
  page.on("pageerror", err => errors.push(err.name));
  page.on("response", res => {
    if (res.url() === proposalUrl && res.request().method() === "POST")
      note("model-response", {http:res.status()});
  });
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === proposalUrl) {
      if (!admitted) return route.abort();
      if (req.method() === "OPTIONS") return route.continue();
      if (++calls !== 1) return route.abort();
      await verifyProposalRequest(req,model,native ? endpoint : undefined);
      note("model-request", { model, transport:native ? "native" : "browser" });
      return route.continue();
    }
    if (url.origin !== home) return route.abort();
    if (url.pathname === "/api/health" || url.pathname.startsWith("/api/v1/")) {
      if (req.method() === "POST" && url.pathname === "/api/v1/fem/beam-1d/jobs") {
        if (!admitted || calls !== 1 || submissions.length >= 192) return route.abort();
        submissions.push({ms:elapsed(), input:req.postDataJSON()});
      }
      if (native) return route.continue();
      const response = await route.fetch({url:api + url.pathname + url.search, maxRedirects:0});
      await route.fulfill({response});
      return;
    }
    return route.continue();
  });
  await page.goto(home + "?kyuubikiApiBaseUrl=" + encodeURIComponent(home), {waitUntil:"networkidle",timeout:60000});
  await page.waitForFunction(() => window.__kyuubikiPwdt?.state().projectCatalogLoaded);
  const {projectId} = await invoke(page,"project/create",{name:"Beam trial"});
  assert.ok(projectId);
  await page.waitForFunction(id => window.__kyuubikiPwdt.state().selectedProjectId === id, projectId);
  await openPilot(page,endpoint,model);
  const control = page.locator("[data-pilot-start]");
  await control.scrollIntoViewIfNeeded();
  assert.equal(submissions.length + calls, 0);
  await capture("01-consent");
  await page.evaluate(() => {
    window.__pilotInputs = [];
    for (const name of ["pointerdown", "keydown", "click", "wheel"]) {
      document.addEventListener(name, event => {
        if (event.isTrusted) window.__pilotInputs.push(name);
      }, true);
    }
  });
  note("consent", { interrupt });
  admitted = true;
  await control.click();
  // Only the separate offline recovery check injects Stop and Resume.
  let modelFrame = false, slowFrame = false, solveFrame = false, runId, partial;
  let lastCompleted = -1, lastStatus;
  const deadline = elapsed() + 235000;
  for (;;) {
    const state = await page.evaluate(() => {
      const batch = window.__kyuubikiPwdt.state().beamDesignBatch;
      return { batch, error:document.querySelector("[data-design-editor] [role=alert]")?.textContent,
        pending:!!document.querySelector("[data-pilot-waiting]"),
        seconds:parseInt(document.querySelector("[data-pilot-waiting] [role=timer]")?.textContent ?? "0",10) };
    });
    if (state.error) throw new Error(state.error);
    if (state.pending && !modelFrame) {
      modelFrame = true;
      await capture("02-waiting");
    }
    if (state.pending && !slowFrame && state.seconds >= 60) {
      slowFrame = true;
      note("waiting",{seconds:state.seconds});
      await capture("02-still-waiting");
    }
    const b = state.batch;
    if (b?.runId) {
      runId ??= b.runId;
      assert.equal(runId,b.runId);
      assert.ok(b.completed >= lastCompleted);
      if (b.completed !== lastCompleted || b.status !== lastStatus) {
        note("solving",{status:b.status, completed:b.completed, total:b.total, active:b.active});
        lastCompleted = b.completed; lastStatus = b.status;
      }
      if (!solveFrame && b.completed > 0 && b.completed < b.total) {
        solveFrame = true;
        await capture("03-solving");
      }
      if (interrupt && !partial && b.status === "running" && b.completed >= 9) {
        const prior = runId;
        await page.locator("[data-design-stop]").click();
        const resume = page.locator("[data-design-resume]");
        await resume.waitFor();
        partial = (await invoke(page, "state/beamDesignReport", {runId:prior})).report;
        assert.equal(partial.status, "stopped");
        assert.equal(partial.outcome, "incomplete");
        assert.deepEqual(partial.lightestIds, []);
        assert.ok(partial.completed >= 9 && partial.completed < partial.total);
        assert.equal(submissions.length, partial.completed);
        assert.equal(await page.locator("[data-design-best]").count(), 0);
        await save("partial.json", partial);
        note("stopped", { runId:prior, completed:partial.completed, submissions:submissions.length });
        await capture("03-stopped");
        await resume.click();
        await page.waitForFunction(id => window.__kyuubikiPwdt.state().beamDesignBatch.resumedFrom === id, prior);
        runId = (await page.evaluate(() => window.__kyuubikiPwdt.state().beamDesignBatch)).runId;
        assert.ok(runId && runId !== prior);
        note("resumed", { runId, prior });
        continue;
      }
      if (b.status === "completed") break;
      assert.notEqual(b.status,"failed");
      assert.notEqual(b.status,"stopped");
    }
    assert.ok(elapsed() < deadline,"one-shot trial timed out");
    await page.waitForTimeout(100);
  }
  admitted = false;
  await page.locator("[data-design-robust-count]").waitFor();
  note("completed",{ runId, jobs:submissions.length, calls });
  await capture("04-result");
  const inputs = await page.evaluate(() => window.__pilotInputs);
  const click = ["pointerdown","click"];
  assert.deepEqual(inputs, interrupt ? [...click,...click,...click] : click);
  const {report} = await invoke(page, "state/beamDesignReport", {runId});
  if (interrupt) {
    assert.equal(report.resumedFrom, partial.runId);
    assert.deepEqual(report.plan, partial.plan);
    const done = obj => obj.designs.flatMap(d => d.results.filter(r => r.jobId));
    assert.equal(done(partial).length, partial.completed);
    assert.deepEqual(done(report).slice(0, partial.completed), done(partial));
  }
  await save("report.json",report);
  await save("submitted.json",submissions);
  assert.equal(calls,1);
  assert.equal(report.status,"completed");
  assert.equal(submissions.length,report.total);
  assert.equal(report.total,report.completed);
  assert.equal(report.editor.projectId,projectId);
  const controls = await page.evaluateHandle(runId => window.__kyuubikiLoadCaseLeseControls({
    scope:"design",action:"observe",runId,
  }),runId);
  const read = await runPanelLese(page,root,"observe-load-cases.lese",null,undefined,controls)
    .finally(() => controls.dispose());
  assert.equal(read.clicks,0);
  const observation = JSON.parse(read.value);
  await save("observed.json",observation);
  for (const key of ["runId","resumedFrom","status","maxParallel","completed","total"]) {
    assert.equal(observation[key], report[key], key);
  }
  assert.equal(observation.active, 0);
  assert.equal(observation.designs, report.designs.length);
  for (const key of ["outcome","feasibleCount","nominalFeasibleCount","lightestIds","objective"]) {
    assert.deepEqual(observation.selection[key], report[key], key);
  }
  const inherited = partial?.completed ?? 0;
  assert.deepEqual(observation.selection.lineage, {
    runs: partial ? 2 : 1, inherited,
    counts: { ...(partial && { [partial.runId]:inherited }), [runId]:report.completed - inherited },
  });
  assert.deepEqual(observation.selection.uncertainty, report.plan.uncertainty);
  const first = report.designs.find(d => d.id === report.lightestIds[0]);
  if (first) {
    const winner = observation.selection.first;
    for (const key of ["id","massG","widthMm","thicknessMm","material","peakDisplacement","peakStress","margins"]) {
      assert.deepEqual(winner[key], first[key], key);
    }
    assert.equal(winner.maxMassG, first.envelope.maxMassG);
  } else assert.equal(observation.selection.first ?? null, null);
  const visible = page.locator("[data-design-best]");
  if (report.lightestIds.length) assert.equal(await visible.getAttribute("data-design-best"), report.lightestIds[0]);
  else await page.locator("[data-design-none]").waitFor();
  const seen = new Set(), receipts = [];
  await verifyReceipts(page,api,projectId,report,seen,true,r => receipts.push(r));
  assert.equal(seen.size,submissions.length);
  await save("receipts.json",receipts);
  const counts = {};
  for (const {workerId} of receipts) counts[workerId] = (counts[workerId] ?? 0) + 1;
  assert.deepEqual(errors,[]);
  const visibleCounts = await page.locator("[data-pilot-receipts] bdi").evaluateAll(nodes =>
    Object.fromEntries(nodes.map(n => [n.title, Number(n.nextElementSibling.textContent)])));
  assert.deepEqual(visibleCounts,counts);
  note("checked",{ inputs, clicksByLese:read.clicks, workerJobs:counts, feasible:report.feasibleCount,
    total:report.designs.length, lightest:report.lightestIds });
} catch (error) {
  if (page) await capture("failure").catch(() => {});
  note("failed",{reason:error.name});
  throw error;
} finally {
  try { await browser?.close(); } finally { await runtime?.stop(); await save("events.json", events); }
}
