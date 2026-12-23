// New browser, new service lifetime. A fresh model gets a capability card,
// not project IDs or a replay of the first browser's mutations.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { leseWorker } from "./leselang-version.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";
import { controlProgram } from "./workbench-leselang-projection-author.shared.mjs";
import { get, isDriftAudit } from "./workbench-project-lese.shared.mjs";

async function checkWorkingInput(page,study,selected) {
  const [name,loads] = study === "beam_1d"
    ? selected ? ["Probe ×1.5","n2 · Fy -1.5 N · Mz -0.03 N·m · b0 · qy -2.1 N/m · +1"]
      : ["Probe ×1","n2 · Fy -1 N · Mz -0.02 N·m · b0 · qy -1.4 N/m · +1"]
    : selected ? ["Case R","n2 · Fx 120 N · Fy -1 N"] : ["Case H","n2 · Fx 35 N · Fy 0.7 N"];
  const bar = page.locator("[data-working-case]");
  await bar.waitFor({state:"visible",timeout:4000});
  const visible = await bar.locator("bdi").allInnerTexts();
  assert.deepEqual(visible,[name,loads]);
  assert.equal(await bar.getAttribute("data-working-case"),name);
  assert.ok(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
    [...el.children].every(child=>child.scrollWidth<=child.clientWidth+1)), "clipped working input");
  return {name,loads};
}

async function withVm(page,root,events,callback) {
  const dist = path.resolve(root, "packages/javascript/dist");
  const {createNodeAgentTransport} = await import(pathToFileURL(path.join(dist,"node/index.js")));
  const endpoint = {window:"workbench", epoch:randomUUID()};
  const carrier = createNodeAgentTransport({executable:leseWorker(root), catalog:raw=>raw});
  const bridge = await routeLeselangBridge(page,page.url(),dist);
  async function execute(controls,script,readOnly) {
    try {
      const result = await runGrantedLese({controls, carrier, endpoint, sdk:bridge.sdk, program:script.program});
      const {receipt,ops} = checkLeseReceipt(result,readOnly);
      events.push({at:new Date(), file:script.file, sha256:script.sha256, receipt, ops});
      return {text:result.report.result.value, receipt, ops};
    } finally { await controls.dispose(); }
  }
  try { return await callback(execute); }
  finally { await carrier.close(endpoint); await bridge.close(); }
}

// Exercise the same host controller from a second source while an automation
// proposal is waiting. Returning to identical loads must not revive its grant.
async function challengeStaleRestore(page,{undo,proposal,getBatch,study,label,snap}) {
  const other=study==="beam_1d" ? "Probe ×2" : "Case M";
  const first=(await getBatch()).contextId;
  async function switchInput(name) {
    const {contextId}=await getBatch();
    const {changed}=await page.evaluate(p=>window.__kyuubikiGui.invoke("state/applyLoadCase",p),
      {name,contextId,runId:null});
    assert.equal(changed,true);
    await page.waitForFunction(target=>document.querySelector("[data-working-case]")?.dataset.workingCase===target,
      name,{timeout:4000});
    return (await getBatch()).contextId;
  }
  const middle=await switchInput(other);
  const latest=await switchInput(label.name);
  assert.equal(new Set([first,middle,latest]).size,3);
  const refusal=await undo.evaluate(async (v,text)=>{
    try { await v.confirm(text); return "accepted"; }
    catch (e) { return e.message; }
  },proposal.text);
  assert.equal(refusal,"case_undo:edit_changed");
  await assert.rejects(undo.evaluate((v,text)=>v.confirm(text),proposal.text),/case_undo:receipt/);
  await assert.rejects(undo.evaluate(v=>v.observe()),/case_undo:unconfirmed/);
  assert.equal((await getBatch()).contextId,latest);
  assert.deepEqual(await checkWorkingInput(page,study,true),label);
  await snap(page,"stale-rejected");
  // The operator's most recent undo entry must still point to the middle edit.
  await page.evaluate(()=>window.__kyuubikiGui.invoke("history/undo",{}));
  await page.waitForFunction(name=>document.querySelector("[data-working-case]")?.dataset.workingCase===name,
    other,{timeout:4000});
  const result=await getBatch();
  assert.ok(![first,middle,latest].includes(result.contextId));
  assert.equal(result.runId,null);
  await snap(page,"manual-undo");
  return {source:"fixed-script + independent editor commands",refusal,first,middle,latest,
    initial:label.name,afterRejection:label.name,afterOperatorUndo:other,finalContextId:result.contextId};
}

