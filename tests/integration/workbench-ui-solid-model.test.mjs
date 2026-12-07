import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { usingWorkbench, invoke, openWorkbench, installProjectWorkbenchTestHooks, importProject, exportProject } from "./workbench-ui-project-fixture.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { checkSolidShear } from "./workbench-panel-solid-shear.shared.mjs";
import { checkSolidBending } from "./workbench-panel-solid-bending.shared.mjs";
import { runPython } from "./workbench-pwdt-script.shared.mjs";
import { verifySolidPresentations } from "./workbench-solid-presentation.shared.mjs";
import { verifyQuadraticPresentations } from "./workbench-solid-quadratic-presentation.shared.mjs";
import { verifyLeseSolidStudy } from "./workbench-solid-leselang.shared.mjs";
import { verifySolidEditConflict } from "./workbench-solid-edit-conflict.shared.mjs";
import { checkNativeExports, directionalJobs, downloadPlan, openSolidExport } from "./workbench-solid-export.shared.mjs";

installProjectWorkbenchTestHooks();
test("face pressure retains Pa across GUI, scoped automation, project reopen and refinement", {timeout:300_000}, async t=>{
  let bundle;
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
    const card=page.locator("[data-solid-face-card]");
    if (await card.getAttribute("open")===null) await card.locator(":scope > summary").click();
    await card.getByLabel("Load type").selectOption("pressure");
    await card.getByRole("spinbutton",{name:"Normal pressure (Pa)"}).fill("700");
    await card.getByRole("button",{name:"Apply pressure"}).click();
    const read=async(side)=>(await invoke(page,"model/inspectSolidFace",{side})).solid;
    const axial=await read("x_max");
    assert.equal(axial.pressure_pa,700);
    assert.deepEqual(axial.total_force_n,[-350,0,0]);
    const side="z_min",before=await read(side);
    await assert.rejects(invoke(page,"model/setSolidFace",{side,faceToken:before.faceToken,pressure_pa:-12,total_force_n:[0,0,-24]}),/invalid edit/);
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const reply=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"set-solid-face.lese",{side,edit:{pressure_pa:-12}});
      assert.equal(reply.clicks,1); assert.equal(JSON.parse(reply.value).pressure_pa,-12);
    } else await invoke(page,"model/setSolidFace",{side,faceToken:before.faceToken,pressure_pa:-12});
    assert.deepEqual((await read(side)).total_force_n,[0,0,-24]);
    bundle=await exportProject(page);
    assert.deepEqual(bundle.solid_face_case.faces,[{side:"x_max",pressure_pa:700},{side,pressure_pa:-12}]);
  });
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    await importProject(page,bundle);
    const {solid}=await invoke(page,"model/inspectSolidFace",{side:"x_max"});
    assert.deepEqual(solid.faces,bundle.solid_face_case.faces);
    const {plan}=await invoke(page,"model/prepareSolidModelingJobs",{side:solid.side,faceToken:solid.faceToken});
    assert.deepEqual(plan.jobs.map(j=>j.input_artifacts.seed.nodes.length),[8,27,125]);
    for (const j of plan.jobs) assert.deepEqual(j.graph.nodes.find(n=>n.operator_id==="bridge.solid_tetra_face_loads").config.faces,solid.faces);
    const rotation={axis:"z",angleDegrees:30};
    const prepare=face=>invoke(page,"model/prepareSolidModelingJobs",{side:face.side,faceToken:face.faceToken,rotation});
    await assert.rejects(prepare(solid),/fully clamped/);
    const exportPanel=await openSolidExport(page);
    const axis=exportPanel.getByLabel("Rotation axis");
    assert.ok(await axis.isDisabled());
    const fixed=(await invoke(page,"model/setSolidSupport",{side:solid.side,faceToken:solid.faceToken,support:"clamp_x_min"})).solid;
    await assert.rejects(prepare(solid),/stale/);
    const original=(await invoke(page,"model/prepareSolidModelingJobs",{side:fixed.side,faceToken:fixed.faceToken})).plan;
    const originalPath=await downloadPlan(page,exportPanel,"solid-refinement-jobs.json",original);
    const grant={side:fixed.side,faceToken:fixed.faceToken};
    await assert.rejects(invoke(page,"model/prepareSolidModelingJobs",{...grant,elementOrder:"P9"}),/P1 or P2/);
    const order=exportPanel.getByLabel("Element order");
    assert.equal(await order.inputValue(),"P1");
    await order.selectOption("P2");
    if (process.env.KYUUBIKI_SOLID_ORDER_SCREENSHOT)
      await exportPanel.screenshot({path:process.env.KYUUBIKI_SOLID_ORDER_SCREENSHOT});
    const p2=(await invoke(page,"model/prepareSolidModelingJobs",{...grant,elementOrder:"P2"})).plan;
    const p2Path=await downloadPlan(page,exportPanel,"solid-refinement-p2-jobs.json",p2);
    await order.selectOption("P1");
    await axis.selectOption("z");
    const angle=exportPanel.getByLabel("Angle (degrees)");
    await angle.fill("");
    assert.ok(await exportPanel.getByRole("button",{name:/Export 3 jobs/}).isDisabled());
    await angle.fill("30");
    const rotated=(await prepare(fixed)).plan;
    const rotatedPath=await downloadPlan(page,exportPanel,"solid-refinement-z-30deg.json",rotated);
    const directions=await directionalJobs(page,{side:fixed.side,faceToken:fixed.faceToken},original.jobs[1]);
    if (process.env.KYUUBIKI_SOLID_NATIVE_EXPORT==="1" || process.env.KYUUBIKI_SOLID_REFERENCE_PYTHON)
      await checkNativeExports(t,originalPath,rotatedPath,directions,p2Path);
    for (const [i,job] of rotated.jobs.entries()) {
      const [axial,bottom]=job.graph.nodes.find(n=>n.operator_id==="bridge.solid_tetra_face_loads").config.faces;
      assert.equal(axial.pressure_pa,700);
      const [nx,ny,nz]=axial.side.outward_normal;
      assert.ok(Math.abs(nx-Math.sqrt(3)/2)<1e-12 && Math.abs(ny-0.5)<1e-12 && nz===0);
      assert.deepEqual(bottom,{side:{outward_normal:[0,0,-1],tolerance_m:1e-10},pressure_pa:-12});
      const nodes=job.input_artifacts.seed.nodes, tip=nodes.find(n=>n.id==="B");
      assert.ok(Math.abs(tip.x-Math.sqrt(3))<1e-12 && Math.abs(tip.y-1)<1e-12);
      assert.equal(nodes.filter(n=>n.fix_x && n.fix_y && n.fix_z).length,[4,9,25][i]);
    }
    const exported=await exportProject(page);
    assert.deepEqual(exported.solid_face_case,{...bundle.solid_face_case,support:"clamp_x_min"});
  });
});
test("solid draft survives automation and navigation until the operator applies or discards it",
  {timeout:90_000},verifySolidEditConflict);
