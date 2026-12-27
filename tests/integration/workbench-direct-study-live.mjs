// Opt-in: node tests/integration/workbench-direct-study-live.mjs from the repo root.
// Built Workbench, native gateway, Orchestra, two disposable local Agents. No API provider.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import "../../apps/frontend/test/support/register-alias-loader.mjs";

const { WORKBENCH_STUDY_KINDS: kinds } = await import("../../apps/frontend/src/components/workbench/workbench-study-kind-controller.ts");
const output = path.join(ROOT, "outputs");
await mkdir(output, { recursive: true });
const folder = await mkdtemp(path.join(output, "study-routes-"));
console.log(path.relative(ROOT, folder));

async function invoke(page, action, payload = {}) {
  const reply = await page.evaluate(([a, p]) => window.__kyuubikiGui.invoke(a, p), [action, payload]);
  assert.ok(reply.ok && !reply.contextChanged, action);
  return reply;
}

async function fetchResult(url, init = {}) {
  const resp = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) });
  assert.equal(resp.status, 200);
  // The browser's JSON hop canonicalizes signed zero, unlike the raw gateway response.
  return JSON.parse(await resp.text(), (_, n) => Object.is(n, -0) ? 0 : n);
}

function compareAxial(input, result) {
  // An independent fixture check: FL/EA alone would not catch two wrong input conversions.
  assert.equal(input.youngs_modulus, 210e9);
  assert.ok(!("youngs_modulus_gpa" in input));
  const delta = input.tip_force * input.length / (input.area * input.youngs_modulus);
  assert.ok(Math.abs(result.tip_displacement / delta - 1) < 1e-10);
}

async function verify(page, service, submissions, projectId, kind) {
  const endpoint = "127.0.0.1:" + service.ports[0];
  await invoke(page, "settings/patch", { frontendRuntimeMode: "orchestrated_gui" });
  await page.waitForFunction(() => window.__kyuubikiGui.state().frontendRuntimeMode === "orchestrated_gui");
  // Switching the control path invalidates the previous library authority.
  await invoke(page, "runtime/refreshAll");
  assert.equal(await page.evaluate(() => window.__kyuubikiGui.state().selectedProjectId), projectId);
  await invoke(page, "nav/setStudyKind", { studyKind: kind });
  await page.waitForFunction(k => window.__kyuubikiGui.state().studyKind === k, kind);
  const { modelId } = await invoke(page, "model/saveAs", { name: "routes_" + kind });
  await page.waitForFunction(m => window.__kyuubikiGui.state().selectedModelId === m, modelId);
  const version = await page.evaluate(() => window.__kyuubikiGui.state().selectedVersionId);
  assert.ok(version);
  const job = await invoke(page, "job/run");
  assert.equal(job.status, "completed");
  const stored = await fetchResult(service.api + "/api/v1/jobs/" + encodeURIComponent(job.jobId));
  assert.deepEqual(
    [stored.job.project_id, stored.job.model_version_id, stored.job.status],
    [projectId, version, "completed"],
  );

  const selected = await invoke(page, "settings/patch", {
    frontendRuntimeMode: "direct_mesh_gui", directMeshEndpointsText: endpoint,
  });
  assert.equal(selected.frontendRuntimeMode, "direct_mesh_gui");
  await page.waitForFunction(() => window.__kyuubikiGui.state().frontendRuntimeMode === "direct_mesh_gui");
  const prev = submissions.length;
  const done = await invoke(page, "job/run");
  assert.equal(done.completion, "terminal");
  assert.ok(await page.evaluate(() => window.__kyuubikiGui.state().hasResult));
  assert.equal(submissions.length, prev + 1);
  const { input, execution_id, endpoints, expected_store_id, study_kind } = submissions[prev];
  assert.match(execution_id, /\S/);
  assert.match(expected_store_id, /\S/);
  assert.deepEqual(endpoints, [endpoint]);
  assert.equal(study_kind, kind);
  assert.ok(!("project_id" in input || "model_version_id" in input));
  assert.deepEqual((await invoke(page, "directExecution/pending", { endpoint })).handles, []);

  // Acknowledge is local to Workbench. Check the same receipt independently
  // at the original gateway without re-submitting or observing the UI cache.
  const { execution } = await fetchResult(service.frontend + "/api/direct-mesh/tasks/inspect", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ execution_id, endpoints, expected_store_id }),
  });
  assert.deepEqual(
    [execution.execution_id, execution.store_id, execution.status],
    [execution_id, expected_store_id, "completed"],
  );
  const direct = execution.response.result;
  if (kind === "axial_bar_1d") compareAxial(input, direct);
  assert.deepEqual(direct, stored.result);
  return { kind, projectId, modelId, version, jobId: job.jobId, execution_id, method: execution.method, result: direct };
}

