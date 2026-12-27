import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {historyEntry,interceptTerminalReads,physicalInput,readArchive} from "./hub-harness-readback.shared.mjs";
import {checkTetrahedron,tetrahedronReference} from "./spatial-tetrahedron.shared.mjs";

const timeout=5000;
const state=frame=>frame.evaluate(()=>{
  const s=window.__kyuubikiGui.state();
  return {project:s.selectedProjectId,model:s.selectedModelId,version:s.selectedVersionId,job:s.jobStatus,result:s.hasResult};
});
const action=(frame,key)=>frame.locator('[data-workbench-research-action="'+key+'"]');

const tetrahedron={node:3,axis:"z",from:-1500,to:-1800};

async function changeLoad(frame,{node,axis,from,to}=tetrahedron) {
  await action(frame,"model").click({timeout});
  await frame.locator('.panel-tab[data-workbench-model-tab="tree"]').click({timeout});
  await frame.locator('[data-model-tree-node="'+node+'"]').click({timeout});
  await frame.locator('[data-model-inspect="load"]').click({timeout});
  const input=frame.locator('[data-model-node="n'+node+'"] [data-model-field="load_'+axis+'"]');
  assert.equal(Number(await input.inputValue({timeout})),from);
  // Filling the final string skips WebKit's empty intermediate value for "-".
  // A partial sign must neither write a zero load nor invalidate the current job.
  assert.ok(to < 0);
  const beforeSign=await state(frame);
  await input.selectText({timeout});
  await input.pressSequentially("-",{timeout});
  assert.equal(await input.inputValue({timeout}),"","partial minus was replaced by zero");
  assert.deepEqual(await state(frame),beforeSign);
  await input.blur({timeout});
  assert.equal(Number(await input.inputValue({timeout})),from);
  await input.selectText({timeout});
  await input.pressSequentially(String(to),{timeout});
  assert.equal(await input.inputValue({timeout}),String(to),"sequential typing changed the signed load");
  await frame.waitForFunction(()=>!window.__kyuubikiGui.state().hasResult,null,{timeout});
  return input;
}

async function checkDraft(frame,input,original,jobId,{node,to}=tetrahedron) {
  assert.equal(await input.inputValue({timeout}),String(to));
  const draft=await state(frame);
  assert.deepEqual(draft,{...original,job:null,result:false});
  const readout=await frame.locator('[data-workbench-3d-readout]').textContent({timeout});
  assert.ok(readout.includes("n"+node+" · selected node"));
  assert.doesNotMatch(readout,/\|u\||ux |uy |uz /,"a draft displacement must not appear to be a measured zero");
  assert.equal(await frame.locator("[data-harness-metric],[data-harness-follow] bdi[title]").count(),0);
  const consoleText=await frame.locator('[data-workbench-panel="console"]').textContent({timeout});
  assert.ok(!consoleText.includes(jobId),"The draft still presents its previous job: "+consoleText.slice(0,220));
}

// A previously requested, healthy archive may arrive after the operator
// has changed the draft. Only a new, explicit request may replace that edit.
export async function checkLateArchive(context) {
  const {pane,job,workbench,snap}=context;
  const original=await state(pane);
  const held=Promise.withResolvers(),release=Promise.withResolvers();
  await interceptTerminalReads(context,async (record,request)=>{
    held.resolve({record,request});
    await release.promise;
  });
  try {
    const item=await historyEntry(pane,job,timeout);
    await item.click({timeout});
    const pending=await Promise.race([held.promise,delay(timeout,null,{ref:false})]);
    assert.equal(pending?.record.job.job_id,job.job_id);
    const savedLoad=pending.record.result.input.nodes[3].load_z;
    assert.equal(savedLoad,-1500);
    await pane.locator('[aria-label="workbench-rail:model"]').click({timeout});
    const input=await changeLoad(pane);
    await checkDraft(pane,input,original,job.job_id);
    const delivered=workbench.waitForEvent("requestfinished",{predicate:req=>req===pending.request,timeout});
    release.resolve();
    await delivered;
    await pane.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    await checkDraft(pane,input,original,job.job_id);
    assert.equal(await action(pane,"result").isDisabled({timeout}),true);
    await snap("history-late",workbench);
    return {preserved:await state(pane),savedLoad,loadZ:Number(await input.inputValue({timeout}))};
  } finally { release.resolve(); }
}

