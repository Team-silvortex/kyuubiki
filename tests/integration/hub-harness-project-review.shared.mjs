import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { pendingStep } from "./playwright-browser.shared.mjs";
import { assertRetainedTrials, bundle, firstArchivedTrial } from "./hub-harness-cold-audit.shared.mjs";

const shellOrigin="http://tauri.localhost", editorOrigin="http://127.0.0.1:3000";

// Keep both real PATCH requests pending until both workbenches have checked
// the same three jobs. Let the service, not the fixture, arbitrate the claim.
export async function raceClaims(reopen) {
  const contenders=new Set();
  let release;
  const ready=new Promise(resolve=>{release=resolve});
  async function barrier(stage) {
    assert.ok(!contenders.has(stage));
    contenders.add(stage);
    if (contenders.size===2) release();
    let timer;
    try {
      await Promise.race([ready,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error("other editor missed the checkpoint")),15000);
      })]);
    } finally {clearTimeout(timer);}
  }
  const visits=await Promise.allSettled(["A","B"].map(id=>reopen("race-"+id,barrier)));
  for (const outcome of visits) if (outcome.status==="rejected") throw outcome.reason;
  assert.equal(contenders.size,2);
  const winners=visits.map(v=>v.value).filter(Boolean);
  assert.equal(winners.length,1);
  return winners[0];
}

// Both visits have a separate approval. Keep a previous planner's reply
// in flight until another client has durably concluded under a new limit.
export async function lateSelection(suite,reopen) {
  const pending=pendingStep(), release=pendingStep();
  const late=reopen("old-plan",async()=>{
    pending.resolve();
    await release.wait("revised conclusion",60000);
  });
  let report,committed;
  try {
    await Promise.race([pending.wait("old proposal",30000),late]);
    report=await reopen("after");
    committed=await bundle(suite,report.jobGroup);
  } finally {
    release.resolve();
    await late;
  }
  const after=await bundle(suite,report.jobGroup);
  assert.deepEqual(after.lese,committed.lese);
  assert.deepEqual(after.jobs,committed.jobs);
  assertRetainedTrials(committed,after);
  return report;
}

export async function supersede(suite,first) {
  const {model_id,version_id}=first.model_versions[0];
  const read=await fetch(suite.api+"/api/v1/model-versions/"+version_id,{redirect:"error"});
  assert.ok(read.ok);
  const {version}=await read.json();
  assert.equal(version.payload.nodes[2].load_y,-120);
  version.payload.nodes[2].load_y=-120.12;
  const write=await fetch(suite.api+"/api/v1/models/"+model_id+"/versions/after/"+version_id,{
    method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({request_id:crypto.randomUUID(),payload:version.payload}),
  });
  assert.ok(write.ok,"manual edit: "+write.status);
  const {version:changed}=await write.json();
  assert.equal(changed.version_number,2);
  assert.equal(changed.payload.nodes[2].load_y,-120.12);
  return changed.version_id;
}
// Insert a limit strictly between the first actual reading and its short
// display. Merely testing a rounded value equal to the limit misses this case.
async function checkReviewPrecision(form,project) {
  const first=firstArchivedTrial(project);
  const mm=project.results.find(r=>r.job_id===first.jobId).result.max_displacement*1000;
  const rounded=Number(mm.toPrecision(8));
  const between=(mm+rounded)/2;
  assert.ok(Math.min(mm,rounded)<between && between<Math.max(mm,rounded));
  const trial=form.locator('[data-limit-trial="1"]');
  await form.locator("input").fill(String(between));
  assert.equal(await trial.locator("bdi").innerText(),mm+" mm");
  assert.equal(await trial.locator("span").innerText(),mm<=between?"Within":"Within → Over");
  assert.ok(await form.locator("[data-apply-limit]").isEnabled());
}

