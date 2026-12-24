// Negative controls only. Directly stage a small triangle to isolate the
// human/dispatch boundary; this is not evidence of model or Lese authorship.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { openSaved } from "./workbench-takeover-readback.shared.mjs";
import { get } from "./workbench-project-lese.shared.mjs";

const brief = {spanMm:600,loadPointMm:[300,180],modulusGPa:69,
  forcesN:[[0,-150],[40,-110]],calls:2,displacementMm:0.35,stressMPa:35};

async function prepare(page,frontend) {
  await page.goto(frontend+"/research/truss?newProject=manual&study=truss-lese&desktopLanguage=en",
    {waitUntil:"networkidle"});
  await page.waitForFunction(()=>window.__kyuubikiBeginTrussLese &&
    window.__kyuubikiGui?.state().healthStatus==="ok" && window.__kyuubikiGui.state().projectCatalogLoaded);
  const initial = await page.evaluate(()=>{
    const s=window.__kyuubikiGui.state();
    return {project:!!s.selectedProjectId,model:!!s.selectedModelId,version:!!s.selectedVersionId,
      result:!!s.hasResult,failed:!!s.projectCatalogReadFailed,mode:s.frontendRuntimeMode};
  });
  assert.deepEqual(initial,{project:false,model:false,version:false,result:false,failed:false,mode:"orchestrated_gui"});
  const session = await page.evaluateHandle(b=>window.__kyuubikiBeginTrussLese(b),brief);
  await assert.rejects(page.evaluate(b=>window.__kyuubikiBeginTrussLese(b),brief),/unavailable/);
  const fields = await session.evaluateHandle(s=>s.controls());
  const proof = await fields.evaluate(c=>{
    const ctx = {commit:f=>f()};
    c.nodes_mm.setText("[[0,0],[600,0],[300,180]]",ctx);
    c.boundary.setText("[0,1,2,69]",ctx);
    c.members.setText("[[0,1,10],[0,2,10],[1,2,10]]",ctx);
    c.run_cases.click(ctx);
    return c.receipt.read().value;
  });
  assert.equal(JSON.parse(proof).status,"prepared");
  return {session,fields,proof};
}

const invoke = (page, action, payload={}) =>
  page.evaluate(([a,p])=>window.__kyuubikiGui.invoke(a,p),[action,payload]);

const waitVersion = (page,id) => page.waitForFunction(
  id=>window.__kyuubikiGui.state().selectedVersionId===id, id);

async function recoverAndEdit(page, api, routeId, projectId, pendingWrite) {
  const url = api+"/api/v1/projects/"+projectId+"/bundle";
  const original = await get(url);
  assert.equal(original.models.length,1);
  assert.equal(original.model_versions.length,1);
  assert.equal(original.jobs.length,0);
  const [v1] = original.model_versions;
  assert.equal(v1.payload.nodes[2].load_y,-150);
  const {pending} = await invoke(page,"model/listPendingSaves");
  assert.equal(pending.length,1);
  const [{key,requestId}] = pending;
  assert.ok(routeId && requestId===routeId);
  const {checkpoint} = await invoke(page,"model/checkPendingSave",{key});
  assert.equal(checkpoint.status,"committed");
  assert.equal(checkpoint.version_id,v1.version_id);
  assert.equal(await page.evaluate(()=>window.__kyuubikiGui.state().selectedVersionId),null);
  await invoke(page,"model/openRecoveredSave",{key});
  await waitVersion(page,v1.version_id);
  const {nodes,elements} = structuredClone(v1.payload);
  nodes[2].load_y = -175;
  await invoke(page,"state/replaceTruss2dModel",{nodes,elements});
  const name = "Human revision 175 N";
  // A recovered checkpoint proves the commit, not termination of the first write.
  // The mutation gate must decline this request without queueing or discarding the edit.
  if (pendingWrite) {
    await assert.rejects(invoke(page,"model/save",{name,expected_version_id:v1.version_id}),
      /WORKBENCH_LIBRARY_WRITE_PENDING/);
  } else {
    await invoke(page,"model/acknowledgeSave",{key});
  }
  return {url,name,projectId,v1,nodes,elements};
}

async function saveDraft(page,edit) {
  const {name,v1}=edit;
  const before = await page.evaluate(()=>window.__kyuubikiGui.state());
  assert.equal(before.selectedVersionId,v1.version_id);
  const saved = await invoke(page,"model/save",{name,expected_version_id:v1.version_id});
  assert.ok(saved.ok && saved.versionId && !saved.contextChanged);
  assert.notEqual(saved.versionId,v1.version_id);
  await waitVersion(page,saved.versionId);
  return {...edit,versionId:saved.versionId};
}

