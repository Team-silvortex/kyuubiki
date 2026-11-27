import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { usingWorkbench, invoke, openWorkbench, installProjectWorkbenchTestHooks } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

installProjectWorkbenchTestHooks();
test("panel generator extends the same series once, stops at budget and distinguishes solver failure", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const submissions = [];
    let failAt = -1;
    await page.route("**/api/v1/fem/plane-quad-2d/jobs", async route => {
      const mesh = route.request().postDataJSON();
      submissions.push(mesh);
      return route.fulfill({ json: { job: { job_id: "grid-" + submissions.length, status: "queued", progress: 0 } } });
    });
    await page.route("**/api/v1/jobs/grid-*", async route => {
      const id = new URL(route.request().url()).pathname.split("/").at(-1);
      const index = Number(id.slice(5));
      const mesh = submissions[index - 1];
      const failed = index === failAt;
      return route.fulfill({ json: { job: { job_id: id, status: failed ? "failed" : "completed", progress: 1, message: failed ? "test solver failure" : "" },
        result: failed ? null : { nodes: mesh.nodes, elements: mesh.elements, max_displacement: [3e-6, 4e-6, 4.01e-6][(index - 1) % 3] } } });
    });
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "plane_quad_2d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "generate" }));
    const card = page.locator("[data-workbench-panel-convergence]");
    await card.locator("summary").click();
    await card.locator("select").selectOption("reference");
    const run = card.locator('[data-mesh-check-action="run"]');
    const refine = card.locator('[data-mesh-check-action="refine"]');
    await run.click();
    await card.getByRole("alert").waitFor();
    assert.match(await card.getByRole("alert").innerText(), /not stable|尚未稳定/);
    assert.equal(await card.locator("tbody tr").count(), 3);
    assert.deepEqual(submissions.map(m => m.nodes.length), [20, 63, 221]);
    assert.ok(submissions.every(m => !m.project_id && !m.model_version_id && m.nodes.filter(n => n.load_y !== 0).length === 4));
    assert.match(await refine.innerText(), /32 × 24/);
    await refine.click();
    await card.getByRole("alert").filter({ hasText: "64 × 48" }).waitFor();
    assert.equal(await refine.count(), 0);
    assert.deepEqual(await card.locator("tbody tr").evaluateAll(rows => rows.map(row => row.title)), ["grid-1", "grid-2", "grid-3", "grid-4"]);
    assert.deepEqual(submissions.map(m => m.nodes.length), [20, 63, 221, 825]);
    failAt = 6;
    await run.click();
    await card.getByText(/test solver failure/).waitFor();
    assert.equal(await card.locator("tbody tr").count(), 1);
    assert.equal(submissions.length, 6);
    assert.equal(await refine.count(), 0);
    failAt = 10;
    await run.click();
    await refine.click();
    await card.getByText(/test solver failure/).waitFor();
    assert.deepEqual(await card.locator("tbody tr").evaluateAll(rows => rows.map(row => row.title)), ["grid-7", "grid-8", "grid-9"]);
    assert.equal(await refine.count(), 0);
    await card.locator("select").selectOption("draft");
    assert.equal(await card.locator("tbody tr").count(), 0);
    assert.equal(submissions.length, 10);
    assert.deepEqual(library.writes, []);
  });
});