export async function fillLimitReview(view,revision,firstRounds,project) {
  const form=view.locator("[data-harness-review]");
  await form.waitFor({timeout:25000});
  const limit=form.locator("input");
  const apply=form.locator("[data-apply-limit]");
  for (const invalid of ["0","-1","0.45"]) {
    await limit.fill(invalid);
    assert.ok(await apply.isDisabled());
  }
  if (project) await checkReviewPrecision(form,project);
  const draft=String(revision);
  await limit.fill(draft);
  assert.equal(await form.locator("li[data-changed]").count(),1);
  assert.match(await form.locator("li[data-changed]").innerText(),revision===.47?/#3[\s\S]+Over → Within/:/#2[\s\S]+Within → Over/);
  assert.match(await form.innerText(),new RegExp("API × "+(10-firstRounds)+" · Solves × 3"));
  assert.ok(await apply.isEnabled());
  return {form,limit,apply,draft};
}

async function captureGuide(locator,name) {
  if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS==="1")
    await locator.screenshot({path:fileURLToPath(new URL("../../docs/assets/screenshots/"+name+".png",import.meta.url))});
}

// Only desktop IPC is substituted. Route the normal editor to this probe's
// disposable runtime. Refuse (and record) any attempt to change the project.
// Interrupt at delivery of the real editor receipt. Never synthesize the
// receipt or alter the relative order of other IPC messages.
export async function stopAtClaim(hub,when) {
  await hub.evaluate(order=>{
    const receive=window.receiveVisit;
    window.receiveVisit=event=>{
      if (event.type!=="event" || event.data?.type!=="checkpointClaimed") return receive(event);
      window.receiveVisit=receive;
      const stop=document.getElementById("mission-stop");
      if (order==="after") receive(event);
      stop.click();
      window.stoppedAtClaim=stop.disabled;
      if (order==="before") receive(event);
    };
  },when);
}

async function readListedJob(frame,shell,job,record,action) {
  const id=job.job_id, timeout=6500;
  const [response]=await Promise.all([
    shell.waitForResponse(r=>r.request().method()==="GET" && new URL(r.url()).pathname==="/api/v1/jobs/"+id,{timeout}),
    action.click({timeout}),
  ]);
  assert.equal(response.status(),200);
  const payload=await response.json();
  for (const key of ["job_id","model_version_id","project_id"]) assert.equal(payload.job[key],job[key],key);
  assert.equal(payload.result.max_displacement,record.max_displacement);
  const receipt=frame.locator('[data-workbench-research="receipt"][data-phase="completed"]').filter({hasText:id});
  await receipt.waitFor({timeout});
  const state=await frame.evaluate(()=>{
    const s=window.__kyuubikiGui.state();
    return [s.selectedProjectId,s.selectedModelId,s.selectedVersionId,s.studyKind,s.jobStatus,s.hasResult];
  });
  assert.deepEqual(state,[job.project_id,null,null,"truss_3d","completed",true]);
  const panel=frame.locator('[data-workbench-panel="console"]');
  const toggle=panel.locator('[data-workbench-report-toggle="true"]');
  if (await toggle.getAttribute("aria-expanded",{timeout})==="false") await toggle.click({timeout});
  const rows=panel.locator(".table-like__row--wide").filter({has:frame.locator("strong")});
  const displayed=[];
  for (const element of record.elements) {
    const row=rows.filter({has:frame.locator("strong",{hasText:new RegExp("^"+element.index+"$")})});
    const value=row.locator("span").nth(1);
    await value.scrollIntoViewIfNeeded({timeout});
    const stress=await value.innerText({timeout});
    assert.equal(stress,element.stress.toExponential(3));
    displayed.push(stress);
  }
  return {jobId:id,version:job.model_version_id,displayed};
}

