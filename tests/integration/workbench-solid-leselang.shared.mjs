import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {describeLeselang} from "./leselang-version.shared.mjs";
import {grids,directionalFixture,checkDirectionalReport} from "./workbench-durable-axes.shared.mjs";
import {runPanelLese} from "./workbench-panel-leselang.shared.mjs";
import {invoke,openWorkbench,usingWorkbench,PROJECT_ID} from "./workbench-ui-project-fixture.shared.mjs";

function fixtureResult(body) {
  const artifacts={"case_output.case":body.input_artifacts.case_input};
  for (const level of [1,2,4]) {
    const seed=body.input_artifacts["seed_"+level];
    artifacts["seed_"+level+".model"]=seed;
    const end=n=>[0,1].includes(n.y) && [0,0.5].includes(n.z);
    const input={nodes:seed.nodes.map(n=>({...n,load_x:end(n)&&n.x===2?87.5:0,load_y:0,load_z:0}))};
    const nodes=seed.nodes.map(n=>({...n,ux:n.x*1e-8,uy:0,uz:0,displacement_magnitude:n.x*1e-8,
      reaction_x:end(n)&&n.x===0?-87.5:0,reaction_y:0,reaction_z:0}));
    artifacts["output_"+level+".result"]={input,nodes,elements:seed.elements,max_displacement:2e-8};
  }
  return {workflow_id:body.graph.id,artifacts};
}

async function showPanel(page) {
  await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("model"));
  await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({modelTab:"tools",modelToolsPage:"generate"}));
  const card=page.locator("[data-solid-face-card]");
  if (await card.getAttribute("open")===null) await card.locator(":scope > summary").click();
  return card.locator("[data-solid-background-study]");
}

