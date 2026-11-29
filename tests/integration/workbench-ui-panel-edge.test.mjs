import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { usingWorkbench, invoke, openWorkbench, installProjectWorkbenchTestHooks, exportProject, importProject, runtime } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";

async function runPython(page, program, marker) {
  // Optional offline copy of the actual pinned distribution; do not stub the interpreter.
  const dist = process.env.KYUUBIKI_PANEL_PYODIDE_DIST;
  if (dist) {
    const { name, version } = JSON.parse(await readFile(path.join(dist, "package.json"), "utf8"));
    assert.equal(name, "pyodide");
    const types = { "pyodide.js": "application/javascript", "pyodide.asm.js": "application/javascript",
      "pyodide.asm.wasm": "application/wasm", "python_stdlib.zip": "application/zip", "pyodide-lock.json": "application/json" };
    for (const [file, contentType] of Object.entries(types)) {
      await page.route("https://cdn.jsdelivr.net/pyodide/v" + version + "/full/" + file, route =>
        route.fulfill({ path: path.join(dist, file), contentType, headers: { "access-control-allow-origin": "*" } }));
    }
  }
  await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("system"));
  await page.locator('[data-workbench-system-surface-tab="settings"]').click();
  await page.locator('[data-workbench-system-settings-page="scripts"]').click();
  const loader = page.getByRole("button", { name: "Load runtime", exact: true });
  const section = loader.locator("xpath=ancestor::section[1]");
  await loader.click();
  await section.locator(".status-chip--good, .status-chip--risk").first().waitFor({ timeout: 65_000 });
  assert.equal(await section.locator(".status-chip--risk").count(), 0,
    "WASM initialization: " + (await page.locator("pre.script-panel__output").allTextContents()).join("\n"));
  await page.locator("textarea.script-panel__editor").first().fill(await readFile(
    new URL("../../apps/frontend/examples/pwdt/" + program, import.meta.url), "utf8"));
  await section.getByRole("button", { name: "Run script", exact: true }).click();
  await section.locator(".status-chip--risk").or(page.locator("pre.script-panel__output").filter({ hasText: marker }))
    .first().waitFor({ timeout: 65_000 });
  assert.equal(await section.locator(".status-chip--risk").count(), 0, (await page.locator("pre.script-panel__output").allTextContents()).join("\n"));
}