async function rejectStaleSave(page,frontend,edit,errors,writes,transit) {
  const {url,versionId,v1}=edit;
  const other=await page.context().newPage();
  try {
    await openSaved(other,frontend,edit);
    const revise=async(editor,force)=>{
      const nodes=structuredClone(edit.nodes);
      nodes[2].load_y=force;
      await invoke(editor,"state/replaceTruss2dModel",{nodes,elements:edit.elements});
    };
    await revise(page,-190);
    await revise(other,-185);
    const latest=await invoke(other,"model/save",{expected_version_id:versionId});
    assert.ok(latest.ok && latest.versionId && latest.versionId!==versionId);
    const path="/api/v1/models/"+v1.model_id+"/versions/after/"+versionId;
    const before=await get(url);
    assert.equal(before.models[0].latest_version_id,latest.versionId);
    assert.equal(before.model_versions.length,3);
    assert.equal(before.model_versions.find(v=>v.version_id===latest.versionId).payload.nodes[2].load_y,-185);
    // This window is still editing the previous checkpoint. Use the actual Library button.
    await page.bringToFront();
    const panel=page.locator("section.sidebar-card").filter({
      has:page.locator('[data-workbench-library-model-page="saved"]')});
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==="POST" && r.url().includes("/versions")),
      panel.getByRole("button",{name:"Save",exact:true}).click(),
    ]);
    assert.equal(response.status(),409,"a stale manual save must not advance the library");
    assert.equal((await response.json()).error,"checkpoint_superseded");
    assert.equal(new URL(response.url()).pathname,path);
    assert.equal(await page.evaluate(()=>window.__kyuubikiGui.state().selectedVersionId),versionId);
    await page.waitForFunction(async()=>!(await window.__kyuubikiGui.invoke("model/listPendingSaves",{})).pending.length);
    const after=await get(url);
    assert.deepEqual(after.model_versions,before.model_versions);
    assert.equal(after.models[0].latest_version_id,latest.versionId);
    assert.deepEqual(writes.slice(3),[path,path]);
    const versions=transit.trace.filter(t=>t.method==="POST" && t.path===path);
    assert.deepEqual(versions.map(t=>t.status),[201,409]);
    assert.deepEqual(errors,[]);
    console.log("Two editors on v2: -185 N accepted, stale -190 N manual save refused with 409, no extra version.");
  } finally { await other.close(); }
}

async function verifyLatest(page, frontend, edit) {
  const {url,name,projectId,v1,versionId,nodes,elements}=edit;
  const verifySelection = async () => {
    const s=await page.evaluate(()=>window.__kyuubikiGui.state());
    assert.equal(s.selectedProjectId,projectId);
    assert.equal(s.selectedModelId,v1.model_id);
    assert.equal(s.selectedVersionId,versionId);
    assert.equal(s.loadedModelName,name);
    assert.equal(s.hasResult,false);
    assert.deepEqual((await invoke(page,"model/listPendingSaves")).pending,[]);
  };
  await verifySelection();
  await openSaved(page,frontend,edit);
  await verifySelection();
  const bundle=await get(url);
  assert.equal(bundle.models.length,1);
  assert.equal(bundle.models[0].latest_version_id,versionId);
  assert.equal(bundle.model_versions.length,2);
  assert.equal(bundle.jobs.length,0);
  assert.deepEqual(bundle.model_versions.find(v=>v.version_id===v1.version_id),v1);
  const last=bundle.model_versions.find(v=>v.version_id===versionId);
  assert.equal(last.version_number,2);
  assert.equal(last.model_id,v1.model_id);
  assert.deepEqual(last.payload.nodes,nodes);
  assert.deepEqual(last.payload.elements,elements);
}

