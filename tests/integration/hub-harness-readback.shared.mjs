import assert from "node:assert/strict";

// The editor persists a material palette. Workers receive resolved properties.
// Strip only the verified reference, never any physical fields.
export function physicalInput(model) {
  assert.ok(Array.isArray(model?.nodes) && model.nodes.length);
  assert.ok(Array.isArray(model.elements) && model.elements.length);
  const elements=model.elements.map(element=>{
    const {material_id:id,...values}=element;
    if (id!==undefined) {
      assert.ok(typeof id==="string" && id.length>0 && Array.isArray(model.materials));
      const match=model.materials.filter(m=>m.id===id);
      assert.equal(match.length,1);
      assert.ok(Number.isFinite(values.youngs_modulus) && values.youngs_modulus>0);
      assert.equal(match[0].youngs_modulus,values.youngs_modulus);
    }
    return values;
  });
  return {nodes:model.nodes,elements};
}

// Hold or alter only the requested terminal reads, never the stored job.
// The last, explicit recovery attempt must always reach the real service.
export async function interceptTerminalReads({workbench,frontend,errors},intercept,count=1) {
  await workbench.route("http://127.0.0.1:3000/api/v1/jobs/*",async route=>{
    const request=route.request();
    if (!count || request.method()!=="GET") return route.fallback();
    try {
      assert.ok(!request.headers().authorization);
      const url=new URL(request.url());
      const response=await route.fetch({url:frontend+url.pathname+url.search,maxRedirects:0});
      try {
        assert.equal(response.status(),200);
        const body=await response.json();
        if (body.job.status==="completed" && count) {
          count--;
          const json=await intercept(body,request);
          await route.fulfill(json===undefined?{response}:{response,json});
        } else await route.fulfill({response});
      } finally { await response.dispose(); }
    } catch(error) {
      errors.push(error.message);
      await route.abort().catch(()=>{});
    }
  });
}

export async function conflictOnPoll(context,fault) {
  // An unchanged but invalid payload must fail too, not just a disagreement
  // between the foreground poll and the independent read.
  const automatedReads=fault==="readback"?1:2;
  let altered;
  await interceptTerminalReads(context,body=>{
    const {elements,nodes}=body.result;
    const original=elements[3].axial_force;
    assert.ok(Number.isFinite(original));
    const id=body.job.job_id;
    if (!altered) altered={id,original,fault,reads:0};
    assert.equal(id,altered.id);
    assert.equal(original,altered.original);
    altered.reads++;
    if (fault==="node") {
      assert.equal(nodes[3].id,"n3");
      nodes[3].id=nodes[2].id;
    } else if (fault==="metric") {
      assert.ok(Number.isFinite(body.result.max_displacement));
      delete body.result.max_displacement;
    } else {
      assert.ok(fault==="readback" || fault==="force");
      elements[3].axial_force+=1;
    }
    return body;
  },automatedReads+(fault==="readback"?0:1)); // also exercise the first history read on malformed records
  return ()=>{
    assert.equal(altered?.reads,automatedReads);
    return altered;
  };
}
export async function verifyConflict({api,altered,hub,pane,calls,writes,checkpoints}) {
  const {id,original,fault,reads}=altered();
  const {job,result}=await (await fetch(api+"/api/v1/jobs/"+id)).json();
  assert.equal(job.status,"completed");
  assert.equal(result.elements[3].axial_force,original);
  assert.equal(result.nodes[3].id,"n3");
  assert.ok(Number.isFinite(result.max_displacement));
  assert.deepEqual([calls.length,writes.length,checkpoints.length],[1,3,1]);
  assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"failed");
  assert.equal(await hub.locator("#mission-report").isVisible(),false);
  await pane.locator('[data-editor-mode="failed"]').waitFor({timeout:5000});
  const observed=await pane.evaluate(()=>{
    const s=window.__kyuubikiGui.state();
    return [s.selectedProjectId,s.selectedVersionId,s.jobStatus,s.hasResult];
  });
  assert.deepEqual(observed,[job.project_id,job.model_version_id,null,false],
    "an inconsistent foreground poll must not stay pinned as a completed result");
  for (const el of [hub.locator("#mission-status"),pane.locator("[data-harness-follow]")])
    assert.match(await el.textContent(),/Check the saved version and job history; do not resubmit/);
  assert.equal(await pane.locator("[data-harness-metric]").count(),0);
  assert.equal(await pane.locator('[data-write-unconfirmed="solve"]').count(),1);
  assert.ok(!(await pane.locator('[data-workbench-panel="console"]').textContent()).includes(id));
  assert.equal(await pane.locator('[data-workbench-research="receipt"]').getAttribute("data-phase"),"idle");
  assert.equal(await pane.locator('[data-workbench-research-action="result"]').isDisabled(),true);
  return {observed,job,original,fault,reads,...(fault==="readback"||fault==="force"?{altered:original+1}:{})};
}