installProjectWorkbenchTestHooks();
test("PWDT and Leselang save the declared edges, close the project and refine the reopened mesh", { timeout: 240_000 }, async t => {
  let submitted, peak, archive, editorPeak, oldEdgeToken;
  const meshes = [];
  const live = process.env.KYUUBIKI_PANEL_LOCAL_AGENT === "1";
  async function installJobs(page) {
    let jobId;
    await page.route("**/api/v1/fem/plane-quad-2d/jobs", async route => {
      submitted = route.request().postDataJSON();
      meshes.push(submitted);
      const { nodes, elements } = submitted;
      const data = live ? await (await fetch("http://127.0.0.1:4000/api/v1/fem/plane-quad-2d/jobs", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nodes, elements }),
      })).json() : { job: { job_id: "edge-case-" + meshes.length, status: "queued", progress: 0 } };
      jobId = data.job.job_id;
      await route.fulfill({ json: data });
    });
    await page.route("**/api/v1/jobs/*", async route => {
      if (!jobId || !route.request().url().endsWith("/" + jobId)) return route.fallback();
      const data = live ? await (await fetch("http://127.0.0.1:4000/api/v1/jobs/" + encodeURIComponent(jobId))).json() :
        { job: { job_id: jobId, status: "completed", progress: 1 }, result: {
          input: submitted, max_displacement: 1e-6, max_stress: 10,
          nodes: submitted.nodes.map((n,index) => ({ ...n, index, ux: 0, uy: -1e-6, displacement_magnitude: 1e-6 })),
          elements: submitted.elements.map((e,index) => ({ ...e, index, area: 0.001, strain_x: 0, strain_y: 0,
            gamma_xy: 0, stress_x: 10, stress_y: 0, tau_xy: 0, principal_stress_1: 10,
            principal_stress_2: 0, max_in_plane_shear: 5, von_mises: 10 })),
        } };
      peak = data.result?.max_displacement;
      await route.fulfill({ json: data });
    });
  }
  await usingWorkbench(async (page, library) => {
    await installJobs(page);
    await openWorkbench(page);
    const nodes = [0, 0.01, 0.04].flatMap((y,i) => [0, 0.1].map((x,j) => ({
      id: "p" + (2*i+j), x, y, fix_x: false, fix_y: false, load_x: 0, load_y: 0,
    })));
    const elements = [0, 2].map(i => ({ id: "q"+i, node_i: i, node_j: i+1, node_k: i+3, node_l: i+2,
      thickness: 0.001, youngs_modulus: 70e9, poisson_ratio: 0.3 }));
    await invoke(page, "state/replacePlaneModel", { study_kind: "plane_quad_2d", nodes, elements });
    const inspect = async edge => (await invoke(page, "model/inspectPanelEdge", { edge })).boundary;
    const right = await inspect("right");
    const load = { edge: "right", edgeToken: right.edgeToken, edit: { kind: "totalLoad", x: 0, y: -1 } };
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
      await runPython(page, "panel-edge-load.py", "verified-panel-edge:");
    } else await invoke(page, "model/applyPanelEdge", load);
    assert.equal((await inspect("right")).totalY, -1);
    await assert.rejects(invoke(page, "model/applyPanelEdge", load), /stale/);
    const fix = { edge: "left", edit: { kind: "supports", x: true, y: true } };
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const result = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "apply-panel-edge.lese", fix);
      assert.equal(result.clicks, 1);
      assert.equal(JSON.parse(result.value).fixedY, 3);
    } else await invoke(page, "model/applyPanelEdge", { ...fix, edgeToken: (await inspect("left")).edgeToken });
    assert.equal((await inspect("left")).fixedX, 3);
    await invoke(page, "history/undo");
    assert.equal((await inspect("left")).fixedX, 0);
    assert.equal((await inspect("right")).totalY, -1);
    await invoke(page, "history/redo");
    await invoke(page, "job/run");
    assert.ok(Number.isFinite(peak) && peak > 0);
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().hasResult), true);
    assert.deepEqual(submitted.nodes.map(n => [n.fix_x,n.fix_y,n.load_y]), [
      [true,true,0],[false,false,-0.125],[true,true,0],[false,false,-0.5],[true,true,0],[false,false,-0.375],
    ]);
    editorPeak = peak;
    oldEdgeToken = (await inspect("right")).edgeToken;
    await invoke(page, "model/saveAs", { name: "Declared nonuniform plate" });
    assert.deepEqual(library.models[0].payload.panel_edge_conditions.rules, [
      { edge: "right", edit: load.edit }, fix,
    ]);
    assert.deepEqual(library.versions[0].payload.panel_edge_conditions, library.models[0].payload.panel_edge_conditions);
    page.once("dialog", dialog => dialog.accept());
    const [file, outcome] = await Promise.all([page.waitForEvent("download"), invoke(page, "project/exportZip")]);
    assert.equal(outcome.partial, false);
    archive = await readFile(await file.path());
  });
  // Both browser context and model library are fresh. Only the exported .kyuubiki bytes cross this boundary.
  await usingWorkbench(async (page, library) => {
    await installJobs(page);
    await openWorkbench(page);
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("library"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ libraryTab: "projects" }));
    await page.locator('[data-workbench-library-project-page="exchange"]').click();
    await page.locator('[data-workbench-library-project-action="import"]').setInputFiles({
      name: "edited-panel.kyuubiki", mimeType: "application/zip", buffer: archive,
    });
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "plane_quad_2d");
    const writes = structuredClone(library.writes);
    const inspect = async edge => (await invoke(page, "model/inspectPanelEdge", { edge })).boundary;
    assert.notEqual((await inspect("right")).edgeToken, oldEdgeToken);
    assert.deepEqual((await inspect("right")).declarations, [{ kind: "totalLoad", x: 0, y: -1 }]);
    assert.deepEqual((await inspect("left")).declarations, [{ kind: "supports", x: true, y: true }]);
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
      await runPython(page, "inspect-reopened-panel.py", "verified-saved-edges:");
    }
    const observation = () => page.evaluate(() => window.__kyuubikiGui.state().panelConvergence);
    const stamp = await observation();
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const accepted = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "check-panel.lese", undefined, "editor");
      assert.equal(accepted.clicks, 1);
      await page.waitForFunction(() => ["unstable", "stable", "failed"].includes(window.__kyuubikiGui.state().panelConvergence.status));
    } else {
      await invoke(page, "model/checkPanelMeshes", { contextId: stamp.contextId, revision: stamp.revision, source: "editor" });
    }
    const series = await observation();
    assert.equal(series.source, "editor");
    assert.ok(["stable","unstable"].includes(series.status), series.error);
    assert.equal(series.rows[0].displacement, editorPeak);
    assert.deepEqual(meshes.map(m => m.nodes.length), [6, 6, 15, 45]);
    assert.ok(meshes.every(m => !Object.hasOwn(m, "panel_edge_conditions")));
    assert.deepEqual(meshes[1].elements, meshes[0].elements);
    for (const [i, row] of series.rows.entries()) {
      const input = meshes[i + 1];
      assert.ok(input.nodes.every(n => n.fix_x === (n.x === 0) && n.fix_y === (n.x === 0)));
      assert.ok(input.nodes.every(n => n.load_x === 0 && (n.x === 0.1 || n.load_y === 0)));
      assert.ok(Math.abs(input.nodes.reduce((v,n) => v + n.load_y, 0) + 1) < 1e-12);
      assert.equal(row.boundaries.find(b => b.edge === "left").fixedX, row.ny + 1);
      assert.equal(row.boundaries.find(b => b.edge === "right").totalY, -1);
    }
    if (live) t.diagnostic("Actual editor peak displacement (m), 1x2 / 2x4 / 4x8: " + series.rows.map(r => r.displacement).join(", "));
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "generate" }));
    const comparison = page.locator("[data-workbench-panel-convergence]");
    await comparison.locator(":scope > summary").click();
    assert.equal(await comparison.locator("select").inputValue(), "editor");
    await comparison.locator("details > summary").click();
    await comparison.getByRole("listitem").filter({ hasText: "Right:" }).filter({ hasText: "(0, -1) N" }).waitFor();
    const card = page.locator("[data-workbench-panel-edge]");
    await card.locator("summary").click();
    await card.getByRole("status").filter({ hasText: "(0, -1) N" }).waitFor();
    await card.getByLabel("Fy (N)").fill("-2");
    await card.getByRole("button").click();
    assert.notEqual((await observation()).contextId, stamp.contextId);
    assert.deepEqual((await observation()).rows, []);
    assert.equal((await inspect("right")).totalY, -2);
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().hasResult), false);
    assert.deepEqual(library.writes, writes);
  });
});

test("an invalid boundary attachment in a stored version is rejected before importing the project", async () => {
  await usingWorkbench(async (page, library) => {
    await openWorkbench(page);
    await invoke(page, "model/saveAs", { name: "Untouched workspace" });
    const bundle = await exportProject(page);
    bundle.model_versions[0].payload.panel_edge_conditions = { schema_version: "unsupported", rules: [] };
    const originalWrites = library.writes.length;
    await importProject(page, bundle);
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().message.includes("panel_edge_conditions"));
    assert.equal(runtime.state.projectMutations.length, 0);
    assert.equal(library.writes.length, originalWrites);
  });
});