test("PWDT starts off-panel; a fenced language action refines once and the card shows the same jobs", { timeout: 120_000 }, async () => {
  await usingWorkbench(async (page, library) => {
    const jobs = new Map();
    const live = process.env.KYUUBIKI_PANEL_LOCAL_AGENT === "1";
    const root = process.env.KYUUBIKI_LESELANG_ROOT;
    await page.route("**/api/v1/fem/plane-quad-2d/jobs", async route => {
      const mesh = route.request().postDataJSON();
      assert.ok(!mesh.project_id && !mesh.model_version_id);
      const data = live ? await (await fetch("http://127.0.0.1:4000/api/v1/fem/plane-quad-2d/jobs", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mesh),
      })).json() : { job: { job_id: "auto-" + jobs.size, status: "queued", progress: 0 } };
      assert.ok(data.job.job_id);
      jobs.set(data.job.job_id, mesh);
      await route.fulfill({ json: data });
    });
    await page.route("**/api/v1/jobs/*", async route => {
      const id = new URL(route.request().url()).pathname.split("/").at(-1);
      const mesh = jobs.get(id);
      if (!mesh) return route.fallback();
      const data = live ? await (await fetch("http://127.0.0.1:4000/api/v1/jobs/" + encodeURIComponent(id))).json() :
        { job: { job_id: id, status: "completed", progress: 1 }, result: { nodes: mesh.nodes, elements: mesh.elements,
          max_displacement: [3.89e-6, 4.70e-6, 4.98e-6, 5.07e-6][Number(id.slice(5))] } };
      await route.fulfill({ json: data });
    });
    await openWorkbench(page);
    await invoke(page, "nav/setStudyKind", { studyKind: "plane_quad_2d" });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("library"));
    const snapshot = () => page.evaluate(() => JSON.parse(window.__kyuubikiBridge.state_json()).panelConvergence);
    const initial = await snapshot();
    const start = { contextId: initial.contextId, revision: initial.revision, source: "reference" };
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
      await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("system"));
      await page.locator('[data-workbench-system-surface-tab="settings"]').click();
      await page.locator('[data-workbench-system-settings-page="scripts"]').click();
      const source = await readFile(new URL("../../apps/frontend/examples/pwdt/check-panel.py", import.meta.url), "utf8");
      await page.locator("textarea.script-panel__editor").first().fill(source);
      await page.getByRole("button", { name: "Run script", exact: true }).click();
      await page.getByText(/panel-check unstable.*\[/).last().waitFor({ timeout: 65_000 });
    } else {
      const first = await page.evaluate(async payload => JSON.parse(await window.__kyuubikiBridge.invoke(
        "model/checkPanelMeshes", JSON.stringify(payload))), start);
      assert.equal(first.panelConvergence.status, "unstable");
    }
    assert.equal((await snapshot()).rows.length, 3);
    await assert.rejects(invoke(page, "model/checkPanelMeshes", start), /stale/);
    const s = await snapshot();
    const refine = { contextId: s.contextId, revision: s.revision, afterJobId: s.rows.at(-1).jobId };
    await assert.rejects(invoke(page, "model/refinePanelMesh", { ...refine, afterJobId: "another-job" }), /Cannot refine/);
    if (root) {
      const admit = await runPanelLese(page, root, "check-panel.lese");
      assert.equal(admit.clicks, 1);
      assert.ok(["running", "budget_exhausted"].includes(admit.value), admit.value);
    } else {
      await invoke(page, "model/refinePanelMesh", refine);
    }
    await page.waitForFunction(() => window.__kyuubikiGui.state().panelConvergence?.rows.length === 4 &&
      window.__kyuubikiGui.state().panelConvergence.status === "unstable");
    if (root) {
      assert.deepEqual(await runPanelLese(page, root, "observe-panel.lese"), { value: "budget_exhausted", clicks: 0 });
      assert.deepEqual(await runPanelLese(page, root, "check-panel.lese"), { value: "not_available", clicks: 0 });
    }
    await assert.rejects(invoke(page, "model/refinePanelMesh", refine), /stale/);
    const final = await snapshot();
    assert.equal(final.next.allowed, false);
    assert.deepEqual(final.rows.map(r => r.nodes), [20, 63, 221, 825]);
    assert.deepEqual(final.rows.map(r => r.jobId), [...jobs.keys()]);
    if (live) assert.ok(Math.abs(final.rows.at(-1).displacement - 5.074111285e-6) < 1e-12);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "generate" }));
    const card = page.locator("[data-workbench-panel-convergence]");
    await card.locator("summary").click();
    await card.getByRole("alert").filter({ hasText: "64 × 48" }).waitFor();
    assert.deepEqual(await card.locator("tbody tr").evaluateAll(rows => rows.map(r => r.title)), [...jobs.keys()]);
    await invoke(page, "nav/setStudyKind", { studyKind: "truss_2d" });
    assert.equal(await snapshot(), null);
    assert.deepEqual(library.writes, []);
  });
});