export async function verifyLeseSolidStudy(t,axes=false) {
  const root=process.env.KYUUBIKI_LESELANG_ROOT,port=process.env.KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT;
  if (port) assert.ok(/^\d+$/.test(port) && +port>0 && +port<65536);
  const api="http://127.0.0.1:"+port+"/api/v1";
  if (root) t.diagnostic("Leselang: "+JSON.stringify(await describeLeselang(root)));
  let posted,runId,posts=0,reads=0;
  const submission=async route=>{
    posts++;
    posted=route.request().postDataJSON();
    assert.equal(posted.project_id,PROJECT_ID);
    if (axes) {
      assert.equal(posted.graph.id,"workflow.solid-cantilever-axes-v1");
      assert.equal(posted.graph.nodes.filter(n=>n.id.startsWith("solid_")).length,5);
      assert.deepEqual(grids.map(g=>posted.input_artifacts["seed_"+g.join("x")].nodes.length),[27,45,45,81,81]);
    } else assert.deepEqual([1,2,4].map(n=>posted.input_artifacts["seed_"+n].nodes.length),[8,27,125]);
    if (port) {
      const res=await fetch(api+"/workflows/graph/jobs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(posted)});
      return route.fulfill({status:res.status,json:await res.json()});
    }
    return route.fulfill({status:202,json:{job:{job_id:"durable-test",project_id:PROJECT_ID,status:"queued"}}});
  };
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    await page.route("**/api/v1/workflows/graph/jobs",submission);
    if (root) {
      const grant=await page.evaluateHandle(axes=>window.__kyuubikiSolidCheckLeseControls(axes?
        {study:"cantilever_axes"}:{side:"x_max",support:"clamp_x_min",force:[350,0,0]}),axes);
      try {
        const r=await runPanelLese(page,root,axes?"compare-cantilever-axes.lese":"check-solid-study.lese",null,undefined,grant);
        assert.equal(r.clicks,axes?1:3);const receipt=JSON.parse(r.value);assert.equal(receipt.status,"submitted");runId=receipt.runId;
      } finally {await grant.dispose();}
    } else {
      const at=async()=>(await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid;
      if (!axes) {
        await invoke(page,"model/setSolidSupport",{side:"x_max",faceToken:(await at()).faceToken,support:"clamp_x_min"});
        await invoke(page,"model/setSolidFace",{side:"x_max",faceToken:(await at()).faceToken,total_force_n:[350,0,0]});
      }
      // Hold the viewer at "running" until it closes; no later browser submits are possible.
      await page.route("**/api/v1/jobs/*",r=>r.fulfill({json:{job:{job_id:r.request().url().split("/").pop(),project_id:PROJECT_ID,status:"solving",progress:0.5}}}));
      const panel=await showPanel(page);
      await panel.getByRole("button",{name:axes?"Compare cantilever length vs thickness in background":"Check three grids in background"}).click();
      await panel.locator('[data-solid-study-status="running"]').waitFor();
      runId=await panel.getByLabel("Study ID").inputValue();
    }
    if (axes) {
      const {solid}=await invoke(page,"model/inspectSolidFace",{side:"x_max"});
      assert.deepEqual(solid.faces,[]);assert.equal(solid.support,"three_points");
    }
    assert.ok(runId);assert.equal(posts,1);
  }); // context closed; no Workbench page or grant exists here.
  let terminal;
  if (port) {
    const until=Date.now()+90_000;
    do {
      terminal=await (await fetch(api+"/jobs/"+encodeURIComponent(runId))).json();
      if (["completed","failed"].includes(terminal.job.status)) break;
      await delay(250);
    } while (Date.now()<until);
    assert.equal(terminal.job?.status,"completed",JSON.stringify(terminal.job));
  } else terminal={job:{job_id:runId,project_id:PROJECT_ID,status:"completed"},result:(axes?directionalFixture:fixtureResult)(posted)};
  await usingWorkbench(async page=>{
    await openWorkbench(page);
    await page.route("**/api/v1/workflows/graph/jobs",submission);
    let reply=terminal;
    await page.route("**/api/v1/jobs/"+runId,async r=>{
      reads++;
      if (port && reply===terminal) {
        const res=await fetch(api+"/jobs/"+runId);return r.fulfill({status:res.status,json:await res.json()});
      }
      return r.fulfill({json:reply});
    });
    // The reopened editor has no declarations. Results must come from the original job.
    assert.deepEqual((await invoke(page,"model/inspectSolidFace",{side:"x_max"})).solid.faces,[]);
    const panel=await showPanel(page);
    await panel.getByLabel("Study ID").fill(runId);
    await panel.getByRole("button",{name:"Read study"}).click();
    if (axes) await panel.getByRole("rowheader",{name:"2 × 2 × 8",exact:true}).waitFor();
    else await panel.getByRole("cell",{name:"125",exact:true}).waitFor();
    const report=root ? JSON.parse((await runPanelLese(page,root,"read-solid-study.lese",{runId})).value) :
      (await invoke(page,"model/readSolidStudy",{runId})).study;
    assert.equal(report.runId,runId);
    if (axes) {
      checkDirectionalReport(report,Boolean(port));
      t.diagnostic(JSON.stringify({runId,axisComparison:report.axisComparison}));
    } else {
      assert.ok(["stable","unstable"].includes(report.status));
      assert.deepEqual(report.rows.map(r=>r.nodes),[8,27,125]);
      assert.deepEqual(report.rows.map(r=>r.elements),[6,48,384]);
      assert.deepEqual(report.rows.map(r=>r.probe.method),["edge_midpoint","node","node"]);
      for (const r of report.rows) {
        assert.ok(r.displacement>0);
        assert.equal(r.peak.position.length,3);assert.ok(r.peak.ties>=1);
        for(const [key,expected] of [["reaction",[-350,0,0]],["reactionMoment",[0,-87.5,175]]])
          assert.ok(expected.every((v,i)=>Math.abs(r[key][i]-v)<1e-8));
      }
      t.diagnostic(JSON.stringify({runId,status:report.status,displacements:report.rows.map(r=>r.displacement)}));
    }
    reply={job:{...terminal.job,status:"failed",message:"interrupted test solve"}};
    await panel.getByRole("button",{name:"Read study"}).click();
    await panel.locator('[data-solid-study-status="failed"]').waitFor();
    assert.equal(await panel.getByRole("row").count(),0);
    for (const bad of [{job_id:"other"},{project_id:"other"}]) {
      reply={...terminal,job:{...terminal.job,...bad}};
      await assert.rejects(invoke(page,"model/readSolidStudy",{runId}),/does not match/);
    }
    reply={...terminal,job:{...terminal.job,status:"unrecognized"}};
    await assert.rejects(invoke(page,"model/readSolidStudy",{runId}),/Unknown Orchestra job status/);
    reply={...terminal,result:{...terminal.result,artifacts:{}}};
    await assert.rejects(invoke(page,"model/readSolidStudy",{runId}),/unsupported case/);
    const artifacts=terminal.result.artifacts;
    if (axes) {
      reply={...terminal,result:{...terminal.result,artifacts:{...artifacts,"seed_2x2x4.model":artifacts["seed_4x2x2.model"]}}};
      await assert.rejects(invoke(page,"model/readSolidStudy",{runId}),/Directional mesh/);
      const bad=artifacts["output_2x2x8.result"];
      reply={...terminal,result:{...terminal.result,artifacts:{...artifacts,"output_2x2x8.result":{...bad,total_strain_energy:2*bad.total_strain_energy}}}};
      await assert.rejects(invoke(page,"model/readSolidStudy",{runId}),/external work/);
    } else {
      reply={...terminal,result:{...terminal.result,artifacts:{...artifacts,"seed_2.model":null}}};
      await assert.rejects(invoke(page,"model/readSolidStudy",{runId}),/archived solid mesh: level 2/);
    }
    reply={...terminal,result:{...terminal.result,skipped_nodes:["solid_4"]}};
    await assert.rejects(invoke(page,"model/readSolidStudy",{runId}),/failed or skipped/);
    assert.equal(posts,1);assert.ok(reads>=5);
  });
}
