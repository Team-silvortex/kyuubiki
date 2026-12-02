import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { test } from "node:test";
import { usingWorkbench, invoke, openWorkbench, installProjectWorkbenchTestHooks, exportProject, importProject, runtime } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { checkMultiSpanMesh, multiSpanEdit, setMultipleIntervals } from "./workbench-panel-multi-span.shared.mjs";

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
test("solid face picking and scoped automation survive a .kyuubiki round trip without loading the seed", {timeout:180_000}, async t => {
  const inspect = async (page,side) => (await invoke(page,"model/inspectSolidFace",{side})).solid;
  const show = async page => {
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
    const card = page.locator("[data-solid-face-card]");
    await card.locator("summary").click();
    return card;
  };
  let archive, old;
  await usingWorkbench(async page => {
    await openWorkbench(page);
    const card = await show(page);
    await card.getByRole("combobox").selectOption("z_min");
    assert.equal(await card.locator('[data-solid-side="z_min"]').getAttribute("aria-pressed"),"true");
    await card.getByRole("button",{name:"Opposite view"}).click();
    assert.equal(await card.getByRole("combobox").inputValue(),"z_max");
    await card.locator('[data-solid-side="z_max"]').click();
    for (const [i,value] of [6,1,-2].entries()) await card.getByRole("spinbutton").nth(i).fill(String(value));
    await card.getByRole("button",{name:"Apply force",exact:true}).click();
    assert.deepEqual((await inspect(page,"z_max")).total_force_n,[6,1,-2]);
    await card.getByRole("spinbutton").first().fill("60");
    assert.ok(await card.getByRole("button",{name:"Submit solid workflow"}).isDisabled());
    assert.ok(await card.getByRole("combobox").isDisabled());
    await card.getByRole("button",{name:"Discard edit"}).click();
    assert.equal(await card.getByRole("spinbutton").first().inputValue(),"6");
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const r = await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"set-solid-face.lese",{side:"x_max",force:[2,-4,3]});
      assert.equal(r.clicks,1); assert.deepEqual(JSON.parse(r.value).total_force_n,[2,-4,3]);
    } else {
      const {faceToken} = await inspect(page,"x_max");
      await invoke(page,"model/setSolidFace",{side:"x_max",faceToken,total_force_n:[2,-4,3]});
    }
    old = await inspect(page,"x_max");
    page.once("dialog",d=>d.accept());
    const [download,receipt] = await Promise.all([page.waitForEvent("download"),invoke(page,"project/exportZip")]);
    assert.equal(receipt.partial,false); archive = await readFile(await download.path());
  });
  await usingWorkbench(async page => {
    await openWorkbench(page);
    assert.deepEqual((await inspect(page,"x_max")).faces,[]);
    await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("library"));
    await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({libraryTab:"projects"}));
    await page.locator('[data-workbench-library-project-page="exchange"]').click();
    await page.locator('[data-workbench-library-project-action="import"]').setInputFiles({
      name:"solid.kyuubiki",mimeType:"application/zip",buffer:archive});
    await page.waitForFunction(id=>{const p=window.__kyuubikiPwdt.state().selectedProjectId;return p && p!==id;},old.projectId);
    assert.deepEqual((await inspect(page,"x_max")).total_force_n,[2,-4,3]);
    await assert.rejects(invoke(page,"model/setSolidFace",{side:"x_max",faceToken:old.faceToken,total_force_n:null}),/stale/);
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") await runPython(page,"check-solid-faces.py","verified-solid-faces:");
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const r = await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"inspect-solid-face.lese",{side:"z_max"});
      assert.equal(r.clicks,0); assert.deepEqual(JSON.parse(r.value).total_force_n,[6,1,-2]);
    }
    const port = process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
    if (port) assert.ok(/^\d+$/.test(port) && +port > 0 && +port < 65536);
    const api = "http://127.0.0.1:" + port + "/api/v1";
    let posted, jobId, count=0, synthetic=false;
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      posted = route.request().postDataJSON();
      count++;
      if (port && !synthetic) {
        const res = await fetch(api+"/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(posted)});
        const json = await res.json();
        jobId = json.job?.job_id;
        await route.fulfill({status:res.status,json});
      } else {
        jobId = "solid-test-job-"+count;
        await route.fulfill({json:{job:{job_id:jobId,status:"queued"}}});
      }
    });
    const card = await show(page);
    await card.getByRole("button",{name:"Submit solid workflow"}).click();
    await card.getByRole("status").filter({hasText:/\S/}).waitFor();
    assert.ok(jobId && (await card.getByRole("status").innerText()).includes(jobId),await card.getByRole("status").innerText());
    assert.deepEqual(posted.graph.nodes.find(n=>n.id==="faces").config.faces,old.faces);
    assert.equal(posted.input_artifacts.seed.elements.length,6);
    assert.ok(posted.input_artifacts.seed.nodes.every(n=>!n.load_x && !n.load_y && !n.load_z));
    function checkNative(result, divisions) {
      assert.ok(result?.equilibrium);
      const near = (label,actual,expected) => expected.forEach((x,i)=>
        assert.ok(Math.abs(actual[i]-x)<1e-8,label+": "+actual+" != "+expected));
      const vector = (n,prefix) => ["x","y","z"].map(axis=>n[prefix+"_"+axis]);
      const reactions = new Map(result.nodes.map(n=>[n.id,vector(n,"reaction")]));
      const moment = force => result.input.nodes.reduce(([mx,my,mz],node)=>{
        const {x,y,z} = node, [fx,fy,fz] = force(node);
        return [mx+y*fz-z*fy,my+z*fx-x*fz,mz+x*fy-y*fx];
      },[0,0,0]);
      near("applied force",result.equilibrium.applied_force,[8,-3,1]);
      near("reaction force",result.equilibrium.reaction_force,[-8,3,-1]);
      const appliedMoment = moment(n=>vector(n,"load"));
      near("applied moment",appliedMoment,[1,-0.5,-11]);
      near("reaction moment",moment(n=>reactions.get(n.id)),[-1,0.5,11]);
      near("A",reactions.get("A"),[-8,-2.5,0.25]);
      near("B",reactions.get("B"),[0,5.5,-0.25]);
      near("C",reactions.get("C"),[0,0,-1]);
      const ridge=result.input.nodes.filter(n=>n.x===2 && n.z===0.5);
      assert.equal(ridge.length,divisions+1);
      for (const node of ridge) {
        const w=(node.y===0 ? 1 : node.y===1 ? 2 : 3)/(6*divisions**2);
        near("shared ridge "+node.id,vector(node,"load"),[8*w,-3*w,w]);
      }
    }
    if (port) {
      let body;
      const until = Date.now()+45_000;
      do {
        body = await (await fetch(api+"/jobs/"+encodeURIComponent(jobId))).json();
        if (["completed","failed","cancelled"].includes(body.job?.status)) break;
        await new Promise(resolve=>setTimeout(resolve,150));
      } while (Date.now()<until);
      assert.equal(body.job?.status,"completed",JSON.stringify(body.job));
      checkNative(body.result?.artifacts?.["output.result"],1);
    }
    let corrupt=false;
    const native=new Map();
    await page.route("**/api/v1/jobs/*",async route=>{
      if (!jobId || !route.request().url().endsWith("/"+jobId)) return route.fallback();
      if (corrupt) return route.fulfill({json:{job:{job_id:"wrong-job",status:"completed"}}});
      if (port && !synthetic) {
        const res=await fetch(api+"/jobs/"+encodeURIComponent(jobId));
        const json=await res.json();
        if (json.job?.status==="completed") native.set(jobId,json.result?.artifacts?.["output.result"]);
        return route.fulfill({status:res.status,json});
      }
      const seed=posted.input_artifacts.seed, d=!synthetic && seed.nodes.length===8 ? 0.5 : 1;
      return route.fulfill({json:{job:{job_id:jobId,status:"completed"},result:{artifacts:{"output.result":{
        max_displacement:d,elements:seed.elements,nodes:seed.nodes.map(({id})=>({id,displacement_magnitude:d}))}}}}});
    });
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") {
      await runPython(page,"check-solid-meshes.py","verified-solid-meshes:");
      await show(page);
    } else await card.getByRole("button",{name:"Check three mesh levels"}).click();
    const status=card.locator("[data-solid-check]:not([data-solid-check=running])");
    await status.waitFor({timeout:90_000});
    assert.equal(await status.getAttribute("data-solid-check"),"unstable",await status.innerText());
    const {check}=await invoke(page,"model/inspectSolidMeshes");
    assert.deepEqual(check.rows.map(r=>[r.nodes,r.elements]),[[8,6],[27,48],[125,384]]);
    assert.equal(count,4);
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const report=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"inspect-solid-meshes.lese",{side:"x_max"});
      assert.equal(report.clicks,0);assert.deepEqual(JSON.parse(report.value),check);
    }
    if (port) {
      check.rows.forEach((r,i)=>checkNative(native.get(r.jobId),2**i));
      t.diagnostic("Native mesh series (m): "+check.rows.map(r=>r.displacement.toExponential(8)).join(", "));
    }
    // Known identical fixture peaks exercise the positive decision independently of the physical case.
    synthetic=true;
    await card.getByRole("button",{name:"Check three mesh levels"}).click();
    await card.locator('[data-solid-check="stable"]').waitFor();
    await card.getByRole("spinbutton").first().fill("20");
    assert.equal(await card.locator("[data-solid-check]").count(),0);
    await card.getByRole("button",{name:"Discard edit"}).click();
    await card.locator('[data-solid-check="stable"]').waitFor();
    // A foreign receipt cannot produce a successful comparison or trigger the next dispatch.
    corrupt=true;
    await card.getByRole("button",{name:"Check three mesh levels"}).click();
    await card.locator('[data-solid-check="failed"]').waitFor();
    assert.match(await status.innerText(),/Mismatched solid job receipt/);
    assert.equal(count,8);
    const {faceToken}=await inspect(page,"x_max");
    await invoke(page,"model/setSolidFace",{side:"x_max",faceToken,total_force_n:null});
    assert.equal((await invoke(page,"model/inspectSolidMeshes")).check.status,"idle");
  });
});

