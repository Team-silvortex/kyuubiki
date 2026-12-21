import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { verifyHubLibraryHandoff } from "./hub-lab-handoff.shared.mjs";
import { pendingStep } from "./playwright-browser.shared.mjs";

async function catalogProject(file) {
  if (!file) return { project_id: "fixture-six-case-project", label: "Fixture only", job_count: 6, result_count: 6 };
  const bytes = await readFile(file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),
    "a9fb44d4012de1ae4fbb047a88d4cb8212bf3bf7db9e38ba1e76bf7f0da44ea4", "expected the sealed 3.8.4 RC1 input");
  const { project, jobs, results } = JSON.parse(bytes);
  assert.equal(project.project_id, "pilot-beam-1795778445877596000");
  assert.deepEqual(jobs.map(row => row.simulation_case_id).sort(), ["T3-F1", "T3-F2", "T3-F3", "T4-F1", "T4-F2", "T4-F3"]);
  assert.equal(new Set(jobs.map(row => row.job_id)).size, 6);
  assert.deepEqual(jobs.map(row => row.job_id).sort(), results.map(row => row.job_id).sort());
  return { project_id: project.project_id, label: project.name, job_count: jobs.length, result_count: results.length };
}

export async function verifyLeselangProjectLookup(page, observe, projectFile) {
  const pilot = await catalogProject(projectFile);
  const check = async expected => {
    const { report, trace } = await observe(pilot.project_id);
    assert.deepEqual(report.result, { type: "string", value: expected });
    assert.ok(trace.some(row => row.op === "gui.observe" && row.target === "project_lookup" && row.value.value === expected));
    assert.ok(trace.every(row => ["gui.list", "gui.find", "gui.observe"].includes(row.op)));
  };
  const list = page.locator("#workload-library-list");
  const url = new URL("/test-projects-catalog", page.url()).href;
  const sync = async () => {
    await page.locator('[aria-controls="library-task-intake"]').click();
    await page.locator("#workload-catalog-url").fill(url);
    await page.locator("#library-action-sync-remote").click();
    await page.locator('[aria-controls="library-task-browse"]').click();
  };
  const waitPhase = phase => page.waitForFunction(value =>
    document.getElementById("workload-library-list").dataset.loadState === value, phase, { timeout: 5000 });
  const catalog = workloads => ({ schema_version: "kyuubiki.workload-catalog/v1", workloads });
  const other = { ...pilot, project_id: "same-name-different-project" };
  await page.route(url, route => route.fulfill({ json: catalog([other]) }));
  await sync();
  await list.getByText(pilot.label, { exact: true }).waitFor();
  await check("not_found");
  await page.unroute(url);

  const request = pendingStep();
  await page.route(url, route => { request.resolve(route); });
  await sync();
  const pending = await request.promise;
  try {
    await waitPhase("loading");
    assert.equal(await list.getAttribute("aria-busy"), "true");
    await check("loading");
  } finally {
    await pending.fulfill({ status: 503, body: "unavailable" });
  }
  await waitPhase("load_failed");
  assert.equal(await list.getAttribute("aria-busy"), "false");
  await check("load_failed");
  await list.getByText("project " + other.project_id, { exact: true }).waitFor();
  assert.ok(await list.getByText(/could not load the workload library/i).isVisible());
  await page.unroute(url);

  await page.route(url, route => route.fulfill({ json: catalog([pilot]) }));
  await sync();
  await list.getByText("project " + pilot.project_id, { exact: true }).waitFor();
  await check("found");
  // The exact-ID lookup covers the managed index, not just its filtered visible cards.
  await page.locator("#workload-library-search").fill("definitely-not-a-match");
  await list.locator(".hub-history-item__summary").first().waitFor({ state: "hidden" });
  await check("found");
  await page.locator("#library-search-clear").click();
  // Damage only this isolated preview's saved index; reads must not "repair" it to [].
  const storageKey = "kyuubiki.hub.workloads.v1";
  const saved = await page.evaluate(key => {
    const good = localStorage.getItem(key);
    localStorage.setItem(key, "{truncated");
    return good;
  }, storageKey);
  try {
    await page.locator("#library-filter-all").click();
    await waitPhase("load_failed");
    await check("load_failed");
    assert.equal(await list.locator(".hub-history-item").count(), 0);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), "{truncated");
  } finally {
    await page.evaluate(({ key, saved }) => localStorage.setItem(key, saved), { key: storageKey, saved });
  }
  await page.locator("#library-filter-all").click();
  await waitPhase("ready");
  await check("found");
  await page.locator("#projects-tab-bundles").click();
  await check("not_in_library");
  await page.locator("#projects-tab-library").click();
  await verifyHubLibraryHandoff(page, pilot, process.env.KYUUBIKI_PILOT_HANDOFF_ARCHIVE);
}