async function withWorkbench(browser, services, run) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const errors = [], submissions = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (![services.frontend, services.api].includes(url.origin)) {
      errors.push("External request");
      return route.abort();
    }
    if (request.method() === "POST" && url.pathname === "/api/direct-mesh/tasks") {
      submissions.push(request.postDataJSON());
    }
    return route.continue();
  });
  try {
    await page.goto(services.frontend + "/?newProject=blank&desktopLanguage=en", {
      waitUntil: "networkidle", timeout: 30000,
    });
    await page.waitForFunction(() => {
      const state = window.__kyuubikiGui?.state();
      return state?.projectCatalogLoaded && state.protocolAgentCount === 2;
    });
    const result = await run(page, submissions);
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await page.close();
  }
}

async function verifyConflict(browser) {
  // Default agents have distinct clusters. A settings receipt must not claim
  // success if the runtime guard would immediately revert the requested route.
  return withStudyServices(s => withWorkbench(browser, s, async (page, submissions) => {
    const preferences = () => page.evaluate(() => {
      const { frontendRuntimeMode, language, theme } = window.__kyuubikiGui.state();
      return { frontendRuntimeMode, language, theme };
    });
    const before = await preferences();
    assert.equal(before.frontendRuntimeMode, "orchestrated_gui");
    await assert.rejects(invoke(page, "settings/patch", {
      frontendRuntimeMode: "direct_mesh_gui",
      directMeshEndpointsText: "127.0.0.1:" + s.ports[0],
      theme: before.theme === "linen" ? "marine" : "linen",
      language: before.language === "zh" ? "en" : "zh",
    }), /multi-cluster exposure/);
    assert.deepEqual(await preferences(), before);
    assert.equal(submissions.length, 0);
    const starts = (await s.observeAgents()).map(a => a.starts);
    assert.deepEqual(starts, [0, 0]);
    console.log("Cross-cluster switch rejected, preferences unchanged, starts", starts);
    return { reason: "multi-cluster exposure", preferences: before, starts };
  }), { requiredSolver: "solve_bar_1d" });
}

async function verifyAll(browser) {
  return withStudyServices(s => withWorkbench(browser, s, async (page, submissions) => {
    const records = [];
    const { projectId } = await invoke(page, "project/create", { name: "Compare submissions" });
    await page.waitForFunction(id => window.__kyuubikiGui.state().selectedProjectId === id, projectId);
    for (const kind of kinds) {
      const result = await verify(page, s, submissions, projectId, kind);
      records.push(result);
      console.log(kind, result.jobId, result.execution_id);
    }
    const starts = (await s.observeAgents()).map(a => a.starts);
    assert.ok(starts.every(n => n > 0));
    assert.equal(starts[0] + starts[1], 2 * kinds.length);
    for (const field of ["jobId", "execution_id"]) {
      assert.equal(new Set(records.map(r => r[field])).size, kinds.length);
    }
    return { starts, records };
  }), { directStudy: true, requiredSolver: "solve_bar_1d" });
}

const browser = await launchStudyBrowser();
try {
  const refused = await verifyConflict(browser);
  const { starts, records } = await verifyAll(browser);
  await writeFile(path.join(folder, "verified.json"), JSON.stringify({ refused, starts, records }, null, 2));
  console.log(records.length, "matched, starts", starts);
} finally {
  await browser.close();
}