function capturePanelJobs() {
  let submitted, peak;
  const meshes = [];
  const rpcPort = process.env.KYUUBIKI_PANEL_RPC_PORT;
  const service = process.env.KYUUBIKI_PANEL_LOCAL_AGENT === "1";
  assert.ok(!rpcPort || !service, "choose one live solver transport");
  const live = Boolean(rpcPort) || service;
  async function installJobs(page) {
    let jobId, rpcResult;
    await page.route("**/api/v1/fem/plane-quad-2d/jobs", async route => {
      submitted = route.request().postDataJSON();
      meshes.push(submitted);
      const { nodes, elements } = submitted;
      if (rpcPort) rpcResult = JSON.parse(execFileSync("python3", [
        fileURLToPath(new URL("./workbench-panel-solver-rpc.py", import.meta.url)), rpcPort,
      ], { input: JSON.stringify({ nodes, elements }), timeout: 30000, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" }));
      const data = service ? await (await fetch("http://127.0.0.1:4000/api/v1/fem/plane-quad-2d/jobs", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nodes, elements }),
      })).json() : { job: { job_id: "edge-case-" + meshes.length, status: "queued", progress: 0 } };
      jobId = data.job.job_id;
      await route.fulfill({ json: data });
    });
    await page.route("**/api/v1/jobs/*", async route => {
      if (!jobId || !route.request().url().endsWith("/" + jobId)) return route.fallback();
      const data = service ? await (await fetch("http://127.0.0.1:4000/api/v1/jobs/" + encodeURIComponent(jobId))).json() :
        { job: { job_id: jobId, status: "completed", progress: 1 }, result: rpcResult ?? {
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
  return { meshes, live, installJobs, get peak() { return peak; }, get submitted() { return submitted; } };
}
test("PWDT and Leselang save the declared edges, close the project and refine the reopened mesh", { timeout: 240_000 }, async t => {
  let archive, editorPeak, oldEdgeToken;
  const jobs = capturePanelJobs(), { meshes, live, installJobs } = jobs;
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
    const { peak, submitted } = jobs;
    assert.ok(Number.isFinite(peak) && peak > 0);
    assert.equal(await page.evaluate(() => window.__kyuubikiPwdt.state().hasResult), true);
    assert.deepEqual(submitted.nodes.map(n => [n.fix_x,n.fix_y,n.load_y]), [
      [true,true,0],[false,false,-0.125],[true,true,0],[false,false,-0.5],[true,true,0],[false,false,-0.375],
    ]);
    editorPeak = peak;
    oldEdgeToken = (await inspect("right")).edgeToken;
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "materials" }));
    await page.locator('[data-workbench-material-page="add"]').click();
    await page.locator('[data-workbench-material-control="add-custom"]').click();
    const edited = await inspect("right");
    assert.notEqual(edited.edgeToken, oldEdgeToken);
    assert.deepEqual(edited.declarations, [load.edit]);
    assert.deepEqual((await inspect("left")).declarations, [fix.edit]);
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
    if (series.status === "unstable" && series.next.allowed) {
      if (process.env.KYUUBIKI_LESELANG_ROOT) {
        assert.equal((await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "check-panel.lese")).clicks, 1);
        await page.waitForFunction(() => window.__kyuubikiGui.state().panelConvergence.status !== "running");
      } else await invoke(page, "model/refinePanelMesh", { contextId: series.contextId, revision: series.revision,
        afterJobId: series.rows.at(-1).jobId });
      const extended = await observation();
      assert.deepEqual(extended.rows.slice(0, 3), series.rows);
      assert.equal(extended.rows[3].nodes, 153);
      assert.equal(extended.rows[3].boundaries.find(b => b.edge === "right").totalY, -1);
      if (live) t.diagnostic("Fourth editor grid (8x16): " + extended.rows[3].displacement + " m, " + extended.status);
    }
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
    const checkEditor = async () => {
      const { contextId, revision } = await observation();
      return invoke(page, "model/checkPanelMeshes", { contextId, revision, source: "editor" });
    };
    // Losing an X support is a modeling error, not a failed Agent job.
    await invoke(page, "model/applyPanelEdge", { edge: "left", edgeToken: (await inspect("left")).edgeToken,
      edit: { kind: "supports", x: false, y: true } });
    const jobsBefore = meshes.length;
    await assert.rejects(checkEditor(), /translate in X/);
    const refused = await observation();
    assert.equal(refused.status, "failed");
    assert.equal(refused.supportIssue, "free_x");
    assert.deepEqual(refused.rows, []);
    assert.equal(meshes.length, jobsBefore);
    await comparison.getByRole("alert").filter({ hasText: /X restraint/ }).waitFor();
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      assert.deepEqual(await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "observe-panel-support.lese"),
        { value: "free_x", clicks: 0 });
    }
    await invoke(page, "history/undo");
    assert.equal((await observation()).supportIssue, null);
    await checkEditor();
    const repaired = await observation();
    assert.equal(meshes.length, jobsBefore + 3);
    assert.equal(repaired.rows.length, 3);
    assert.equal(repaired.rows[0].boundaries.find(b => b.edge === "right").totalY, -2);
    if (live) assert.ok(Math.abs(repaired.rows[0].displacement / editorPeak - 2) < 1e-9);
    assert.deepEqual(library.writes, writes);
  });
});

