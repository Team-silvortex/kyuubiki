import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import {invoke,openWorkbench,usingWorkbench} from "./workbench-ui-project-fixture.shared.mjs";

// Field fixture for GUI-only CI: linear axial displacement, 350 N through each face center.
export function axialReceipt({input_artifacts:{seed}}) {
  const points=seed.nodes.map(n=>[n.x,n.y,n.z]),ids=new Map();
  const elements=seed.elements.map(t=>{
    const corners=[t.node_a,t.node_b,t.node_c,t.node_d],cell=corners.slice();
    for (let a=0;a<3;a++) for (let b=a+1;b<4;b++) {
      const u=corners[a],v=corners[b],key=[Math.min(u,v),Math.max(u,v)].join(":");
      if (!ids.has(key)) ids.set(key,points.push(points[u].map((x,i)=>(x+points[v][i])/2))-1);
      cell.push(ids.get(key));
    }
    return cell;
  });
  return {element_order:"P2",max_displacement:2e-8,total_strain_energy:3.5e-6,elements,
    nodes:points.map(position=>{
      const [x,y,z]=position,center=y===0.5 && z===0.25;
      return {position,displacement:[x*1e-8,0,0],load:[center && x===2?350:0,0,0],reaction:[center && x===0?-350:0,0,0]};
    })};
}

async function nativeReceipt(job) {
  const dir=await mkdtemp(join(tmpdir(),"kyuubiki-tet10-")),path=join(dir,"job.json");
  try {
    await writeFile(path,JSON.stringify(job));
    const {stdout}=await promisify(execFile)("cargo",["test","--locked","--offline","--manifest-path","workers/rust/Cargo.toml",
      "-p","kyuubiki-engine","--test","solid_adjacent_faces","workbench_exports::browser_tet10_receipt","--","--exact","--ignored","--nocapture"],
      {env:{...process.env,KYUUBIKI_TEST_SOLID_JOB:path},timeout:120_000,maxBuffer:4*1024*1024});
    assert.match(stdout,/1 passed; 0 failed/);
    return JSON.parse(stdout.split("\n").find(l=>l.startsWith("tet10-receipt=")).slice(14));
  } finally {await rm(dir,{recursive:true,force:true});}
}

export async function verifyQuadraticPresentations(t) {
  const native=process.env.KYUUBIKI_SOLID_NATIVE_EXPORT==="1";
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    await page.evaluate(()=>{window.__kyuubikiPwdt.openSidebar("model");window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"});});
    const card=page.locator("[data-solid-face-card]"),panel=card.locator("[data-solid-automation]");
    await card.locator(":scope > summary").click();await panel.locator("summary").click();
    const grant=async()=>({side:"x_max",faceToken:(await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid.faceToken});
    await assert.rejects(invoke(page,"model/runSolidModeling",{...await grant(),mode:"quiet",useExample:true,elementOrder:"P0"}),/P1 or P2/);
    assert.deepEqual((await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid.faces,[]);
    await invoke(page,"model/setSolidSupport",{...await grant(),support:"clamp_x_min"});
    await invoke(page,"model/setSolidFace",{...await grant(),total_force_n:[350,0,0]});
    const plan=(await invoke(page,"model/prepareSolidModelingJobs",{...await grant(),elementOrder:"P2"})).plan;
    let jobs=[],fault,results=new Map(),firstReceipt,routeError;
    await page.route("**/api/v1/workflows/graph/jobs",async r=>{
      const job=r.request().postDataJSON(),id="p2-"+(jobs.push(job));
      try {
        const result=fault?structuredClone(firstReceipt):native?await nativeReceipt(job):axialReceipt(job);
        if (!firstReceipt) firstReceipt=structuredClone(result);
        if (fault==="edge") result.elements[1][4]=result.elements[1][5];
        if (fault==="order") result.element_order="P1";
        if (fault==="energy") result.total_strain_energy*=2;
        results.set(id,result);
        return await r.fulfill({status:202,json:{job:{job_id:id,status:"queued"}}});
      } catch(e) {routeError=e;return r.fulfill({status:500,json:{error:"native receipt unavailable"}});}
    });
    await page.route("**/api/v1/jobs/*",r=>{
      const id=r.request().url().split("/").pop();
      return results.has(id)?r.fulfill({json:{job:{job_id:id,status:"completed"},result:{artifacts:{"output.result":results.get(id)}}}}):r.fallback();
    });
    let baseline;
    for (const mode of ["live","quiet"]) {
      jobs=[];results.clear();
      if (mode==="live") {
        await panel.getByLabel("Element order").selectOption("P2");
        await panel.getByRole("button",{name:/Inspect current loads/}).click();
        await card.locator('[data-solid-automation="completed"],[data-solid-automation="failed"]').waitFor({timeout:180_000});
      } else await invoke(page,"model/runSolidModeling",{...await grant(),mode,elementOrder:"P2"});
      if (routeError) throw routeError;
      const {check}=await invoke(page,"model/inspectSolidMeshes");
      assert.ok(["stable","unstable"].includes(check.status),check.error);assert.equal(check.elementOrder,"P2");
      assert.deepEqual(jobs,plan.jobs);
      assert.deepEqual(check.rows.map(r=>[r.nodes,r.elements,r.balance.supportedNodes,r.probe.method]),
        [[27,6,9,"node"],[125,48,25,"node"],[729,384,81,"node"]]);
      const values=check.rows.map(r=>[r.displacement,r.probe.magnitude,r.energyJ]);
      assert.ok(values.flat().every(x=>Number.isFinite(x) && x>0));
      assert.ok(check.rows.every(r=>Math.abs(r.balance.reaction[0]+350)<1e-6));
      if (native) {
        assert.equal(check.peakStatus,"stable");
        assert.equal(check.probeStatus,"unstable");
      }
      if (baseline) {
        values.forEach((row,i)=>row.forEach((x,j)=>assert.ok(Math.abs(x/baseline[i][j]-1)<1e-8)));
        if (native) t.diagnostic("Native [peak m, center m, energy J]: "+JSON.stringify(values));
      } else baseline=values;
    }
    for (const [kind,message] of [["edge",/shared Tet10 edge/],["order",/native P2/],["energy",/external work/]]) {
      fault=kind;jobs=[];
      await assert.rejects(invoke(page,"model/runSolidModeling",{...await grant(),mode:"quiet",elementOrder:"P2"}),message);
      const {check}=await invoke(page,"model/inspectSolidMeshes");
      assert.equal(check.status,"failed");assert.equal(check.rows.length,0);assert.equal(jobs.length,1);
    }
    jobs=[];
    await assert.rejects(invoke(page,"model/checkSolidMeshes",{...await grant(),reference:"pure_shear_xy",elementOrder:"P2"}),/require P1/);
    assert.equal(jobs.length,0);
    if (native) {
      fault=undefined;
      await invoke(page,"model/setSolidSupport",{...await grant(),support:"three_points"});
      await invoke(page,"model/runSolidModeling",{...await grant(),mode:"quiet",elementOrder:"P2"});
      const {check}=await invoke(page,"model/inspectSolidMeshes");
      assert.deepEqual(check.rows.map(r=>r.balance.supportedNodes),[3,3,3]);
      assert.ok(check.rows.every(r=>Math.abs(r.balance.reaction[0]+350)<1e-6));
    }
  });
}
