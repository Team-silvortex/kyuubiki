import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { invoke, openWorkbench, usingWorkbench } from "./workbench-ui-project-fixture.shared.mjs";
import { startPython } from "./workbench-pwdt-script.shared.mjs";

export async function verifySolidPresentations(t) {
  const port=process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
  if (port) assert.ok(/^\d+$/.test(port) && +port>0 && +port<65536);
  const base="http://127.0.0.1:"+port;
  let baseline;
  for (const mode of ["live","quiet"]) await usingWorkbench(async page=>{
    await openWorkbench(page);
    await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
    await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
    const card=page.locator("[data-solid-face-card]");
    await card.locator(":scope > summary").click();
    const panel=card.locator("[data-solid-automation]");
    await panel.locator("summary").click();
    if (mode==="quiet") await panel.getByRole("radio",{name:"Quiet run"}).check();
    const downloadPromise=page.waitForEvent("download");
    await panel.getByRole("button",{name:/Export 3 jobs/}).click();
    const path=await (await downloadPromise).path(),plan=JSON.parse(await readFile(path,"utf8"));
    const inspect=async()=>(await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid;
    assert.deepEqual((await inspect()).faces,[]);
    const jobs=new Map(), posted=[];
    let mismatch=false;
    let release,releaseSecond;
    const hold=new Promise(resolve=>{release=resolve;});
    const holdSecond=new Promise(resolve=>{releaseSecond=resolve;});
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      const {graph,input_artifacts}=route.request().postDataJSON();
      posted.push({graph,input_artifacts});
      const reply=port && !mismatch?await fetch(base+"/api/v1/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({graph,input_artifacts})}):null;
      const json=reply?await reply.json():{job:{job_id:"pilot-"+posted.length,status:"queued"}};
      jobs.set(json.job.job_id,input_artifacts.seed);
      return route.fulfill({status:reply?.status??200,json});
    });
    await page.route("**/api/v1/jobs/*",async route=>{
      const id=route.request().url().split("/").pop(),seed=jobs.get(id);
      if (!seed) return route.fallback();
      await hold;
      if (mode==="quiet" && seed.nodes.length===27) await holdSecond;
      if (mismatch) return route.fulfill({json:{job:{job_id:"foreign-job",status:"completed"}}});
      if (port) {
        const r=await fetch(base+"/api/v1/jobs/"+encodeURIComponent(id));
        return route.fulfill({status:r.status,json:await r.json()});
      }
      const result={max_displacement:1,nodes:seed.nodes.map(n=>({...n,ux:1,uy:0,uz:0,displacement_magnitude:1})),elements:seed.elements};
      return route.fulfill({json:{job:{job_id:id,status:"completed"},result:{artifacts:{"output.result":result}}}});
    });
    if (mode==="live" && process.env.KYUUBIKI_PANEL_WASM_PYTHON==="1") await startPython(page,"run-solid-modeling.py");
    else await panel.getByRole("button",{name:/Apply two example loads/}).click();
    try {
      if (mode==="live") {
        await card.locator('[data-solid-side="z_max"][aria-pressed="true"]').waitFor();
        await card.locator('svg[data-solid-mesh-preview="8"] path').waitFor();
      } else {
        await card.locator('[data-solid-automation="checking"]').waitFor();
        assert.equal(await card.locator("svg").count(),0);
      }
      const state=await inspect();
      await assert.rejects(invoke(page,"model/runSolidModeling",{side:"x_max",faceToken:state.faceToken,mode}),/already running/);
      release();
      if (mode==="quiet") {
        await panel.getByText(/\(1\/3\)/).waitFor();
        assert.equal(await card.locator("svg").count(),0);
      }
    } finally {release();releaseSecond();}
    await card.locator('[data-solid-automation="completed"]').waitFor({timeout:90_000});
    assert.deepEqual(posted,plan.jobs);
    const {check}=await invoke(page,"model/inspectSolidMeshes");
    const values=check.rows.map(r=>r.displacement);
    assert.equal(values.length,3);
    if (baseline) assert.deepEqual({posted,values,status:check.status},baseline);
    else baseline={posted,values,status:check.status};
    if (port && mode==="quiet") {
      const example=fileURLToPath(new URL("../../sdks/python/examples/run_solid_modeling.py",import.meta.url));
      const {stdout}=await promisify(execFile)("python3",[example,path],{timeout:120_000,env:{...process.env,
        KYUUBIKI_BASE_URL:base,PYTHONPATH:fileURLToPath(new URL("../../sdks/python",import.meta.url))}});
      const rows=JSON.parse(stdout).rows;
      assert.deepEqual(rows.map(r=>r.peak_m),values);
      assert.ok(rows.every(r=>!jobs.has(r.jobId)));
      t.diagnostic("Live, quiet and separate Python SDK jobs returned identical peak displacements (m): "+values.join(", "));
    }
    if (mode==="quiet") {
      mismatch=true;
      const state=await inspect(),before=posted.length;
      await assert.rejects(invoke(page,"model/runSolidModeling",{side:"x_max",faceToken:state.faceToken,mode}),/Mismatched solid job receipt/);
      await card.locator('[data-solid-automation="failed"]').waitFor();
      assert.equal(posted.length,before+1);
      assert.deepEqual((await inspect()).faces,state.faces);
    }
  });
}