for (const loadCase of ["whole edge", "eccentric point and whole edge", "subcell interval", "two intervals forming a couple"]) test(
  "reopened pin and roller: three solved meshes with " + loadCase, { timeout: 180_000 }, async t => {
  const eccentric = loadCase === "eccentric point and whole edge", interval = loadCase === "subcell interval";
  const multi = loadCase === "two intervals forming a couple";
  const jobs = capturePanelJobs();
  let project;
  await usingWorkbench(async page => {
    await openWorkbench(page);
    const nodes = [0, 0.02].flatMap((y,j) => [-0.1, eccentric ? -0.07 : -0.04, 0.02].map((x,i) =>
      ({ id: "p" + (3*j+i), x, y, fix_x: false, fix_y: false, load_x: 0, load_y: 0 })));
    const elements = [0,1].map(i => ({ id: "q"+i, node_i: i, node_j: i+1, node_k: i+4, node_l: i+3,
      thickness: 0.001, youngs_modulus: 70e9, poisson_ratio: -0.22 }));
    await invoke(page, "state/replacePlaneModel", { study_kind: "plane_quad_2d", nodes, elements });
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "generate" }));
    const card = page.locator("[data-workbench-panel-edge]");
    await card.locator("summary").click();
    await card.getByLabel("Straight edge").selectOption("bottom");
    await card.getByLabel("Replace").selectOption("point");
    const apply = card.getByRole("button", {name: "Apply to this vertex"});
    await card.getByLabel("Vertex location").selectOption("custom");
    await card.getByLabel(/Coordinate \(m\)/).fill("0");
    assert.equal(await apply.isEnabled(), false);
    await card.getByLabel("Vertex location").selectOption("first");
    await apply.click();
    await card.getByRole("status").filter({ hasText: "p0" }).filter({ hasText: "1 / 1" }).waitFor();
    const roller = { edge: "bottom", edit: {kind: "pointSupport", atM: 0.02, x: false, y: true} };
    const inspect = async edge => (await invoke(page, "model/inspectPanelEdge", { edge })).boundary;
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const applied = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "apply-panel-edge.lese", roller);
      assert.deepEqual(JSON.parse(applied.value).point, { nodeId: "p2", xM: 0.02, yM: 0, fixedX: false, fixedY: true,
        loadX: 0, loadY: 0 });
    } else await invoke(page, "model/applyPanelEdge", { ...roller, edgeToken: (await inspect("bottom")).edgeToken });
    await invoke(page, "model/applyPanelEdge", { edge: "top", edgeToken: (await inspect("top")).edgeToken,
      edit: {kind: "totalLoad", x: 0, y: -1} });
    if (eccentric) {
      await card.getByLabel("Straight edge").selectOption("top");
      await card.getByLabel("Replace").selectOption("pointLoad");
      await card.getByLabel("Vertex location").selectOption("custom");
      await card.getByLabel(/Coordinate \(m\)/).fill("-0.07");
      await card.getByLabel("Fy (N)").fill("-4");
      await apply.click();
      await card.getByRole("status").filter({ hasText: "p4" }).filter({ hasText: "-4.5" }).waitFor();
      if (process.env.KYUUBIKI_LESELANG_ROOT) {
        const receipt = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "apply-panel-edge.lese",
          {edge: "top", edit: {kind: "pointLoad", atM: -0.07, x: 0, y: -4}});
        assert.equal(JSON.parse(receipt.value).changed, false);
      }
    }
    if (interval) {
      await card.getByLabel("Straight edge").selectOption("top");
      await card.getByLabel("Replace").selectOption("spanLoad");
      await card.getByLabel("From (m)").fill("-0.094");
      await card.getByLabel("To (m)").fill("-0.095");
      await card.getByLabel("Fy (N)").fill("-4");
      const setSpan = card.getByRole("button", {name: "Apply to this interval"});
      assert.equal(await setSpan.isEnabled(), false);
      await card.getByLabel("To (m)").fill("-0.082");
      await setSpan.click();
      await card.getByRole("status").filter({hasText: "[-0.094, -0.082]"}).waitFor();
      if (process.env.KYUUBIKI_LESELANG_ROOT) {
        const receipt = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "apply-panel-edge.lese",
          {edge: "top", edit: {kind: "spanLoad", fromM: -0.094, toM: -0.082, x: 0, y: -4}});
        assert.equal(JSON.parse(receipt.value).changed, false);
      }
    }
    if (multi) await setMultipleIntervals(page, card, invoke, inspect);
    await invoke(page, "model/saveAs", { name: "Pin and roller plate" });
    project = await exportProject(page);
    assert.equal(project.model_versions[0].payload.panel_edge_conditions.schema_version,
      "kyuubiki.panel-edge-conditions/" + (multi ? "v5" : interval ? "v4" : eccentric ? "v3" : "v2"));
  });
  await usingWorkbench(async page => {
    await jobs.installJobs(page);
    await openWorkbench(page);
    await importProject(page, project);
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "plane_quad_2d");
    if (multi && process.env.KYUUBIKI_LESELANG_ROOT) {
      const read = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "observe-panel-edge.lese", {edge:"top"});
      assert.equal(read.clicks, 0);
      assert.deepEqual(JSON.parse(read.value).declarations, [multiSpanEdit]);
    }
    const { contextId, revision } = await page.evaluate(() => window.__kyuubikiGui.state().panelConvergence);
    const { panelConvergence: series } = await invoke(page, "model/checkPanelMeshes", { contextId, revision, source: "editor" });
    assert.deepEqual(series.rows.map(r => r.nodes), [6,15,45]);
    assert.equal(jobs.meshes.length, 3);
    for (const mesh of jobs.meshes) {
      assert.deepEqual(mesh.nodes.filter(n => n.fix_x || n.fix_y).map(n => [n.x,n.y,n.fix_x,n.fix_y]),
        [[-0.1,0,true,true],[0.02,0,false,true]]);
      assert.ok(Math.abs(mesh.nodes.reduce((s,n) => s + n.load_y, 0) + (multi ? 0 : interval ? 4 : eccentric ? 5 : 1)) < 1e-12);
      if (multi) checkMultiSpanMesh(mesh);
      if (interval) {
        assert.ok(Math.abs(mesh.nodes.reduce((m,n) => m + (n.x + 0.1)*n.load_y, 0) + 0.048) < 1e-12);
        assert.ok(mesh.nodes.every(n => n.load_y === 0 || (n.y === 0.02 && n.x <= -0.04)));
      }
      if (eccentric) {
        const top = mesh.nodes.filter(n => n.y === 0.02).sort((a,b) => a.x - b.x);
        assert.equal(top.filter(n => n.x === -0.07).length, 1);
        top.forEach((n, i) => {
          const width = ((top[i+1] ?? n).x - (top[i-1] ?? n).x) / 2;
          assert.ok(Math.abs(n.load_y + width / 0.12 + (n.x === -0.07 ? 4 : 0)) < 1e-12);
        });
        assert.ok(Math.abs(mesh.nodes.reduce((m,n) => m + (n.x + 0.1)*n.load_y - n.y*n.load_x, 0) + 0.18) < 1e-12);
      }
      assert.ok(mesh.elements.every(e => e.poisson_ratio === -0.22));
      assert.equal(Object.hasOwn(mesh, "panel_edge_conditions"), false);
    }
    if (jobs.live) t.diagnostic("Pin/roller peak displacement (m): " + series.rows.map(r => r.displacement).join(", ") + "; " + series.status);
    for (const row of series.rows) {
      if (!row.forceBalance && !process.env.KYUUBIKI_PANEL_RPC_PORT) continue; // Legacy service or fixture.
      const b = row.forceBalance;
      assert.equal(b.supportCount, 2);
      for (const [i, p] of b.supports.entries()) {
        assert.deepEqual(p.atM, [i === 0 ? -0.1 : 0.02, 0]);
        assert.ok(Math.abs(p.reactionN[1] - (multi ? [2.4,-2.4][i] : interval ? [3.6, 0.4][i] : eccentric ? [3.5, 1.5][i] : 0.5)) < 1e-7);
        if (i === 1) assert.equal(p.reactionN[0], null);
      }
      assert.ok(Math.hypot(...b.residualN) < 1e-7 && Math.abs(b.residualMomentNm) < 1e-8);
    }
    const last = series.rows.at(-1);
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") await runPython(page,
      eccentric || interval || multi ? "check-eccentric-panel.py" : "inspect-pin-roller.py",
      last.forceBalance ? (eccentric || interval || multi ? "eccentric balance:" : "measured-pin-roller:") : "reactions not reported:");
    if (multi && process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
      for (const s of multiSpanEdit.spans) await page.locator("pre.script-panel__output").filter({
        hasText:[s.fromM,s.toM,s.y].map(v => v.toFixed(6)).join(", ")}).first().waitFor();
    }
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const report = await runPanelLese(page, process.env.KYUUBIKI_LESELANG_ROOT, "observe-panel-balance.lese");
      assert.equal(report.clicks, 0);
      assert.deepEqual(JSON.parse(report.value), { checkStatus: series.status, jobId: last.jobId,
        status: last.forceBalance ? "available" : "not_reported", balance: last.forceBalance });
    }
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({ modelTab: "tools", modelToolsPage: "generate" }));
    const card = page.locator("[data-workbench-panel-convergence]");
    await card.locator(":scope > summary").click();
    await card.locator("details > summary").click();
    await card.locator("[data-panel-force-balance]").filter({hasText: last.forceBalance ? "Supports shown: 2 / 2" : "did not report"}).waitFor();
    if (last.forceBalance) t.diagnostic("Latest support balance: " + JSON.stringify(last.forceBalance));
  });
});