async function selectInWorkbench(hub,frontend,projectId,otherId,snap,archive,confirm) {
  const shell=await hub.context().newPage(), errors=[], reads=[];
  shell.setDefaultTimeout(16_000);
  shell.on("pageerror",error=>errors.push(error.message.slice(0,150)));
  try {
    for (const script of ["project-handoff.js","shared/model-handoff.js"]) {
      const path=fileURLToPath(new URL("../../apps/workbench-gui/ui/"+script,import.meta.url));
      await shell.route(shellOrigin+"/"+script,route=>route.fulfill({path,contentType:"text/javascript"}));
    }
    await shell.route(shellOrigin+"/",route=>route.fulfill({contentType:"text/html",
      body:'<style>body {margin:0} iframe {border:0;width:100%;height:100%}</style><iframe title="Workbench"></iframe>'}));
    await shell.route(editorOrigin+"/**",async route=>{
      const req=route.request(), {pathname,search}=new URL(req.url());
      if (pathname==="/api/v1/security-events" && req.method()==="POST") return route.fulfill({status:204});
      if (req.method()!=="GET" || req.headers().authorization) {
        errors.push(req.method()+" "+pathname);
        return route.abort();
      }
      if (pathname.startsWith("/api/")) reads.push(pathname);
      const response=await route.fetch({url:frontend+pathname+search,maxRedirects:0});
      try { await route.fulfill({response}); } finally { await response.dispose(); }
    });
    await shell.goto(shellOrigin);
    await shell.locator("iframe").evaluate((el,url)=>{el.src=url+"/?desktopLayout=1";},editorOrigin);
    const frame=await (await shell.locator("iframe").elementHandle()).contentFrame();
    await frame.waitForFunction(()=>window.__kyuubikiGui?.state()?.projectCatalogLoaded===true);
    await frame.evaluate(async id=>{
      const gui=window.__kyuubikiGui;
      if (gui.state().selectedProjectId!==id) await gui.invoke("project/select",{projectId:id});
    },otherId);
    await frame.waitForFunction(id=>window.__kyuubikiGui.state().selectedProjectId===id,otherId);
    const before=await frame.evaluate(()=>window.__kyuubikiGui.state().selectedProjectId);
    await shell.bringToFront();
    const refreshed=reads.filter(path=>path==="/api/v1/projects").length;
    const replies=await shell.evaluate(async ({projectId,editorOrigin})=>{
      const {installProjectHandoff}=await import("/project-handoff.js");
      const replies=[];
      const activate=installProjectHandoff(document.querySelector("iframe"),async(command,payload)=>{
        if (command==="claim_project_handoff") return {id:"manual-review",projectId,expires:Date.now()+10_000};
        if (command!=="finish_project_handoff") throw Error(command);
        replies.push(payload);
      },id=>replies.push(id),editorOrigin);
      await activate();
      return replies;
    },{projectId,editorOrigin});
    assert.deepEqual(replies,[{id:"manual-review",selected:projectId},projectId]);
    assert.ok(reads.filter(path=>path==="/api/v1/projects").length>refreshed,"catalog not rechecked");
    const selected=await frame.evaluate(()=>window.__kyuubikiGui.state().selectedProjectId);
    assert.equal(selected,projectId);
    await frame.locator('[aria-label="workbench-rail:library"]').click();
    await frame.locator('[data-workbench-library-tab="projects"]').click();
    const picker=frame.locator('[data-workbench-library-project-field="selection"]');
    await picker.waitFor();
    assert.equal(await picker.inputValue(),projectId);
    await snap("project",shell);
    await frame.locator('[data-workbench-library-tab="results"]').click();
    const results=frame.locator("[data-workbench-history-job-id]");
    const scope=frame.locator('[data-workbench-sidebar-section="library"] .sidebar-card--compact').filter({hasText:projectId});
    await scope.locator("button:enabled").waitFor();
    await results.nth(1).waitFor();
    const visibleJobs=await results.locator("strong").allInnerTexts();
    assert.deepEqual(await results.locator("bdi").allTextContents(),visibleJobs.map(()=>projectId));
    assert.deepEqual(visibleJobs,await results.evaluateAll(rows=>rows.map(el=>el.dataset.workbenchHistoryJobId)));
    assert.ok(await results.locator("strong").evaluateAll(labels=>labels.every(el=>el.scrollWidth<=el.clientWidth+1)));
    await snap("history",shell);
    await captureGuide(frame.locator('[data-workbench-sidebar-section="library"]'),"workbench-verified-history");
    assert.equal(await frame.evaluate(()=>window.__kyuubikiGui.state().hasResult),false);
    assert.equal(reads.filter(path=>path.startsWith("/api/v1/jobs/")).length,0);
    await confirm(selected);
    const opened=[];
    for (const [i,id] of visibleJobs.entries()) {
      const job=archive.jobs.find(j=>j.job_id===id);
      const record=archive.results.find(r=>r.job_id===id);
      assert.ok(job && record);
      if (i>0) {
        // Loading a saved study returns to Tools. Reopen Results like a user
        // and find the original ID again after the fresh history request.
        await frame.locator('[aria-label="workbench-rail:library"]').click();
        await frame.locator('[data-workbench-library-tab="results"]').click();
        await scope.locator("button:enabled").waitFor();
      }
      const action=i===0 ? scope.locator("button:enabled") :
        results.filter({has:frame.locator("strong",{hasText:new RegExp("^"+id+"$")})});
      opened.push(await readListedJob(frame,shell,job,record.result,action));
      await snap("read-job-"+(i+1),shell);
    }
    assert.notDeepEqual(opened[0].displayed,opened[1].displayed);
    assert.deepEqual(errors,[]);
    return {before,selected,replies,reads,visibleJobs,opened};
  } finally {
    await shell.close();
    await hub.bringToFront();
  }
}