test("durable three-grid study survives a closed Workbench and cannot reuse its old result", {
  timeout:180_000,
},verifyLeseSolidStudy);
test("durable Tet10 project recovers its archived order, loads and three results without resubmission",
  {timeout:180_000},t=>verifyLeseSolidStudy(t,false,true));
test("durable directional cantilever survives close and reopen with one admission",
  {timeout:180_000},t=>verifyLeseSolidStudy(t,true));
test("reopened z_max clamp drives the exported grids and the support comparison", {timeout:180_000}, async t=>{
  const inspect=async page=>(await invoke(page,"model/inspectSolidFace",{side:"z_min"})).solid;
  let bundle;
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const r=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"set-solid-support.lese",
        {side:"z_min",edit:{support:"clamp_z_max"}});
      assert.equal(JSON.parse(r.value).support,"clamp_z_max");
    } else {
      await invoke(page,"model/setSolidSupport",{side:"z_min",faceToken:(await inspect(page)).faceToken,support:"clamp_z_max"});
    }
    const fixed=(await invoke(page,"model/inspectSolidFace",{side:"z_max"})).solid;
    const load=async (side,faceToken,total_force_n)=>invoke(page,"model/setSolidFace",{side,faceToken,total_force_n});
    const fixedLoad=(await load("z_max",fixed.faceToken,[0,0,1])).solid;
    await assert.rejects(invoke(page,"model/checkSolidMeshes",{side:"z_max",faceToken:fixedLoad.faceToken}),/outside the clamped z_max face/);
    await load("z_max",fixedLoad.faceToken,null);
    await load("z_min",(await inspect(page)).faceToken,[0,0,-8]);
    bundle=await exportProject(page);
  });
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    await importProject(page,bundle);
    const at=await inspect(page);
    assert.equal(at.support,"clamp_z_max");
    assert.deepEqual(at.total_force_n,[0,0,-8]);
    const grant={side:at.side,faceToken:at.faceToken};
    const {plan}=await invoke(page,"model/prepareSolidModelingJobs",grant);
    assert.equal(plan.jobs.length,3);
    for (const [i,{input_artifacts:{seed}}] of plan.jobs.entries()) {
      assert.equal(seed.nodes.filter(n=>n.fix_x).length,[4,9,25][i]);
      assert.ok(seed.nodes.every(n=>["fix_x","fix_y","fix_z"].every(k=>n[k]===(n.z===0.5))));
    }
    const port=process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
    if (!port) return;
    assert.ok(/^\d+$/.test(port) && +port>0 && +port<65536);
    const ids=new Set();
    const api="http://127.0.0.1:"+port+"/api/v1";
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      const res=await fetch(api+"/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},body:route.request().postData()});
      const json=await res.json();
      if (res.ok) ids.add(json.job.job_id);
      await route.fulfill({status:res.status,json});
    });
    await page.route("**/api/v1/jobs/*",async route=>{
      const id=route.request().url().split("/").pop();
      if (!ids.has(id)) return route.fallback();
      const res=await fetch(api+"/jobs/"+encodeURIComponent(id));
      await route.fulfill({status:res.status,json:await res.json()});
    });
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") await runPython(page,"compare-solid-supports.py","verified-solid-supports:");
    else await invoke(page,"model/checkSolidMeshes",{...grant,compareSupports:true});
    const {check}=await invoke(page,"model/inspectSolidMeshes");
    assert.equal(ids.size,6);
    assert.equal(check.area.support,"clamp_z_max");assert.equal(check.area.areaM2,2);
    for (const row of [...check.rows,...check.area.rows]) {
      for (const [key,expected] of [["reaction",[0,0,8]],["reactionMoment",[4,-8,0]]])
        assert.ok(row.balance[key].every((v,i)=>Math.abs(v-expected[i])<1e-8),key);
    }
    t.diagnostic("Verified six native jobs; z_max reaction and moment: "+JSON.stringify(check.area.rows.at(-1).balance));
  });
});
test("live, quiet and exported solid modeling jobs share inputs without rendering quiet frames",{timeout:240_000},verifySolidPresentations);
test("Tet10 live and quiet runs validate all three native mesh levels and reject incompatible receipts",{timeout:300_000},verifyQuadraticPresentations);
test("cantilever direction comparison shares the base and compares each axis against its own parent",{timeout:180_000},t=>checkSolidBending(t,runPython,true));
test("cantilever bending distinguishes unstable refinement from invalid strain energy",{timeout:180_000},t=>checkSolidBending(t,runPython));
test("pure XY shear reference rejects tensor strain reported as engineering strain",{timeout:180_000},t=>checkSolidShear(t,runPython));
for (const nu of [0,0.30]) test("uniaxial solid reference verifies full fields without changing project loads: nu="+nu, {timeout:180_000}, async t=>{
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    const port=process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
    if (port) assert.ok(/^\d+$/.test(port) && +port>0 && +port<65536);
    const api="http://127.0.0.1:"+port+"/api/v1";
    let calls=0,biased=false;
    const submissions=new Map();
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      const body=route.request().postDataJSON(),seed=body.input_artifacts.seed;
      const level=calls++%3;
      assert.equal(seed.nodes.length,[8,27,125][level]);
      assert.deepEqual(body.graph.nodes.find(n=>n.id==="faces").config.faces,[{side:"x_max",total_force_n:[350,0,0]}]);
      assert.ok(seed.elements.every(e=>e.poisson_ratio===nu && e.youngs_modulus===70e9));
      assert.ok(seed.nodes.every(n=>n.fix_x===(n.x===0) && n.fix_y===((nu?n.y:n.x)===0) && n.fix_z===((nu?n.z:n.x)===0)));
      let json={job:{job_id:"reference-"+calls,status:"queued"}},status=200;
      if (port && !biased) {
        const r=await fetch(api+"/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
        json=await r.json();status=r.status;
      }
      submissions.set(json.job?.job_id,seed);await route.fulfill({status,json});
    });
    await page.route("**/api/v1/jobs/*",async route=>{
      const id=route.request().url().split("/").pop(),seed=submissions.get(id);
      if (!seed) return route.fallback();
      if (port && !biased) {
        const r=await fetch(api+"/jobs/"+encodeURIComponent(id));return route.fulfill({status:r.status,json:await r.json()});
      }
      const corner=n=>[0,1].includes(n.y) && [0,0.5].includes(n.z);
      const result={input:{...seed,nodes:seed.nodes.map(n=>({...n,load_x:corner(n)&&n.x===2?87.5:0}))},
        total_strain_energy:3.5e-6,max_displacement:Math.hypot(2e-8,nu*1e-8,nu*0.5e-8),nodes:seed.nodes.map(n=>{
          const ux=n.x*1e-8,uy=-nu*1e-8*n.y,uz=(biased?1:-1)*nu*1e-8*n.z;
          return {...n,ux,uy,uz,displacement_magnitude:Math.hypot(ux,uy,uz),reaction_x:corner(n)&&n.x===0?-87.5:0,reaction_y:0,reaction_z:0};
        }),
        elements:seed.elements.map((e,i)=>({...e,stress_x:700,stress_y:!nu && biased && i===0 ? 1:0,stress_z:0,shear_xy:0,shear_yz:0,shear_zx:0,
          strain_x:1e-8,strain_y:-nu*1e-8,strain_z:-nu*1e-8,gamma_xy:0,gamma_yz:0,gamma_zx:0}))};
      await route.fulfill({json:{job:{job_id:id,status:"completed"},result:{artifacts:{"output.result":result}}}});
    });
    const show=async()=>{
      await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
      await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
      const card=page.locator("[data-solid-face-card]");
      for (const details of [card,card.locator("[data-solid-reference-controls]")])
        if (await details.getAttribute("open")===null) await details.locator(":scope > summary").click();
      return card;
    };
    const inspect=async()=>(await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid;
    if (nu) await invoke(page,"model/setSolidFace",{side:"x_max",faceToken:(await inspect()).faceToken,total_force_n:[0,0,3]});
    const before=await inspect();
    if (!nu) assert.deepEqual(before.faces,[]);
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") await runPython(page,nu?"check-solid-poisson-reference.py":"check-solid-axial-reference.py",
      nu?"verified-solid-poisson:":"verified-solid-axial:");
    const card=await show(),run=card.getByRole("button",{name:nu?"Verify free contraction (3 jobs)":"Verify analytical solution (3 jobs)"});
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON!=="1") await run.click();
    await card.locator('[data-solid-check="verified"]').waitFor();
    const {check}=await invoke(page,"model/inspectSolidMeshes");
    assert.equal(check.reference,nu?"uniaxial_poisson":"uniaxial_tension");
    assert.ok(check.rows.length===3 && check.rows.every(r=>r.axial.passed && r.probe.u.every((v,i)=>
      Math.abs(v-[1e-8,-nu*0.5e-8,-nu*0.25e-8][i])<2e-16)));
    if (port) t.diagnostic(JSON.stringify(check.rows.map(r=>({nodes:r.nodes,center:r.probe.u,...r.axial}))));
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const report=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"inspect-solid-meshes.lese",{side:"x_max"});
      assert.equal(report.clicks,0);assert.deepEqual(JSON.parse(report.value),check);
    }
    biased=true;await run.click();await card.locator('[data-solid-check="outside_tolerance"]').waitFor();
    const {check:bad}=await invoke(page,"model/inspectSolidMeshes");
    assert.ok(bad.rows.every(r=>!r.axial.passed && (nu ?
      r.axial.contraction.zErrorM>2.99e-9 && r.axial.stressErrorPa===0 : r.axial.stressErrorPa===1 && r.axial.displacementErrorM===0)));
    assert.deepEqual((await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid,before);
    assert.equal(calls,6);
  });
});
test("solid face picking and scoped automation survive a .kyuubiki round trip without loading the seed", {timeout:180_000}, async t => {
  const inspect = async (page,side) => (await invoke(page,"model/inspectSolidFace",{side})).solid;
  const show = async page => {
    await page.evaluate(() => window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(() => window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
    const card = page.locator("[data-solid-face-card]");
    await card.locator(":scope > summary").click();
    return card;
  };
  let archive, old;
  await usingWorkbench(async page => {
    await openWorkbench(page);
    const card = await show(page);
    assert.equal((await inspect(page,"x_max")).support,"three_points");
    const initial=await inspect(page,"x_max");
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const r=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"set-solid-support.lese",{side:"x_max",edit:{support:"clamp_x_min"}});
      assert.equal(r.clicks,1); assert.equal(JSON.parse(r.value).support,"clamp_x_min");
    } else await card.getByLabel("Project support",{exact:true}).selectOption("clamp_x_min");
    await assert.rejects(invoke(page,"model/setSolidSupport",{side:"x_max",faceToken:initial.faceToken,support:"three_points"}),/stale/);
    await card.getByRole("combobox",{name:"Face",exact:true}).selectOption("z_min");
    assert.equal(await card.locator('[data-solid-side="z_min"]').getAttribute("aria-pressed"),"true");
    await card.getByRole("button",{name:"Opposite view"}).click();
    assert.equal(await card.getByRole("combobox",{name:"Face",exact:true}).inputValue(),"z_max");
    await card.locator('[data-solid-side="z_max"]').click();
    for (const [i,value] of [6,1,-2].entries()) await card.getByRole("spinbutton").nth(i).fill(String(value));
    await card.getByRole("button",{name:"Apply force",exact:true}).click();
    assert.deepEqual((await inspect(page,"z_max")).total_force_n,[6,1,-2]);
    await card.getByRole("spinbutton").first().fill("60");
    assert.ok(await card.getByRole("button",{name:"Submit solid workflow"}).isDisabled());
    assert.ok(await card.getByRole("combobox",{name:"Face",exact:true}).isDisabled());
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
    assert.equal(old.support,"clamp_x_min");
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
    assert.equal((await inspect(page,"x_max")).support,"clamp_x_min");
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
    const inputs=[];
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      posted = route.request().postDataJSON();
      inputs.push(posted);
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
    assert.equal(await card.getByLabel("Project support",{exact:true}).inputValue(),"clamp_x_min");
    await card.getByRole("button",{name:"Submit solid workflow"}).click();
    await card.getByRole("status").filter({hasText:/\S/}).waitFor();
    assert.ok(jobId && (await card.getByRole("status").innerText()).includes(jobId),await card.getByRole("status").innerText());
    assert.deepEqual(posted.graph.nodes.find(n=>n.id==="faces").config.faces,old.faces);
    assert.equal(posted.input_artifacts.seed.elements.length,6);
    assert.ok(posted.input_artifacts.seed.nodes.every(n=>["fix_x","fix_y","fix_z"].every(k=>n[k]===(n.x===0))));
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
      const result=body.result?.artifacts?.["output.result"];
      assert.ok(result.equilibrium.reaction_force.every((v,i)=>Math.abs(v-[-8,3,-1][i])<1e-8));
    }
    let corrupt=false, staleSupport=false;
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
      // Manufactured balance for the two example loads, never used as numerical evidence.
      const clamp=seed.nodes.find(n=>n.id==="001").fix_x;
      const reactions=clamp ? {A:[2,3,0],C:[-11,0,-1],"001":[1,0,0]} : {A:[-8,-2.5,0.25],B:[0,5.5,-0.25],C:[0,0,-1]};
      const input={nodes:seed.nodes.map(n=>{
        const corner=[0,2].includes(n.x) && [0,1].includes(n.y) && [0,0.5].includes(n.z);
        const a=corner && n.x===2?0.25:0,b=corner && n.z===0.5?0.25:0;
        return {...n,load_x:2*a+6*b,load_y:-4*a+b,load_z:3*a-2*b};
      })};
      if (staleSupport && clamp) input.nodes[0].fix_z=false;
      return route.fulfill({json:{job:{job_id:jobId,status:"completed"},result:{artifacts:{"output.result":{
        input,max_displacement:d,elements:seed.elements,nodes:seed.nodes.map(({id,x,y,z})=>{
          const [reaction_x,reaction_y,reaction_z]=reactions[id]??[0,0,0];
          return {id,x,y,z,ux:d,uy:0,uz:0,displacement_magnitude:d,reaction_x,reaction_y,reaction_z};
        }).reverse()}}}}});
    });
    const first=await inspect(page,"x_max");
    const {check:clamped}=await invoke(page,"model/checkSolidMeshes",{side:"x_max",faceToken:first.faceToken});
    assert.ok(["stable","unstable"].includes(clamped.status),clamped.error);
    assert.equal(clamped.projectSupport,"clamp_x_min");
    assert.deepEqual(clamped.rows.map(r=>r.balance.supportedNodes),[4,9,25]);
    for (const r of clamped.rows) {
      assert.ok(r.balance.reaction.every((v,i)=>Math.abs(v-[-8,3,-1][i])<1e-8));
      assert.ok(r.balance.reactionMoment.every((v,i)=>Math.abs(v-[-1,0.5,11][i])<1e-8));
    }
    await card.getByLabel("Project support",{exact:true}).selectOption("three_points");
    const localCheck=async()=>invoke(page,"model/checkSolidMeshes",{side:"x_max",faceToken:(await inspect(page,"x_max")).faceToken});
    assert.equal((await invoke(page,"model/inspectSolidMeshes")).check.status,"idle");
    if (process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") {
      await runPython(page,"check-solid-meshes.py","verified-solid-meshes:");
      await show(page);
    } else await localCheck();
    const status=card.locator("[data-solid-check]:not([data-solid-check=running])");
    await status.waitFor({timeout:90_000});
    assert.equal(await status.getAttribute("data-solid-check"),"unstable",await status.innerText());
    const {check}=await invoke(page,"model/inspectSolidMeshes");
    assert.deepEqual(check.rows.map(r=>[r.nodes,r.elements]),[[8,6],[27,48],[125,384]]);
    assert.deepEqual(check.rows.map(r=>r.probe.method),["edge_midpoint","node","node"]);
    assert.equal(await card.getByRole("columnheader",{name:"Center |u| (m)",exact:true}).count(),1);
    assert.equal(count,7);
    if (process.env.KYUUBIKI_LESELANG_ROOT) {
      const report=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"inspect-solid-meshes.lese",{side:"x_max"});
      assert.equal(report.clicks,0);assert.deepEqual(JSON.parse(report.value),check);
    }
    if (port) {
      assert.equal(check.probeStatus,"unstable");
      check.rows.forEach((r,i)=>{
        const raw=native.get(r.jobId);
        checkNative(raw,2**i);
        const center=raw.nodes.find(n=>n.x===1 && n.y===0.5 && n.z===0.25);
        const expected=["ux","uy","uz"].map(k=>center ? center[k] :
          (raw.nodes.find(n=>n.id==="A")[k]+raw.nodes.find(n=>n.id==="111")[k])/2);
        assert.deepEqual(r.probe.u,expected);
        const peak=raw.nodes.find(n=>n.id===r.peak.nodeId);
        assert.equal(peak.displacement_magnitude,Math.max(...raw.nodes.map(n=>n.displacement_magnitude)));
        assert.deepEqual(r.peak.position,[peak.x,peak.y,peak.z]);
        t.diagnostic(JSON.stringify({nodes:r.nodes,peak:r.peak,maximum:r.displacement,probe:r.probe}));
      });
    }
    {
      if (process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") {
        await runPython(page,"compare-solid-supports.py","verified-solid-supports:");
        await show(page);
      } else await card.getByRole("button",{name:"Compare supports (6 jobs)"}).click();
      await card.getByRole("columnheader",{name:"Clamped x_min · 0.5 m²"}).waitFor();
      await status.waitFor({timeout:90_000});
      const {check:pair}=await invoke(page,"model/inspectSolidMeshes");
      assert.equal(pair.status,"unstable",pair.error);
      assert.equal(count,13);
      for (const [i,area] of pair.area.rows.entries()) {
        const base=pair.rows[i],a=inputs[7+i],b=inputs[10+i];
        if (port) checkNative(native.get(base.jobId),2**i);
        assert.deepEqual(a.graph,b.graph);
        assert.deepEqual(a.input_artifacts.seed.elements,b.input_artifacts.seed.elements);
        assert.deepEqual(b.input_artifacts.seed.nodes,a.input_artifacts.seed.nodes.map(n=>({...n,
          fix_x:n.x===0,fix_y:n.x===0,fix_z:n.x===0})));
        assert.equal(base.balance.supportedNodes,3);
        assert.equal(area.balance.supportedNodes,[4,9,25][i]);
        for (const [k,v] of [["applied",[8,-3,1]],["reaction",[-8,3,-1]],
          ["appliedMoment",[1,-0.5,-11]],["reactionMoment",[-1,0.5,11]]]) {
          assert.ok(area.balance[k].every((x,j)=>Math.abs(x-v[j])<1e-8));
        }
        if (port) t.diagnostic(JSON.stringify({nodes:area.nodes,clampCenter:area.probe.magnitude,
          clampChange:area.probe.change,clampPeak:area.displacement,peakChange:area.change}));
      }
      if (process.env.KYUUBIKI_LESELANG_ROOT) {
        const report=await runPanelLese(page,process.env.KYUUBIKI_LESELANG_ROOT,"inspect-solid-meshes.lese",{side:"x_max"});
        assert.equal(report.clicks,0); assert.deepEqual(JSON.parse(report.value),pair);
      }
    }
    // Known identical fixture peaks exercise the positive decision independently of the physical case.
    synthetic=true;
    await localCheck();
    await card.locator('[data-solid-check="stable"]').waitFor();
    const {check:fixture}=await invoke(page,"model/inspectSolidMeshes");
    assert.equal(fixture.probeStatus,"stable");
    assert.ok(fixture.rows.every(r=>r.peak.ties===r.nodes && r.peak.nodeId==="A"));
    await card.getByRole("spinbutton").first().fill("20");
    assert.equal(await card.locator("[data-solid-check]").count(),0);
    await card.getByRole("button",{name:"Discard edit"}).click();
    await card.locator('[data-solid-check="stable"]').waitFor();
    staleSupport=true;
    await card.getByRole("button",{name:"Compare supports (6 jobs)"}).click();
    await card.locator('[data-solid-check="failed"]').waitFor();
    const {check:partial}=await invoke(page,"model/inspectSolidMeshes");
    assert.match(partial.error,/support differs/);
    assert.deepEqual([partial.rows.length,partial.area.rows.length,count],[3,0,20]);
    // A foreign receipt cannot produce a successful comparison or trigger the next dispatch.
    corrupt=true;
    await assert.rejects(localCheck(),/Mismatched solid job receipt/);
    await card.locator('[data-solid-check="failed"]').filter({hasText:"Mismatched solid job receipt"}).waitFor();
    assert.equal(count,21);
    const {faceToken}=await inspect(page,"x_max");
    await invoke(page,"model/setSolidFace",{side:"x_max",faceToken,total_force_n:null});
    assert.equal((await invoke(page,"model/inspectSolidMeshes")).check.status,"idle");
  });
});