async function withReplyHeld({page,context,frontend,api,pause,take,writes,errors,transit,committed,close}) {
  await page.goto(frontend+"/?newProject=manual",{waitUntil:"networkidle"});
  assert.equal(await page.evaluate(()=>typeof window.__kyuubikiBeginTrussLese),"undefined");
  const first = await prepare(page,frontend);
  await pause.click();
  assert.equal(await first.session.evaluate(s=>s.status().paused),true);
  await pause.click();
  assert.equal(await first.session.evaluate(s=>s.status().paused),false);
  await page.keyboard.press("Escape");
  await page.locator('[data-editor-mode="manual"]').waitFor();
  assert.equal(await first.session.evaluate(s=>s.next),null);
  await assert.rejects(first.fields.evaluate(c=>c.receipt.read()),/context_changed|inactive/);
  await assert.rejects(first.session.evaluate((s,text)=>s.confirm(text),first.proof),/context_changed/);
  assert.deepEqual(writes,[]);
  const second=await prepare(page,frontend);
  const issued=page.waitForRequest(req=>req.method()==="POST" &&
    /^\/api\/v1\/projects\/[\w-]+\/models$/.test(new URL(req.url()).pathname));
  await pause.click();
  const completion = second.session.evaluate((s,text)=>s.confirm(text),second.proof)
    .then(()=>"unexpected success",error=>error.message);
  await page.waitForTimeout(200);
  assert.deepEqual(writes,[]);
  await pause.click();
  let timer, requestId, projectId, draft;
  try {
    const event=await Promise.race([committed,completion,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("no save observed")),15000);
    })]);
    assert.equal(event.path,writes[1]);
    const request=await issued;
    requestId=request.postDataJSON().request_id;
    assert.equal(createHash("sha256").update(request.postDataBuffer()).digest("hex"),event.requestSha256);
    assert.equal(await second.session.evaluate(s=>s.status().pending),"save");
    await take.click();
    await page.locator('[data-editor-mode="manual"] [data-write-unconfirmed="save"]').waitFor();
    assert.equal(writes.length,2);
    const match = /^\/api\/v1\/projects\/([\w-]+)\/models$/.exec(writes[1]);
    projectId=match[1];
    if (close) await page.close();
    else {
      draft=await recoverAndEdit(page,api,requestId,projectId,true);
      assert.ok(await page.locator('[data-write-unconfirmed="save"]').isVisible(),
        "opening the recovered model does not end the original in-flight write");
    }
    assert.equal(event.released,undefined);
  } finally {
    clearTimeout(timer);
    assert.equal(transit.release(),true);
  }
  const outcome=await completion;
  if (close) {
    assert.match(outcome,/closed|context_changed/);
    page=await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(frontend+"/?newProject=blank&desktopLanguage=en",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiGui?.state().projectCatalogLoaded);
    draft=await recoverAndEdit(page,api,requestId,projectId,false);
  } else {
    assert.match(outcome,/context_changed/);
    assert.ok((await committed).sent,"a late response must actually reach the frontend service");
    assert.equal(await second.session.evaluate(s=>s.status().pending),null,
      "the matching late save receipt must retire the warning, not restore control");
    await page.locator('[data-write-unconfirmed="save"]').waitFor({state:"detached"});
    assert.equal(await page.locator('[data-editor-mode="manual"]').count(),1);
    assert.equal(await second.session.evaluate(s=>s.status().active),false);
    await assert.rejects(second.session.evaluate((s,text)=>s.confirm(text),second.proof),/context_changed/);
  }
  assert.equal(writes.length,2,"reconciliation and blocked writes must not replay");
  const recovered=await saveDraft(page,draft);
  await verifyLatest(page,frontend,recovered);
  assert.deepEqual(writes,["/api/v1/projects","/api/v1/projects/"+projectId+"/models",
    "/api/v1/models/"+draft.v1.model_id+"/versions/after/"+draft.v1.version_id]);
  assert.deepEqual(errors,[]);
  const trace=transit.trace.filter(e=>e.method==="POST" && e.path!=="/api/v1/security-events");
  assert.deepEqual(trace.map(e=>e.path),writes);
  assert.ok(trace.every(e=>e.status>=200 && e.status<300));
  console.log(close ? "Reply lost: closed the page mid-save, reconciled the exact request after reopen."
    : "Paused: 0 writes. Human draft survived the late receipt.",
    "Reopened -175 N after -150 N. 1 project, 1 model, 2 versions, 0 solves, no replay.");
  if (!close) await rejectStaleSave(page,frontend,recovered,errors,writes,transit);
}

for (const close of [false,true]) {
  // The standalone Lese trial intentionally requires a fresh, empty research library.
  const gate=Promise.withResolvers();
  await withStudyServices(async ({frontend,api,transit})=>{
    const browser = await launchStudyBrowser();
    try {
      const context=await browser.newContext();
      const page=await context.newPage();
      page.setDefaultTimeout(10000);
      const writes=[], errors=[];
      context.on("weberror",event=>errors.push(event.error().message));
      context.on("request",request=>{
        const url=new URL(request.url());
        if (!["GET","HEAD","OPTIONS"].includes(request.method()) && url.pathname!=="/api/v1/security-events") {
          assert.equal(request.method(),"POST");
          writes.push(url.pathname);
        }
      });
      await withReplyHeld({frontend,api,context,page,writes,errors,transit,close,committed:gate.promise,
        pause:page.locator("[data-follow-pause]"),take:page.locator("[data-follow-take]")});
    } finally { await browser.close(); }
  },{requiredSolver:"solve_truss_2d",onSaveHeld:gate.resolve});
}