export async function verifyManualReview({hub,suite,projectId,archive,snap,status,calls,writes}) {
  const {jobs}=archive;
  // An empty decoy prevents selecting the only project by default from passing.
  const other=await fetch(suite.api+"/api/v1/projects",{method:"POST",redirect:"error",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Unrelated empty project"})});
  assert.equal(other.status,201);
  const otherId=(await other.json()).project.project_id;
  assert.ok(otherId && otherId!==projectId);
  const button=hub.locator("#mission-project"), notices=hub.locator("#mission-status");
  const started=pendingStep(), release=pendingStep();
  const launches=[], original={calls:calls.length,writes:writes.length};
  assert.ok(await button.isVisible());
  await hub.exposeFunction("manualProjectRequest",async payload=>{
    launches.push(payload);
    if (launches.length===1) {
      started.resolve();
      return release.wait("manual project selection",36_000);
    }
    throw Error("unexpected duplicate");
  });
  await hub.evaluate(()=>{
    const bridge=window.__TAURI__.core, invoke=bridge.invoke;
    bridge.invoke=(command,payload)=>command==="launch_workbench_gui" ?
      window.manualProjectRequest(payload) : invoke(command,payload);
  });
  await button.click();
  await started.wait("explicit review command");
  let review;
  try {
    assert.deepEqual(launches,[{projectId}]);
    assert.ok(await button.isDisabled());
    await button.evaluate(el=>el.click());
    assert.equal(await notices.textContent(),status);
    review=await selectInWorkbench(hub,suite.frontend,projectId,otherId,snap,archive,async selected=>{
      release.resolve(selected);
      await hub.locator("#mission-project-note[data-confirmed]").waitFor({timeout:5000});
    });
    assert.deepEqual([...review.visibleJobs].sort(),jobs.map(job=>job.job_id).sort());
  } finally {
    if (!review) release.resolve(null);
  }
  await hub.locator("#mission-project:enabled").waitFor();
  assert.deepEqual(launches,[{projectId}]);
  assert.equal(await notices.textContent(),status);
  const note=hub.locator("#mission-project-note[data-confirmed]");
  assert.ok(await note.isVisible());
  assert.equal(await note.textContent(),"Workbench confirmed project "+projectId+". No result was loaded. Match job IDs in History → Results.");
  assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"failed");
  assert.ok(await hub.locator("#mission-report").isHidden());
  assert.deepEqual({calls:calls.length,writes:writes.length},original);
  await snap("selected",hub);
  const trials=hub.locator("#mission-stage li details");
  assert.equal(await trials.count(),jobs.length);
  const checked=[];
  for (const trial of await trials.all()) {
    const summary=trial.locator("summary");
    const label=summary.locator(".verified-job");
    assert.ok(await label.isVisible());
    await summary.click();
    const ids=await trial.locator("small").last().innerText();
    const job=jobs.find(row=>ids.endsWith(" / "+row.job_id));
    assert.ok(job && ids.includes(projectId+" / ") && ids.includes(" / "+job.model_version_id+" / "),ids);
    assert.equal(await label.textContent(),"Job "+job.job_id);
    checked.push(job.job_id);
    await summary.click();
  }
  assert.deepEqual(checked.sort(),jobs.map(row=>row.job_id).sort());
  if (process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS==="1") {
    await captureGuide(hub.locator("#mission-room"),"hub-verified-project");
  }
  return review;
}

export async function verifyHeldReview({hub,projectId,calls,writes,remaining,notice}) {
  const counts=[calls.length,writes.length];
  await hub.locator("#mission-new").click();
  const resume=hub.locator("#home-study-resume");
  await resume.waitFor({timeout:4000});
  assert.ok(await resume.isDisabled(),"home still offers a blocked continuation");
  const note=hub.locator("#home-study-reference-note");
  assert.equal(await hub.locator("#home-study-advanced").evaluate(e=>e.open),false);
  assert.ok(await note.isVisible(),"a review-only reference must explain itself without opening Advanced");
  assert.equal(await resume.getAttribute("aria-describedby"),"home-study-reference-note");
  const collapsed=await note.innerText();
  assert.ok(collapsed.trim());
  assert.ok(await resume.evaluate(e=>getComputedStyle(e).cursor!=="pointer"));
  assert.match(await resume.innerText(),/Review only/);
  if (remaining!==undefined) assert.ok((await resume.innerText()).includes(remaining+" calls left"));
  await hub.locator("#home-study-settings").click();
  const field=hub.locator("#home-study-reference");
  const ref=await field.inputValue();
  assert.ok(ref.startsWith(projectId+"#"));
  await field.fill("");
  await field.fill(ref);
  await field.press("Enter");
  assert.ok(await resume.isDisabled());
  assert.equal(await note.innerText(),collapsed);
  if (notice) assert.equal(collapsed,notice);
  else if (remaining===undefined) assert.match(await note.innerText(),/do not resubmit/i);
  await hub.locator("#home-study-settings").click();
  await note.waitFor({state:"visible",timeout:2500});
  assert.equal(await note.innerText(),collapsed);
  assert.ok(await resume.isDisabled());
  assert.ok(await note.evaluate(el=>{
    const rect=el.getBoundingClientRect(),parent=document.getElementById("home-study");
    return rect.width>0 && rect.left>=0 && rect.right<=innerWidth && parent.scrollWidth<=parent.clientWidth+1;
  }),"the explanation must fit without sideways scrolling");
  assert.ok(await hub.locator("#mission-room").isHidden());
  assert.deepEqual([calls.length,writes.length],counts);
}

// These are failed desktop IPC receipts, never alternate projects to try.
export async function verifyRejectedReview({hub,projectId,snap,status,calls,writes}) {
  const button=hub.locator("#mission-project");
  const original=[calls.length,writes.length];
  await hub.evaluate(()=>{
    const bridge=window.__TAURI__.core, invoke=bridge.invoke;
    window.reviewRequests=[];
    bridge.invoke=async(command,payload)=>{
      if (command!=="launch_workbench_gui") return invoke(command,payload);
      window.reviewRequests.push(payload);
      if (window.reviewRequests.length===1) return "different-project";
      if (window.reviewRequests.length===2) throw Error("handoff:project_not_found");
      throw Error("handoff:catalog_unavailable");
    };
  });
  await hub.setViewportSize({width:580,height:665});
  for (const prefix of ["Selection not confirmed.", "Project "+projectId+" was not found.",
      "Workbench could not verify its project library."]) {
    await button.click({timeout:4000});
    await hub.locator("#mission-project:enabled").waitFor();
    assert.equal(await hub.locator("#mission-status").textContent(),status);
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"failed");
    const note=hub.locator("#mission-project-note");
    const text=await note.textContent();
    assert.ok(text.startsWith(prefix) && text.includes(projectId),text);
    assert.equal(await note.getAttribute("data-confirmed"),null);
    assert.ok(await note.isVisible());
    assert.ok(await hub.locator("#mission-report").isHidden());
    assert.ok(await button.evaluate(el=>{
      const box=el.getBoundingClientRect(),room=el.closest("dialog");
      return box.bottom<=innerHeight && box.top>=0 && box.left>=0 && box.right<=innerWidth &&
        room.scrollWidth<=room.clientWidth+1;
    }),"manual review unavailable at compact width");
  }
  assert.deepEqual(await hub.evaluate(()=>window.reviewRequests),Array(3).fill({projectId}));
  assert.deepEqual([calls.length,writes.length],original);
  await snap("unconfirmed",hub);
}