// A failed manual read after automation stops must not replace an edited
// draft. The following explicit retry in recoverConflict gets a healthy job.
export async function rejectInvalidArchive({pane,workbench,job,fault,snap,altered}) {
  const original=await state(pane);
  const input=await changeLoad(pane);
  const {result}=await readArchive({pane,workbench,job},timeout);
  if (fault==="node") assert.equal(result.nodes[3].id,result.nodes[2].id);
  else if (fault==="force") assert.equal(result.elements[3].axial_force,altered);
  else assert.equal(Object.hasOwn(result,"max_displacement"),false);
  await pane.waitForFunction(()=>{
    const s=window.__kyuubikiGui.state();
    return s.hasResult || s.message?.includes("HISTORY_RESULT_INVALID");
  },null,{timeout});
  await snap("history-rejected",workbench);
  const preserved=await state(pane);
  assert.deepEqual(preserved,original,"an invalid archived result must not replace the current draft");
  await pane.locator('[aria-label="workbench-rail:model"]').click({timeout});
  assert.equal(await action(pane,"result").isDisabled({timeout}),true);
  await action(pane,"model").click({timeout});
  await pane.locator('.panel-tab[data-workbench-model-tab="tree"]').click({timeout});
  await pane.locator('[data-model-tree-node="3"]').click({timeout});
  await pane.locator('[data-model-inspect="load"]').click({timeout});
  await checkDraft(pane,input,original,job.job_id);
  await snap("history-draft",workbench);
  return {preserved,loadZ:Number(await input.inputValue({timeout}))};
}

// A completed report belongs to the saved study, not to later edits of the draft.
export async function changeAfterExport({pane,hub,chosen,report,snap,workbench}) {
  const original=await state(pane);
  const input=await changeLoad(pane);
  await snap("draft",workbench);
  await checkDraft(pane,input,original,chosen.jobId);
  await hub.locator("#mission-report").click({timeout});
  await hub.waitForFunction(()=>window.__studySaves.length===3,null,{timeout});
  assert.equal(await hub.evaluate(()=>window.__studySaves[2].content),report);
}

// Delay a real, completed GET, rather than the model reply or the solver itself.
export async function holdTerminal(context,edit=tetrahedron) {
  const {workbench}=context;
  const held=Promise.withResolvers(),release=Promise.withResolvers();
  await interceptTerminalReads(context,async({job,result},request)=>{
    held.resolve({job,result,request});
    await release.promise;
  });
  return async(editor,during,snap)=>{
    const {job,result,request}=await Promise.race([held.promise,delay(30000,null,{ref:false})])??{};
    try {
      assert.ok(job,"Expected a completed job while Workbench is polling");
      assert.equal(result.input.nodes[edit.node]["load_"+edit.axis],edit.from);
      const frame=editor();
      const original=await state(frame);
      assert.equal(original.version,job.model_version_id);
      assert.equal(original.project,job.project_id);
      assert.equal(original.result,false);
      await frame.locator("[data-follow-take]").click({timeout});
      const notice=frame.locator('[data-editor-mode="manual"] [data-write-unconfirmed="solve"]');
      await notice.waitFor({timeout});
      const input=during==="view" ? null : await changeLoad(frame,edit);
      await snap("take",workbench);
      if (input) await checkDraft(frame,input,original,job.job_id,edit);
      const newer=during==="overlap" ? await saveAndRun(frame,original) : null;
      if (newer) await snap("newer",workbench);
      const delivered=workbench.waitForEvent("requestfinished",{predicate:req=>req===request,timeout});
      release.resolve();
      await delivered;
      // Wait for the browser to finish consuming the late response. The HTTP
      // handler returning does not by itself prove that React processed it.
      await frame.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      if (newer) assert.deepEqual(await state(frame),newer);
      else if (input) await checkDraft(frame,input,original,job.job_id,edit);
      else {
        await frame.waitForFunction(()=>window.__kyuubikiGui.state().hasResult,null,{timeout});
        assert.deepEqual(await state(frame),{...original,job:"completed",result:true});
      }
      // No new automation reads are authorized after handback. Neither
      // polling nor a later manual job proves the missing independent readback.
      assert.match(await notice.textContent({timeout}),/last automatic action was not verified/i);
      await snap("late",workbench);
      return {job,original,input,frame,newer};
    } finally { release.resolve(); }
  };
}