export async function historyEntry(pane,job,timeout) {
  await pane.locator('[aria-label="workbench-rail:library"]').click({timeout});
  await pane.locator('[data-workbench-library-tab="jobs"]').click({timeout});
  const item=pane.locator(`[data-workbench-history-job-id="${job.job_id}"]`);
  await item.waitFor({timeout});
  return item;
}

export async function readArchive({pane,workbench,job},timeout) {
  const item=await historyEntry(pane,job,timeout);
  const [response]=await Promise.all([
    workbench.waitForResponse(r=>new URL(r.url()).pathname==="/api/v1/jobs/"+job.job_id &&
      r.request().method()==="GET",{timeout}),
    item.click({timeout}),
  ]);
  assert.equal(response.status(),200);
  return response.json();
}

// Follow the operator-facing recovery instructions. Reading a historical job
// must not reapprove the failed automated run or submit another calculation.
export async function recoverConflict({pane,hub,workbench,job,original}) {
  const timeout=6000;
  const record=await readArchive({pane,workbench,job},timeout);
  assert.equal(record.job.job_id,job.job_id);
  assert.equal(record.job.model_version_id,job.model_version_id);
  const force=record.result.elements[3].axial_force;
  assert.equal(force,original);
  await pane.waitForFunction(()=>window.__kyuubikiGui.state().hasResult,null,{timeout});
  const state=await pane.evaluate(()=>{
    const s=window.__kyuubikiGui.state();
    return [s.selectedProjectId,s.selectedModelId,s.selectedVersionId,s.studyKind,s.jobStatus,s.hasResult];
  });
  assert.deepEqual(state,[job.project_id,null,null,"truss_3d","completed",true]);
  const receipt=pane.locator('[data-workbench-research="receipt"][data-phase="completed"]');
  await receipt.waitFor({timeout});
  assert.ok((await receipt.innerText()).includes(job.job_id));
  assert.equal(await pane.locator('[data-workbench-research-action="result"]').isEnabled(),true);
  await pane.locator('[data-workbench-report-toggle="true"]').click({timeout});
  const row=pane.locator('[data-workbench-panel="console"] .table-like__row--wide')
    .filter({has:pane.locator("strong",{hasText:new RegExp("^"+record.result.elements[3].index+"$")})});
  const cell=row.locator("span").last();
  await cell.scrollIntoViewIfNeeded({timeout});
  const displayed=await cell.innerText({timeout});
  assert.equal(displayed,original.toExponential(3));
  assert.notEqual(displayed,(original+1).toExponential(3));
  assert.equal(await pane.locator("[data-harness-metric],[data-follow-take]").count(),0);
  assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"failed");
  assert.equal(await hub.locator("#mission-report").isVisible(),false);
  return {state,jobId:record.job.job_id,force,displayed};
}

// An independent observer must not be able to tear down an active study.
// No incomplete readback is promoted to a verified artifact.
export async function sampleTrial({trial,observe,save,turn}) {
  let stage="windows";
  try {
    const windows=await trial.windows();
    stage="readback";
    const record=await observe();
    stage="write";
    await save("readback-"+turn,{at:new Date().toISOString(),windows,...record});
    return {ok:true,windows};
  } catch(error) {
    const failure={at:new Date().toISOString(),turn,stage,
      reason:error?.code==="ERR_ASSERTION"?"mismatch":"unavailable"};
    try { await save("unconfirmed-"+turn,failure); }
    catch { failure.persisted=false; }
    return {ok:false,failure};
  }
}