test("adjacent top and right loads add once after reopen, on three solved meshes", {timeout:180_000}, async t => {
  const jobs = capturePanelJobs();
  const edits = {top:{kind:"totalLoad",x:2,y:-4},right:{kind:"totalLoad",x:6,y:-3}};
  let project;
  await usingWorkbench(async page => {
    await openWorkbench(page);
    const nodes = [0,0.02].flatMap((y,j) => [-0.1,-0.04,0.02].map((x,i) => ({
      id:"p"+(3*j+i), x,y, fix_x:false,fix_y:false,load_x:0,load_y:0 })));
    const elements = [0,1].map(i => ({id:"q"+i,node_i:i,node_j:i+1,node_k:i+4,node_l:i+3,
      thickness:0.001,youngs_modulus:70e9,poisson_ratio:0.22}));
    await invoke(page,"state/replacePlaneModel",{study_kind:"plane_quad_2d",nodes,elements});
    const set = async (edge,edit) => {
      const {boundary} = await invoke(page,"model/inspectPanelEdge",{edge});
      return invoke(page,"model/applyPanelEdge",{edge,edgeToken:boundary.edgeToken,edit});
    };
    await set("bottom",{kind:"pointSupport",atM:-0.1,x:true,y:true});
    await set("bottom",{kind:"pointSupport",atM:0.02,x:false,y:true});
    await set("top",edits.top);
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const r = await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"apply-panel-edge.lese",{edge:"right",edit:edits.right});
      assert.equal(JSON.parse(r.value).changed,true);
    } else await set("right",edits.right);
    await invoke(page,"model/saveAs",{name:"Adjacent loaded edges"});
    project = await exportProject(page);
    assert.equal(project.model_versions[0].payload.panel_edge_conditions.schema_version,"kyuubiki.panel-edge-conditions/v6");
  });
  await usingWorkbench(async page => {
    await jobs.installJobs(page); await openWorkbench(page); await importProject(page,project);
    await page.waitForFunction(() => window.__kyuubikiPwdt.state().studyKind === "plane_quad_2d");
    for (const edge of ["right","top"]) {
      const {boundary} = await invoke(page,"model/inspectPanelEdge",{edge,atM:0.02});
      assert.deepEqual([boundary.point.nodeId,boundary.point.loadX,boundary.point.loadY],["p5",3.5,-2.5]);
      if (process.env.KYUUBIKI_LESELANG_ROOT) {
        const r = await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"observe-panel-edge.lese",{edge});
        assert.equal(r.clicks,0); assert.deepEqual(JSON.parse(r.value).declarations,[edits[edge]]);
      }
    }
    const {contextId,revision} = await page.evaluate(() => window.__kyuubikiGui.state().panelConvergence);
    const {panelConvergence:series} = await invoke(page,"model/checkPanelMeshes",{contextId,revision,source:"editor"});
    assert.deepEqual(series.rows.map(r => r.nodes),[6,15,45]); assert.equal(jobs.meshes.length,3);
    const near = (a,b,tol=1e-10) => assert.ok(Math.abs(a-b)<tol, a+" vs "+b);
    for (const [i,{nodes}] of jobs.meshes.entries()) {
      const f = 2**i, shared = nodes.filter(n => n.x===0.02 && n.y===0.02);
      assert.equal(shared.length,1); near(shared[0].load_x,3.5/f); near(shared[0].load_y,-2.5/f);
      near(nodes.reduce((s,n) => s+n.load_x,0),8); near(nodes.reduce((s,n) => s+n.load_y,0),-7);
      near(nodes.reduce((m,n) => m+(n.x+0.1)*n.load_y-n.y*n.load_x,0),-0.7);
      const b = series.rows[i].forceBalance;
      if (!b && !process.env.KYUUBIKI_PANEL_RPC_PORT) continue;
      near(b.appliedMomentNm,-0.7); near(b.reactionMomentNm,0.7,1e-7);
      near(b.supports[0].reactionN[0],-8,1e-7); near(b.supports[0].reactionN[1],7/6,1e-7);
      near(b.supports[1].reactionN[1],35/6,1e-7);
    }
    const last = series.rows.at(-1);
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") await runPython(page,"check-adjacent-panel.py",
      last.forceBalance ? "adjacent balance:" : "reactions not reported:");
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const r = await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"observe-panel-balance.lese");
      assert.equal(r.clicks,0); assert.deepEqual(JSON.parse(r.value).balance,last.forceBalance);
    }
    if (jobs.live) t.diagnostic("Adjacent loads: "+series.status+"; "+JSON.stringify(last.forceBalance));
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