// Use a fresh grant, not the open grant, to stage the physical input of
// exactly one prior result. Treat a difference as a reason to stop, not solve.
async function chooseWorkingCase(page,{api,report,author,run,snap,observed,challenge=false}) {
  const {projectId,modelId,selectedVersionId:versionId}=report.editor;
  const getBatch=()=>page.evaluate(()=>window.__kyuubikiGui.state().loadCaseBatch);
  const {contextId}=await getBatch();
  const rows=report.cases;
  const grant={projectId,modelId,versionId,contextId,names:rows.map(row=>row.name)};
  const key=i=>"load_"+(i+1);
  const ranked=rows.map((row,i)=>({key:key(i),mm:row.maxDisplacement*1000,MPa:row.maxStress/1e6,i}));
  const beam=report.study==="beam_1d";
  const wanted=ranked.filter(r=>!beam || r.mm>0.59).sort((a,b)=>beam?a.mm-b.mm:b.MPa-a.MPa)[0];
  // The tie at +/-1 does not change the target. The task must be unambiguous.
  assert.equal(ranked.filter(r=>beam?r.mm===wanted.mm:r.MPa===wanted.MPa).length,1);
  const mission=beam ? "Stage the smallest displacement that strictly exceeds the service displacement limit." :
    "Stage the case with the highest stress, regardless of which case deflects the most.";
  const observation=Object.fromEntries(ranked.map(({key,mm,MPa})=>[key,{mm,MPa}]));
  const available=Object.fromEntries([...ranked.map(({key})=>[key,"click"]),["receipt","observe"]]);
  const visit=await page.evaluateHandle(g=>window.__kyuubikiApplyCaseLeseVisit(g),grant);
  try {
    const plan=author ? await author.write({
      stage:"stage",mission,task:"Click exactly one load from the table, then return receipt. "+
        (beam?"Pick the smallest mm strictly greater than the limit 0.59 mm.":"Use MPa, not mm."),
      available,observation,
    }) : controlProgram(wanted.key);
    const option=await run(await visit.evaluateHandle(v=>v.controls),plan,false);
    assert.equal(option.receipt.phase,"prepared");
    assert.equal(option.receipt.choice,wanted.key);
    assert.deepEqual(option.ops.filter(([op])=>op==="gui.click"),[["gui.click",wanted.key]]);
    assert.equal((await getBatch()).contextId,contextId);
    const row=rows[wanted.i];
    const {job,result}=await get(api+"/api/v1/jobs/"+row.jobId);
    assert.equal(job.status,"completed");
    assert.equal(job.project_id,projectId);
    assert.equal(job.job_id,row.jobId);
    assert.equal(job.worker_id,row.workerId);
    const confirmation=await visit.evaluate((v,[text,input])=>v.confirm(text,input),[option.text,result.input]);
    const reply=await run(await visit.evaluateHandle(v=>v.observe()),observed,true);
    assert.equal(reply.text,confirmation);
    assert.equal(reply.receipt.phase,"applied");
    assert.equal(reply.receipt.choice,wanted.key);
    const updated=await getBatch();
    assert.notEqual(updated.contextId,contextId);
    assert.equal(updated.runId,null);
    assert.equal(updated.status,"idle");
    const label=await checkWorkingInput(page,report.study,true);
    assert.equal(label.name,row.name);
    await snap(page,"applied");
    const undo=await visit.evaluateHandle((v,proof)=>v.grantRestore(proof),reply.text);
    let restored;
    try {
      const program=author ? await author.write({
        stage:"restore",mission:"Return to the pre-inspection input. Do not save or solve.",
        task:"Propose restoring just the inspected load. Click the single allowed button then return receipt.",
        available:{restore_load:"click",receipt:"observe"},
      }) : controlProgram("restore_load");
      const proposal=await run(await undo.evaluateHandle(v=>v.controls),program,false);
      assert.equal(proposal.receipt.phase,"prepared");
      assert.deepEqual(proposal.ops.filter(([op])=>op==="gui.click"),[["gui.click","restore_load"]]);
      assert.equal((await getBatch()).contextId,updated.contextId);
      if (challenge) return await challengeStaleRestore(page,{undo,proposal,getBatch,study:report.study,label,snap});
      const proof=await undo.evaluate((v,text)=>v.confirm(text),proposal.text);
      const after=await run(await undo.evaluateHandle(v=>v.observe()),observed,true);
      assert.equal(after.text,proof);
      assert.equal(after.receipt.phase,"restored");
      assert.equal(after.receipt.count,rows.length);
      assert.notEqual((await getBatch()).contextId,updated.contextId);
      restored=after.receipt;
    } finally {
      await undo.evaluate(v=>v.close());
      await undo.dispose();
    }
    return {choice:wanted.key,name:row.name,id:row.jobId,worker:job.worker_id,restored,label,
      displacementMm:wanted.mm,stressMPa:wanted.MPa,input:result.input,receipt:reply.receipt};
  } finally {
    await visit.evaluate(v=>v.close());
    await visit.dispose();
  }
}