async function saveAndRun(frame,original) {
  await action(frame,"save").click({timeout});
  const panel=frame.locator('[data-workbench-research="save"]');
  await panel.locator('[data-workbench-immersive-save="save"]').click({timeout});
  await frame.waitForFunction(id=>{
    const s=window.__kyuubikiGui.state();
    return s.selectedVersionId && s.selectedVersionId!==id;
  },original.version,{timeout});
  const saved=await state(frame);
  assert.deepEqual(saved,{...original,version:saved.version,job:null,result:false});
  await panel.locator('[data-workbench-immersive-save="panel"][aria-busy="false"]').waitFor({timeout});
  assert.ok(await panel.evaluate(root=>root.contains(document.activeElement)),"save lost focus");
  await frame.page().keyboard.press("Escape");
  await panel.waitFor({state:"detached",timeout});
  await action(frame,"run").click({timeout});
  await frame.waitForFunction(()=>window.__kyuubikiGui.state().hasResult,null,{timeout:15000});
  const done=await state(frame);
  assert.deepEqual(done,{...saved,job:"completed",result:true});
  return done;
}

export async function checkLate({api,observed,hub,workbench,snap,writes,checkpoints,calls}) {
  assert.deepEqual([calls.length,writes.length,checkpoints.length],observed.newer?[1,5,2]:[1,3,1]);
  assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"stopped");
  assert.equal(await hub.locator("#mission-report").isVisible(),false);
  const {job,original}=observed;
  const {jobs}=await (await fetch(api+"/api/v1/jobs")).json();
  const initial=jobs.filter(j=>j.project_id===original.project);
  assert.equal(initial.length,observed.newer?2:1);
  assert.ok(initial.some(j=>j.job_id===job.job_id && j.status==="completed"));
  const {result}=await (await fetch(api+"/api/v1/jobs/"+job.job_id)).json();
  const {version}=await (await fetch(api+"/api/v1/model-versions/"+original.version)).json();
  assert.equal(version.payload.nodes[3].load_z,-1500);
  const baseline=physicalInput(version.payload);
  assert.deepEqual(physicalInput(result.input),baseline);
  checkTetrahedron(result.input,result,tetrahedronReference(result.input,1500,.01));
  const frame=observed.frame;
  const evidence={job,original,afterLate:await state(frame),savedLoad:version.payload.nodes[3].load_z,result,version};
  if (!observed.input) return evidence;

  const done=observed.newer ?? await saveAndRun(frame,original);
  await snap("rerun",workbench);
  assert.deepEqual([calls.length,writes.length,checkpoints.length],[1,5,2]);
  assert.equal(await hub.locator("#mission-report").isVisible(),false);
  assert.equal(await frame.locator("[data-harness-metric],[data-follow-take]").count(),0);
  assert.equal(await frame.locator('[data-write-unconfirmed="solve"]').count(),1);
  const after=await (await fetch(api+"/api/v1/jobs")).json();
  const both=after.jobs.filter(j=>j.project_id===original.project);
  assert.equal(both.length,2);
  const next=both.find(j=>j.model_version_id===done.version);
  assert.equal(next.status,"completed");
  assert.notEqual(next.job_id,job.job_id);
  assert.ok(both.some(j=>j.job_id===job.job_id && j.model_version_id===original.version));
  const consoleText=await frame.locator('[data-workbench-panel="console"]').textContent({timeout});
  assert.ok(consoleText.includes(next.job_id) && !consoleText.includes(job.job_id));
  const saved=await (await fetch(api+"/api/v1/model-versions/"+done.version)).json();
  assert.equal(saved.version.model_id,original.model);
  assert.equal(saved.version.version_number,2);
  const expected=structuredClone(baseline);
  expected.nodes[3].load_z=-1800;
  const rerun=await (await fetch(api+"/api/v1/jobs/"+next.job_id)).json();
  for(const mesh of [saved.version.payload,rerun.result.input]) {
    assert.deepEqual(physicalInput(mesh),expected);
  }
  checkTetrahedron(rerun.result.input,rerun.result,tetrahedronReference(rerun.result.input,1800,.01));
  const selected=rerun.result.nodes.find(n=>n.id==="n3");
  const magnitude=Math.hypot(selected.ux,selected.uy,selected.uz);
  const readout=frame.locator('[data-workbench-3d-readout]');
  assert.ok((await readout.textContent({timeout})).includes("|u| "+magnitude.toExponential(5)+" m"));
  const first=await (await fetch(api+"/api/v1/jobs/"+job.job_id)).json();
  assert.deepEqual(first.result,result);
  return {...evidence,done,rerun,saved:saved.version};
}