// Preserve the real browser visit and Lese calls. Only substitute the negative
// receipt at the fixture's native IPC boundary, not the Workbench project data.
export async function interruptInstallerReceipt(hub) {
  await hub.evaluate(()=>{
    const core=window.__TAURI__.core, invoke=core.invoke;
    window.inspectionReplies=0;
    core.invoke=async(command,data)=>{
      const result=await invoke(command,data);
      if (command==="inspect_study_pool") {
        window.inspectionReplies++;
        throw "handoff:unconfirmed";
      }
      return result;
    };
  });
}

export async function verifyInterruptedInspection({hub,projectId,status,calls,writes}) {
  assert.equal(await hub.evaluate(()=>window.inspectionReplies),1);
  assert.match(status,/Installer view not confirmed.*3 trials.*No new solve.*API × 1.*not in the checkpoint.*Check usage/);
  assert.ok(status.includes(projectId));
  assert.doesNotMatch(status,/No project created/);
  assert.equal(await hub.locator("[data-restored] .verified-job").count(),3);
  assert.ok(await hub.locator("#mission-report").isHidden());
  await verifyRetiredReview({hub,projectId,status,calls,writes});
}

export async function verifyRetiredReview({hub,projectId,status,calls,writes,pendingDecision=false}) {
  const arrived=pendingStep(), release=pendingStep();
  const original=[calls.length,writes.length];
  await hub.exposeFunction("lateProjectReply",async payload=>{
    arrived.resolve(payload);
    return release.wait("late selection reply");
  });
  await hub.evaluate(()=>{
    const bridge=window.__TAURI__.core, invoke=bridge.invoke;
    bridge.invoke=(command,payload)=>command==="launch_workbench_gui" ?
      window.lateProjectReply(payload) : invoke(command,payload);
  });
  await hub.locator("#mission-project").click({timeout:4000});
  try {
    assert.deepEqual(await arrived.wait("late selection command"),{projectId});
    assert.equal(await hub.locator("#mission-status").textContent(),status);
    await hub.locator("#mission-new").click({timeout:4000});
    await hub.locator("#mission-room").waitFor({state:"hidden"});
  } finally {
    release.resolve(projectId);
  }
  await hub.locator("#mission-project:enabled").waitFor({state:"attached"});
  assert.ok(await hub.locator("#mission-project").isHidden());
  assert.equal(await hub.locator("#mission-project-note").textContent(),"");
  assert.ok(await hub.locator("#mission-room").isHidden());
  if (pendingDecision) {
    const resume=hub.locator("#home-study-resume");
    assert.match(await resume.innerText(),/Final choice only/);
    await resume.click();
    assert.ok(await hub.locator("#mission-decision").isChecked());
    assert.ok(await hub.locator("#mission-decision").isDisabled());
    assert.equal(await hub.locator("#mission-attempts").inputValue(),"");
  }
  assert.deepEqual([calls.length,writes.length],original);
}
