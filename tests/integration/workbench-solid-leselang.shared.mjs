import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { runPanelLese } from "./workbench-panel-leselang.shared.mjs";
import { invoke, openWorkbench, usingWorkbench } from "./workbench-ui-project-fixture.shared.mjs";

export async function verifyLeseSolidStudy(t) {
  const root=process.env.KYUUBIKI_LESELANG_ROOT,port=process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
  if (port) assert.ok(/^\d+$/.test(port) && +port>0 && +port<65536);
  const api="http://127.0.0.1:"+port+"/api/v1";
  t.diagnostic("Leselang: "+JSON.stringify(await describeLeselang(root)));
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    const jobs=new Map();
    let rejectNext=false, release;
    const gate=new Promise(r=>{release=r;});
    await page.route("**/api/v1/workflows/graph/jobs",async route=>{
      const body=route.request().postDataJSON();
      let json={job:{job_id:"mesh-"+jobs.size,status:"queued"}};
      if (port && !rejectNext) {
        const r=await fetch(api+"/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
        json=await r.json();
        if (!r.ok) return route.fulfill({status:r.status,json});
      }
      jobs.set(json.job.job_id,body.input_artifacts.seed);
      await route.fulfill({json});
    });
    await page.route("**/api/v1/jobs/*",async route=>{
      const id=route.request().url().split("/").pop(),seed=jobs.get(id);
      if (!seed) return route.fallback();
      if (rejectNext) {
        await gate;
        return route.fulfill({json:{job:{job_id:id,status:"failed",message:"interrupted test solve"}}});
      }
      if (port) {
        const r=await fetch(api+"/jobs/"+encodeURIComponent(id)); return route.fulfill({status:r.status,json:await r.json()});
      }
      const end=n=>[0,1].includes(n.y) && [0,0.5].includes(n.z);
      const input={nodes:seed.nodes.map(n=>({...n,load_x:end(n)&&n.x===2?87.5:0,load_y:0,load_z:0}))};
      const nodes=seed.nodes.map(n=>({...n,ux:n.x*1e-8,uy:0,uz:0,displacement_magnitude:n.x*1e-8,
        reaction_x:end(n)&&n.x===0?-87.5:0,reaction_y:0,reaction_z:0}));
      return route.fulfill({json:{job:{job_id:id,status:"completed"},result:{artifacts:{"output.result":{
        input,nodes,elements:seed.elements,max_displacement:2e-8}}}}});
    });
    const grant=()=>page.evaluateHandle(()=>window.__kyuubikiSolidCheckLeseControls({
      side:"x_max",support:"clamp_x_min",force:[350,0,0]}));
    const run=async handle=>{
      const {value,clicks}=await runPanelLese(page,root,"check-solid-study.lese",null,undefined,handle);
      return {report:JSON.parse(value),clicks};
    };
    async function terminal(handle,first) {
      let {report}=first;
      const until=Date.now()+90_000;
      while (report.status==="running" && Date.now()<until) {
        await delay(150);
        const next=await run(handle);assert.equal(next.clicks,0);assert.equal(next.report.runId,first.report.runId);
        report=next.report;
      }
      return report;
    }
    const first=await grant();
    try {
      const started=await run(first);assert.equal(started.clicks,3);
      const report=await terminal(first,started);
      assert.ok(["stable","unstable"].includes(report.status),JSON.stringify(report));
      assert.deepEqual(report.rows.map(r=>r.jobId),[...jobs.keys()]);
      assert.deepEqual(report.rows.map(r=>r.nodes),[8,27,125]);
      for (const r of report.rows) {
        assert.ok(r.displacement>0);
        for (const [key,expected] of [["reaction",[-350,0,0]],["reactionMoment",[0,-87.5,175]]])
          assert.ok(expected.every((v,i)=>Math.abs(r[key][i]-v)<1e-8),key);
      }
      t.diagnostic((port?"native":"fixture")+" study: "+JSON.stringify(report));
      // Keep declarations identical: the previous successful report still exists when the next grant is issued.
      const second=await grant();
      try {
        assert.equal((await invoke(page,"model/inspectSolidMeshes")).check.jobId,report.rows.at(-1).jobId);
        rejectNext=true;
        const started2=await run(second);assert.equal(started2.clicks,3);
        assert.notEqual(started2.report.runId,report.runId);
        const waiting=await run(second);
        assert.equal(waiting.clicks,0);assert.deepEqual(waiting.report,{runId:started2.report.runId,status:"running"});
        release();
        const failed=await terminal(second,started2);
        assert.equal(failed.status,"failed");assert.match(failed.error,/interrupted test solve/);
        assert.equal(failed.rows,undefined);assert.equal(jobs.size,4);
      } finally { release();await second.dispose(); }
    } finally { release();await first.dispose(); }
  });
}