async function readSaved(page, {author,grant}, execute) {
  const mission = "Reopen the single approved saved load-case set. Do not modify, save or solve.";
  let visit;
  try {
    visit = await page.evaluateHandle(g=>window.__kyuubikiReopenCasesLeseVisit(g),grant);
    const opener = author ? await author.write({
      stage:"reopen",mission,task:"Click the single available button exactly once, then return the updated receipt value.",
      available:{open_saved_cases:"click",receipt:"observe"},
    }) : {file:"open-saved-cases.lese",program:await readFile(
      new URL("../../apps/frontend/examples/leselang/open-saved-cases.lese",import.meta.url),"utf8")};
    const proposal = await execute(await visit.evaluateHandle(v=>v.controls),opener,false);
    assert.deepEqual(proposal.ops.filter(([op])=>op==="gui.click"),[["gui.click","open_saved_cases"]]);
    assert.equal(proposal.receipt.phase,"prepared");
    assert.equal(await page.evaluate(()=>window.__kyuubikiGui.state().selectedVersionId),null);
    const confirmed = await visit.evaluate((v,text)=>v.confirm(text),proposal.text);
    const reader = author ? await author.write({
      stage:"verify",mission,task:"Read the current receipt and return its value. No writes.",
      available:{receipt:"observe"},
    }) : controlProgram(null);
    const readback = await execute(await visit.evaluateHandle(v=>v.observe()),reader,true);
    assert.equal(readback.text,confirmed);
    assert.equal(readback.receipt.phase,"reopened");
    assert.equal(readback.receipt.study,grant.study);
    assert.equal(readback.receipt.count,grant.count);
    assert.equal(readback.receipt.runId,null);
    await assert.rejects(visit.evaluate((v,text)=>v.confirm(text),proposal.text),/reopen:blank_required/);
    return {receipt:readback.receipt,reader};
  } finally {
    if(visit) {
      await visit.evaluate(v=>v.close());
      await visit.dispose();
    }

  }
}

export async function verifyEditorReopen({frontend,api,report,before,root,author,save,snap}) {
  const {projectId,modelId,selectedVersionId:versionId} = report.editor;
  const grant = {projectId,modelId,versionId,study:report.study,count:report.cases.length};
  const browser = await launchStudyBrowser();
  const page = await browser.newPage({viewport:{width:1440,height:920},serviceWorkers:"block"});
  const opened = {start:new Date(),grant,verified:false,writes:[],events:[],audits:[]};
  page.on("request",q=>{
    if(["GET","HEAD","OPTIONS"].includes(q.method())) return;
    const url = new URL(q.url());
    if(isDriftAudit(q,url)) opened.audits.push("governance/runtime-drift");
    else opened.writes.push(url.pathname);
  });
  try {
    await page.goto(frontend+"/?newProject=blank",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiReopenCasesLeseVisit && window.__kyuubikiGui.state().projectCatalogLoaded);
    const readEditor = () => page.evaluate(()=>{
      const {studyKind,selectedProjectId,selectedModelId,selectedVersionId,activeMaterial,loadCaseBatch,jobStatus,hasResult}
        = window.__kyuubikiGui.state();
      return {studyKind,selectedProjectId,selectedModelId,selectedVersionId,activeMaterial,loadCaseBatch,jobStatus,hasResult};
    });
    opened.initial = await readEditor();
    const {receipt,reader} = await withVm(page,root,opened.events,run=>readSaved(page,{author,grant},run));
    const current = opened.current = await readEditor();
    const {payload} = before.model_versions.find(v=>v.version_id===versionId);
    assert.equal(current.studyKind,report.study);
    assert.equal(current.selectedProjectId,projectId);
    assert.equal(current.selectedModelId,modelId);
    assert.equal(current.selectedVersionId,versionId);
    assert.equal(current.activeMaterial,payload.material);
    assert.equal(receipt.nodes,payload.nodes.length);
    assert.equal(receipt.members,payload.elements.length);
    assert.equal(current.loadCaseBatch.runId,null);
    assert.ok(!current.hasResult && !current.jobStatus);
    const {cases} = await page.evaluate(()=>window.__kyuubikiGui.invoke("state/listLoadCases",{}));
    opened.cases = cases;
    assert.deepEqual(cases.map(c=>c.name),report.cases.map(r=>r.name));
    opened.label=await checkWorkingInput(page,report.study,false);
    await snap(page,"reopened");
    const clean=()=>get(api+"/api/v1/projects/"+projectId+"/bundle");
    const preEdit = await clean();
    for(const key of ["models","model_versions","jobs","results"]) assert.deepEqual(preEdit[key],before[key]);
    assert.deepEqual(opened.writes,[]);
    opened.restoredAt=new Date();
    opened.choice=await withVm(page,root,opened.events,run=>
      chooseWorkingCase(page,{api,report,author,run,snap,observed:reader}));
    opened.undone=await readEditor();
    assert.equal(opened.undone.selectedVersionId,versionId);
    assert.equal(opened.undone.loadCaseBatch.total,grant.count);
    assert.equal(opened.undone.loadCaseBatch.runId,null);
    opened.undoLabel=await checkWorkingInput(page,report.study,false);
    assert.deepEqual(opened.undoLabel,opened.label);
    await snap(page,"undone");
    if (!author) {
      opened.challengeEvents=[];
      opened.challenge=await withVm(page,root,opened.challengeEvents,run=>
        chooseWorkingCase(page,{api,report,run,snap:async (p,name)=>snap(p,"challenge-"+name),
          observed:reader,challenge:true}));
    }
    const after = await get(api+"/api/v1/projects/"+projectId+"/bundle");
    for(const key of ["models","model_versions","jobs","results"]) assert.deepEqual(after[key],before[key]);
    assert.deepEqual(opened.writes,[]);
    opened.verified=true;
    console.log("Editor restored",current.studyKind,receipt.count,"cases, one local edit undone; no project writes");
  } catch(error) {
    await snap(page,"failed-reopen").catch(()=>{});
    throw error;
  } finally {
    opened.end = new Date();
    opened.author = author?.summary();
    await browser.close();
    await save("editor-reopened",opened);
  }
}
