// Opt-in UI regression: six synthetic decisions and a handoff. --authored
// also exercises a genuine VM rejection before a corrected fixture reply.
// Only the model and desktop IPC are fixtures; Lese, Workbench, the isolated
// project database and both solver agents are real. No provider access.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDesktopShellRegressionEnvironment, ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { inspectEditor } from "./hub-lese-trial.shared.mjs";
import { interceptTerminalReads, physicalInput } from "./hub-harness-readback.shared.mjs";
import { checkOpticalSolution, checkSpatialTrial } from "./hub-harness-spatial-audit.shared.mjs";
import { observeFrames } from "./hub-harness-frame-trace.shared.mjs";
import { solverInput } from "../../apps/desktop-shared/ui/harness-tools.js";
import { driver, proposal } from "./hub-harness-author.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root);
const leseVersion=await describeLeselang(root);
const tool="solve_truss_3d";
// Reproduce the edge-on projection requested by the native planner in a
// separate pass. Never substitute a more flattering angle for a requested one.
const flags=new Set(process.argv.slice(2));
assert.ok([...flags].every(flag=>["--stop-on-syntax","--retry-syntax","--front","--authored","--takeover","--zh","--reject-limit","--hold-result","--pause-inspect"].includes(flag)));
const interrupt=flags.has("--pause-inspect");
const holdResult=flags.has("--hold-result");
const zh=flags.has("--zh");
const takeover=flags.has("--takeover");
if (takeover) assert.equal(flags.size,1);
const authored=flags.has("--authored"), rejectLimit=flags.has("--reject-limit");
const stopOnSyntax=flags.has("--stop-on-syntax");
const retrySyntax=flags.has("--retry-syntax") || stopOnSyntax;
// After trial 3, use the tenth call for local syntax correction instead of a
// rejected final choice. Do not raise the ten-call or six-solve budgets.
if (retrySyntax) assert.ok(authored && !rejectLimit);
const expectedCalls=(authored ? 9 : 7)+Number(rejectLimit || retrySyntax);
const loadView=flags.has("--front") ? "front" : "top";
const goal=takeover ? "Check the optical bracket at 120 N. Peak displacement ≤ 0.45 mm. Peak stress ≤ 50 MPa." :
  zh ? "对比六组 XY 平面支架。载荷 120.12 N，峰值位移不超过 0.45 mm，峰值应力不超过 50 MPa，选杆件体积最小的可行方案。" :
  "Inspect the six XY brackets at 120.12 N. Peak displacement ≤ 0.45 mm. Peak stress ≤ 50 MPa. Minimize member volume.";
const sizes=[[190,10,10],[190,10,9],[190,9,9],[190,9,10],[188.25,10,9],[188.226,10,9]];
const inputs=sizes.map(([h,a,b])=>({tool,nodes:[
  [0,0,0,true,true,true,0,0,0],[0,-h/1000,0,true,true,true,0,0,0],[.32,0,0,false,false,true,0,-120.12,0],
],members:[[0,2,a/1e6,69e9],[1,2,b/1e6,69e9]]}));
const replies=[
  {action:"solve",input:inputs[0]},
  {action:"revise",base:1,changes:[["members",1,"area",9e-6]]},
  {action:"revise",base:2,changes:[["members",0,"area",9e-6]]},
  {action:"revise",base:3,changes:[["members",1,"area",1e-5]]},
  {action:"revise",base:2,changes:[["nodes",1,"y",-.18825]]},
  {action:"revise",base:5,changes:[["nodes",1,"y",-.188226]]},
].map((answer,i)=>({...answer,label:"Design",inspect:i%2
  ? ["select_supports","view_iso","focus"] : ["select_loads","view_"+loadView,"focus"]}));

function program(i,extra=false,selection=2) {
  const answer=replies[i];
  if (!answer) return proposal("finish",{selection:String(selection),note:"Compare all six designs."});
  const {nodes,members}=inputs[i];
  const tables=i ? {base:String(answer.base),[answer.changes[0][0]]:JSON.stringify(inputs[i][answer.changes[0][0]])}
    : {nodes:JSON.stringify(nodes),members:JSON.stringify(members)};
  return proposal(i ? "revise" : tool,{...tables,inspect:answer.inspect.join(","),...(extra?{label:"Design"}:{})});
}

// Collect only the public job fields delivered to this editor. No second
// poller: the observer must not make a slow run look more responsive.
function recordJobs(workbench,errors) {
  const deliveries=[];
  workbench.on("response",response=>{
    const {pathname}=new URL(response.url());
    if (!/^\/api\/v1\/(fem\/truss-3d\/jobs|jobs\/[\w-]+)$/.test(pathname)) return;
    deliveries.push(response.json().then(body=>{
      const {job_id,model_version_id,status,progress}=body.job??body;
      assert.ok(job_id && model_version_id && status,"missing job receipt");
      return {resource:pathname,job:job_id,version:model_version_id,status,progress};
    }).catch(error=>{errors.push(error.message.slice(0,160));}));
  });
  return async()=>Promise.all(deliveries);
}

// Pair the browser's resource timestamps with the actual job envelopes.
// Sampling may legitimately skip stages. A visible state must never precede
// its receipt, belong to a different job, or show an invented percentage.
function auditProgress(events,frames,receipts,report) {
  const timings=events.filter(e=>e.resource?.includes("/jobs")).sort((a,b)=>a.end-b.end);
  assert.deepEqual(timings.map(e=>e.resource),receipts.map(r=>r.resource));
  const received=receipts.map((r,i)=>({...r,at:timings[i].end}));
  const posted=received.filter(r=>r.resource.endsWith("/jobs"));
  assert.deepEqual(posted.map(r=>r.job),report.trials.map(r=>r.jobId));
  const stages=new Set(),shown=new Set();
  for (const frame of frames) {
    const {status,receipt,solver,version}=frame;
    if (!status || frame.phase!=="solve") assert.equal(solver,null);
    if (!status) {
      assert.ok(!receipt?.job && frame.inspectorPercent===null);
      continue;
    }
    const row=report.trials.find(r=>r.versionId===version);
    assert.ok(row,"unknown version while showing a job");
    assert.deepEqual([receipt?.job,receipt?.status,receipt?.phase],[row.jobId,status,status]);
    const receiptsForView=received.filter(r=>r.job===row.jobId && r.version===version &&
      r.status===status && r.at<=frame.observedAt);
    assert.ok(receiptsForView.length,"job state ahead of delivery on tick "+frame.frame);
    if (frame.inspectorPercent!==null) {
      assert.ok(receiptsForView.some(r=>Math.round(r.progress*100)===frame.inspectorPercent));
    }
    if (frame.phase!=="solve") continue;
    assert.equal(solver?.stage,status,"live progress on tick "+frame.frame);
    if (status==="completed") {
      assert.equal(solver.percent,null);
      continue;
    }
    assert.ok(!frame.result && !frame.displayed && frame.deformation===null);
    assert.ok(receiptsForView.some(r=>Number.isFinite(r.progress) && r.progress>=0 && r.progress<1 &&
      solver.percent===Math.min(99,Math.round(r.progress*100))),"wrong live progress on tick "+frame.frame);
    shown.add(row.trial);
    stages.add(status+":"+solver.percent);
  }
  if (holdResult) assert.ok(shown.has(1),"held terminal read must leave a live receipt");
  return {receipts:receipts.length,inProgressTrials:[...shown],stages:[...stages],held:holdResult};
}

// Pause only after the first highlight has its independent visible receipt.
// Leave the solver and the Lese dispatcher untouched during the interruption.
async function interruptHighlight({hub,workbench,snap,calls,writes}) {
  await hub.waitForFunction(()=>document.querySelector("[data-view-progress]")?.textContent.endsWith("1/3"),
    null,{timeout:30000,polling:20});
  const pane=workbench.frames().find(f=>f.url().includes("/research/harness"));
  const pause=pane.locator("[data-follow-pause]");
  const counts=[calls.length,writes.length];
  await pause.click({timeout:3000});
  await pane.locator('[data-harness-follow][data-paused="true"]').waitFor({timeout:2000});
  await snap("inspect-paused");
  await new Promise(resolve=>setTimeout(resolve,650));
  assert.deepEqual([calls.length,writes.length],counts);
  assert.match(await hub.locator("[data-view-progress]").first().textContent(),/1\/3$/);
  if (zh) await pause.press("Enter",{timeout:3000});
  else await pause.click({timeout:3000});
  await pane.locator('[data-harness-follow][data-paused="true"]').waitFor({state:"detached",timeout:2000});
}

function pauseAudit(frames) {
  const paused=frames.filter(f=>f.paused);
  assert.ok(paused.length);
  for (const f of paused) {
    assert.deepEqual([f.phase,f.displayed,f.active,f.preset,f.zoom],["inspect",1,[2],"iso",1]);
  }
  const start=paused[0], resume=frames.find(f=>f.frame>start.frame && !f.paused);
  const oriented=frames.find(f=>f.frame>start.frame && f.preset===loadView);
  assert.ok(resume && oriented);
  const pauseMs=resume.t-start.t, visibleMs=oriented.t-resume.t;
  assert.ok(pauseMs>=600);
  assert.ok(visibleMs>=350,"selected point after resume lasted only "+visibleMs+" ms");
  return {pauseMs,visibleMs};
}

function auditFrames(batches,report,receipts) {
  batches.sort((a,b)=>a.seq-b.seq);
  assert.equal(new Set(batches.map(r=>r.visit)).size,1);
  assert.ok(batches.every((r,i)=>r.errors===0 && r.seq===i+1));
  const events=batches.flatMap(r=>r.events), frames=events.filter(r=>r.frame);
  assert.equal(events.filter(r=>r.resource==="/api/v1/fem/truss-3d/jobs").length,inputs.length);
  for (const frame of frames) {
    if (frame.mode==="live" || frame.mode==="done") {
      assert.ok(frame.viewport && !frame.hidden && (!frame.paused || interrupt),"editor not visible on tick "+frame.frame);
    }
    const switching=frame.phase==="prepare" || frame.phase==="finish";
    if (switching && !frame.displayed && frame.result) {
      const shown=report.trials.find(r=>r.modelId===frame.model && r.versionId===frame.version);
      assert.ok(shown && frame.viewing===shown.trial,"visible trial not identified on tick "+frame.frame);
      assert.equal(frame.metrics.length,0);
    } else assert.equal(frame.viewing,0);
    assert.deepEqual(frame.active,frame.selection,"SVG highlights disagree with editor state");
    assert.deepEqual(frame.overflow,[],"readout text outside card on tick "+frame.frame);
    assert.deepEqual(frame.covered,[],"readout covers a selected joint on tick "+frame.frame);
    if (frame.phase==="preview") {
      assert.equal(frame.deformation,null);
      assert.deepEqual([frame.model,frame.version,frame.result,frame.selection,frame.preset,frame.zoom],
        [null,null,false,[],"iso",1],"stale solution or camera at preview");
    }
    if (["prepare","preview","save","solve"].includes(frame.phase)) {
      assert.equal(frame.displayed,0);
      assert.deepEqual(frame.metrics,[]);
    }
    if (!frame.displayed) continue;
    assert.deepEqual([frame.deformation,frame.gizmos],["overlay",0],"expected solved view on tick "+frame.frame);
    const row=report.trials[frame.displayed-1];
    assert.deepEqual([frame.project,frame.model,frame.version,frame.job,frame.status,frame.result],
      [row.projectId,row.modelId,row.versionId,row.jobId,"completed",true]);
    assert.deepEqual(frame.metrics,Object.entries(row.metrics).map(([k,v])=>{
      const displacement=k==="max_displacement";
      const value=v*(displacement ? 1000 : 1e-6);
      return [k,v,Number(value.toPrecision(7)),displacement ? "mm" : "MPa",displacement ? "m" : "Pa"];
    }));
    if (frame.active.length) {
      const mm=row.metrics.max_displacement*1000;
      const expected=frame.active.length===1 ? [["point",mm.toPrecision(6)]]
        : [["avg",(mm/3).toPrecision(6)],["max",mm.toPrecision(6)]];
      assert.deepEqual(frame.readoutMm,expected,"wrong selected displacement on tick "+frame.frame);
    }
  }
  for (const [i,row] of report.trials.entries()) {
    const trial=frames.filter(r=>r.trial===String(i+1));
    assert.ok(trial.some(r=>r.phase==="preview" && r.points.length===3));
    assert.ok(trial.some(r=>r.phase==="solve" && r.model===row.modelId && r.version===row.versionId));
    const review=trial.filter(r=>r.phase==="inspect" && r.displayed===i+1);
    const selected=i%2?[0,1,2]:[2], preset=i%2?"iso":loadView;
    const select=review.find(r=>r.active.length);
    assert.deepEqual(select?.active,selected);
    // A requested iso view can already be on screen. In that case require
    // its Lese receipt and the right projection, not an invented camera move.
    const oriented=review.find(r=>r.frame>=select.frame && r.preset===preset);
    assert.ok(oriented && oriented.zoom===1);
    if (preset!=="iso") assert.ok(oriented.frame>select.frame);
    const last=review.at(-1);
    assert.ok(last.viewport && last.frame>oriented.frame && last.zoom>0 && last.zoom!==oriented.zoom);
    assert.deepEqual([last.preset,last.active,last.points.length],[preset,selected,3]);
    const [[,x0,y0],[,x1,y1],[,x2,y2]]=last.points;
    const gap=Math.hypot(x0-x1,y0-y1);
    if (preset==="front") assert.ok(gap<.05,"XZ projection of these two supports must coincide");
    else assert.ok(gap>10,"overlapping supports");
    if (preset!=="iso") {
      assert.ok(Math.hypot(x2-490,y2-256)<.5,"loaded point is not in focus");
      assert.ok(Math.hypot(x2-x0,y2-y0)>20,"load hidden behind a support");
    }
    assert.equal(Math.abs(x0-x1)<.1,preset!=="iso","preset disagrees with projected geometry");
  }
  const done=frames.find(r=>r.mode==="done");
  assert.deepEqual([done.displayed,done.preset,done.zoom,done.active],[2,"iso",1,[]]);
  const progress=auditProgress(events,frames,receipts,report);
  return {ticks:done.frame,states:frames.length,selection:done.displayed,loadView,progress,
    ...(interrupt ? {interruption:pauseAudit(frames)} : {})};
}

async function run(browser,desktop,suite,folder,index) {
  const {frontend,api}=suite;
  const {page:hub,context,workbench,windows,errors,open,configure,start}=await missionBrowser(browser,{
    frontend,width:1390,height:920,language:zh?"zh":"en",
  });
  const installer=await browser.newPage({viewport:{width:1240,height:840}});
  let carrier,beforeRejection,priorToError,syntaxAudit;
  const rejected=authored ? [{window:"hub",effects:0,rejected:"control"}] : [];
  const invalidRevision=program(3).replace("bind(x0:","bind(x0,");
  const save=(name,data)=>writeFile(path.join(folder,name+".json"),JSON.stringify(data,null,2),{flag:"wx"});
  const snap=name=>workbench.screenshot({path:path.join(folder,"optical",name+".png")});
  const batches=[],calls=[];
  const delivered=!takeover && recordJobs(workbench,errors);
  const {writes,checkpoints}=await inspectEditor({workbench,frontend,windows,errors,calls,
    solvers:takeover ? [tool,tool] : inputs.map(m=>m.tool),separateModels:!takeover});
  await workbench.route("http://127.0.0.1:3000/__frame_sample",async route=>{
    batches.push(route.request().postDataJSON());
    await route.fulfill({status:204});
  });
  await workbench.addInitScript(observeFrames,"/__frame_sample");
  if (holdResult) await interceptTerminalReads({workbench,frontend,errors},async({job})=>{
    const pane=workbench.frames().find(f=>f.url().includes("/research/harness"));
    const receipt=pane.locator('[data-workbench-research="receipt"]');
    await receipt.getByText(job.job_id,{exact:true}).waitFor({timeout:3000});
    await snap("pending");
    assert.notEqual(await receipt.getAttribute("data-phase"),"completed");
    const progress=pane.locator("[data-harness-solver]");
    assert.equal(await progress.getAttribute("data-harness-solver",{timeout:2000}),await receipt.getAttribute("data-phase"));
    await progress.locator("[data-harness-percent]").waitFor({timeout:2000});
    assert.equal(await pane.locator("[data-harness-metric],[data-workbench-3d-readout]").count(),0);
  });
  const read=async suffix=>{
    const res=await fetch(api+"/api/v1/"+suffix,{signal:AbortSignal.timeout(5000),redirect:"error"});
    assert.equal(res.status,200);
    return res.json();
  };
  const before=Date.now();
  try {
    if (!takeover) await hub.route("https://model.example/v1/chat/completions",async route=>{
      const req=route.request(),headers={"access-control-allow-origin":"http://tauri.localhost",
        "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
      try {
        if (req.method()==="OPTIONS") return await route.fulfill({status:204,headers});
        const {messages}=req.postDataJSON(), turn=calls.length;
        const send=async content=>{
          calls.push(authored ? content : JSON.parse(content));
          await route.fulfill({headers,json:{choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}});
        };
        if (authored && turn===0) {
          assert.match(messages[1].content,/two complete independent Lese programs/);
          return await send(JSON.stringify(driver));
        }
        const card=JSON.parse(messages[1].content);
        const correcting=rejectLimit && turn===expectedCalls-1;
        const i=(authored ? Math.max(0,turn-2) : turn)-Number(correcting || (retrySyntax && turn>=6));
        if (authored) {
          assert.match(messages[0].content,/at most 3 fields/);
          if (turn===1) {
            assert.equal(card.verified.length,0);
            return await send(program(0,true));
          }
          if (turn===2) {
            assert.deepEqual([writes.length,checkpoints.length],[0,0]);
            assert.deepEqual(carrier.trace.filter(r=>r.rejected),rejected);
            assert.equal(messages.at(-2).content,program(0,true));
            assert.match(messages.at(-1).content,/lese_proposal_admission:control.*at most 3 fields/);
          }
        }
        assert.equal(card.goal,goal);
        assert.match(messages[0].content,/view_top XY/);
        assert.equal(card.verified.length,i);
        assert.ok(i<=inputs.length);
        if (i) {
          const row=card.verified.at(-1);
          assert.deepEqual(row.input,inputs[i-1]);
          assert.deepEqual(row.inspected,replies[i-1].inspect);
          assert.deepEqual(row.checks?.map(c=>[c.metric,c.unit,c.limit,c.within]),[
            ["max_displacement","mm",0.45,[1,2,4].includes(i)],
            ["max_stress","MPa",50,true],
          ],"missing or incorrect physical checks for trial "+i);
          if (!correcting && !(retrySyntax && turn===6)) await snap("view-"+i);
        }
        if (retrySyntax && i===3) {
          const pane=workbench.frames().find(f=>f.url().includes("/research/harness"));
          const version=await pane.evaluate(()=>window.__kyuubikiGui.state().selectedVersionId);
          const shown=await pane.locator("[data-harness-follow] bdi[title]:not([data-harness-metric])")
            .getAttribute("title",{timeout:3000});
          assert.ok(version && shown);
          const observed={version,shown,writes:writes.length,checked:checkpoints.length,
            visits:carrier.trace.filter(r=>r.window==="workbench").length};
          assert.deepEqual([observed.writes,observed.checked,card.limits.solvesLeft],[7,3,3]);
          if (turn===5) {
            assert.equal(card.limits.callsIncludingThis,5);
            assert.notEqual(invalidRevision,program(i));
            priorToError={observed,verified:card.verified};
            return await send(invalidRevision);
          }
          assert.equal(turn,6);
          assert.deepEqual({observed,verified:card.verified},priorToError);
          assert.equal(card.limits.callsIncludingThis,4);
          assert.equal(card.lastRejectedBeforeExecution,"lese_proposal_syntax:positional:2");
          assert.equal(messages.at(-2).content,invalidRevision);
          assert.match(messages.at(-1).content,/function #2.*argument LABEL.*colon/);
          rejected.push({window:"hub",effects:0,rejected:"syntax"});
          assert.deepEqual(carrier.trace.filter(r=>r.rejected),rejected);
          syntaxAudit={...observed,issue:card.lastRejectedBeforeExecution};
          await snap("syntax-rejected");
          if (stopOnSyntax) return await send(invalidRevision);
        }
        if (rejectLimit && i===inputs.length && !correcting) {
          const pane=workbench.frames().find(f=>f.url().includes("/research/harness"));
          beforeRejection=await pane.evaluate(()=>window.__kyuubikiGui.state().selectedVersionId);
          assert.ok(beforeRejection);
        }
        if (correcting) {
          assert.equal(card.lastRejectedBeforeExecution,"limit_exceeded:5:max_displacement");
          assert.equal(card.limits.solvesLeft,0);
          assert.deepEqual([writes.length,checkpoints.length],[13,6]);
          if (authored) assert.equal(messages.at(-2).content,program(i,false,5));
          const pane=workbench.frames().find(f=>f.url().includes("/research/harness"));
          const state=await pane.evaluate(()=>window.__kyuubikiGui.state());
          assert.equal(state.selectedVersionId,beforeRejection);
          await snap("selection-rejected");
        }
        const selection=rejectLimit && !correcting ? 5 : 2;
        const answer=replies[i]??{action:"finish",selection,note:"Compare all six designs."};
        await send(authored ? program(i,false,selection) : JSON.stringify(answer));
      } catch(error) {
        errors.push(error.message.slice(0,300));
        await route.abort().catch(()=>{});
      }
    });
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await open(async page=>{
      await page.locator("#home-study-request").fill(goal);
      await page.locator("#hub-mission-open").click();
    });
    carrier=await studyCarrier({root,hub,windows,installer,suite,kind:"harness",inspect:async()=>{}});
    await configure();
    if (authored || takeover) await hub.locator("#mission-author").check({timeout:5000});
    assert.equal(writes.length+calls.length,0);
    if (takeover) {
      const {takeOverOptical}=await import("./hub-harness-optical-takeover.shared.mjs");
      return await takeOverOptical({suite,hub,workbench,windows,carrier,input:inputs[index-1],index,errors,start,
        calls,writes,checkpoints,snap,save,saveBytes:(name,bytes)=>
          writeFile(path.join(folder,"optical",name+".kyuubiki.json"),bytes,{flag:"wx"})});
    }
    await start();
    if (interrupt) await interruptHighlight({hub,workbench,snap,calls,writes});
    await hub.locator("#mission-new:visible").waitFor({timeout:90000});
    assert.deepEqual([...errors,...carrier.errors],[]);
    if (stopOnSyntax) {
      const pane=workbench.frames().find(f=>f.url().includes("/research/harness"));
      await pane.locator('[data-editor-mode="failed"]').waitFor({timeout:5000});
      const status=await hub.locator("#mission-status").textContent();
      const editor=await pane.locator("[data-harness-follow]").textContent();
      assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"failed");
      assert.match(status,zh ? /本轮未提交求解.*第 2 个函数.*冒号/ : /No solve submitted.*function #2.*colon/);
      assert.equal(await hub.locator("#mission-report").isVisible(),false);
      assert.equal(await hub.locator("#mission-stage li[data-selected]").count(),0);
      assert.match(editor,zh ? /已核对 3 组.*下一步规划中断，未选定最终方案.*Hub.*画面显示 #3/ :
        /Checked 3.*Planning interrupted.*No final trial selected.*Hub.*Viewing #3/);
      assert.equal(await pane.locator("[data-harness-viewing]").getAttribute("data-harness-viewing"),"3");
      assert.equal(await pane.locator("[data-write-unconfirmed],[data-harness-metric]").count(),0);
      assert.equal(await pane.evaluate(()=>window.__kyuubikiGui.state().selectedVersionId),syntaxAudit.version);
      assert.deepEqual([calls.length,writes.length,checkpoints.length],[7,7,3]);
      assert.deepEqual(windows.journal.completed,checkpoints);
      assert.deepEqual(carrier.trace.filter(r=>!r.effects || r.error || r.rejected),[...rejected,rejected.at(-1)]);
      assert.equal(carrier.trace.filter(r=>r.window==="workbench").length,syntaxAudit.visits);
      const receipts=await delivered();
      const submitted=receipts.filter(r=>r.resource.endsWith("/jobs"));
      assert.equal(new Set(submitted.map(r=>r.job)).size,3);
      assert.equal(submitted.length,3);
      assert.equal(submitted[2].job,syntaxAudit.shown);
      const {job}=await read("jobs/"+syntaxAudit.shown);
      const archived=(await read("jobs")).jobs.filter(j=>j.project_id===job.project_id);
      assert.deepEqual(archived.map(j=>j.job_id).sort(),submitted.map(r=>r.job).sort());
      assert.ok(archived.every(j=>j.status==="completed"));
      assert.deepEqual([...errors,...carrier.errors],[]);
      await snap("syntax-stop");
      await hub.screenshot({path:path.join(folder,"optical","hub-stop.png")});
      await save("optical/stop",{source:"fixture replies and desktop IPC, real Lese and solver jobs",
        calls:calls.length,status,editor,syntaxAudit,submitted,rejections:carrier.trace.filter(v=>v.rejected)});
      console.log(browser.browserType().name(),status,editor.slice(-320),"3 jobs, no final selection or export");
      return;
    }
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"done");
    assert.equal(calls.length,expectedCalls);
    assert.equal(writes.length,13);
    assert.equal(checkpoints.length,6);
    assert.deepEqual(windows.journal.completed,checkpoints);
    assert.deepEqual(carrier.trace.filter(r=>!r.effects || r.error || r.rejected),rejected);
    if (authored) {
      assert.deepEqual(await hub.locator(".harness-source pre").allTextContents(),
        [driver.activate,driver.observe,...calls.slice(1)]);
      if (retrySyntax) assert.match(await hub.locator(".harness-source small").nth(5).textContent(),
        zh ? /已拒绝.*方案脚本.*第 2 个函数，bind 参数名后应使用冒号/ :
          /Rejected.*Proposal script.*function #2, use a colon after the bind argument name/);
      if (rejectLimit) assert.match(await hub.locator(".harness-source small").nth(-2).textContent(),
        zh ? /已拒绝.*#5.*超限.*最大位移 0\.45036219 > 0\.45 mm/ :
          /Rejected.*#5.*exceeded a limit.*Peak displacement 0\.45036219 > 0\.45 mm/);
      assert.match(await hub.locator(".harness-source small").nth(1).textContent(),
        zh ? /已拒绝.*最多写入 3 个字段/ : /Rejected.*at most 3 fields/);
    }
    const reviews=replies.map(r=>r.inspect);
    assert.deepEqual(await hub.locator("[data-view-actions]").allTextContents(),reviews.map(v=>v.join(" → ")));
    assert.deepEqual(await hub.locator("[data-view-progress]").allTextContents(),
      reviews.map(v=>(zh?"三维视图已确认 ":"3D views confirmed ")+v.length+"/"+v.length));
    assert.equal(carrier.trace.filter(r=>r.window==="workbench").length,
      inputs.length*2+reviews.flat().length*2+1);
    const pane=workbench.frames().find(f=>f.url().includes("/research/harness"));
    await pane.locator('[data-editor-mode="done"]').waitFor({timeout:5000});
    assert.equal(await pane.locator("[data-harness-follow]").getAttribute("lang"),zh?"zh":"en");
    await snap("handoff");
    await hub.locator("#mission-format").selectOption("page");
    await hub.locator("#mission-report").click();
    await hub.waitForFunction(()=>window.__studySaves?.length===1,null,{timeout:5000});
    const report=JSON.parse(await hub.evaluate(()=>window.__studySaves[0].content));
    assert.equal(report.trials.length,6);
    assert.equal(report.modelCalls.length,expectedCalls);
    assert.equal(report.selection,2);
    await save("optical/report",report);
    const jobs=[];
    for (const [i,row] of report.trials.entries()) {
      assert.deepEqual(row.input,inputs[i]);
      assert.ok(report.readout.facts[i][1].endsWith((zh?"已确认视图：":"Confirmed views: ")+replies[i].inspect.join(" → ")));
      const {job,result}=await read("jobs/"+row.jobId);
      const {version}=await read("model-versions/"+row.versionId);
      const {model}=await read("models/"+row.modelId);
      assert.deepEqual([job.job_id,job.status,job.worker_id,job.model_version_id,job.project_id],
        [row.jobId,"completed",row.workerId,row.versionId,report.jobGroup]);
      assert.equal(version.model_id,row.modelId);
      assert.equal(model.latest_version_id,row.versionId);
      for (const input of [result.input,version.payload]) assert.deepEqual(physicalInput(input),solverInput(row.input));
      jobs.push({job,version,result,audit:checkSpatialTrial(row,result),
        analytical:checkOpticalSolution(sizes[i],120.12,result)});
    }
    const eligible=jobs.filter(({analytical:a})=>a.maxDispMm<=0.45 && a.maxStressMPa<=50);
    const best=eligible.sort((a,b)=>a.analytical.volumeMm3-b.analytical.volumeMm3)[0];
    assert.equal(report.trials[report.selection-1].jobId,best.job.job_id);
    const found=(await read("jobs")).jobs.filter(j=>j.project_id===report.jobGroup);
    assert.deepEqual(found.map(j=>j.job_id).sort(),report.trials.map(r=>r.jobId).sort());
    const deadline=Date.now()+5000;
    while(!batches.some(b=>b.events.some(e=>e.mode==="done")) && Date.now()<deadline)
      await new Promise(resolve=>setTimeout(resolve,50));
    const recorded=batches.slice();
    await save("optical/frames",recorded);
    if (rejectLimit) assert.equal(beforeRejection,report.trials.at(-1).versionId);
    if (retrySyntax) {
      assert.equal(syntaxAudit.version,report.trials[2].versionId);
      assert.equal(syntaxAudit.shown,report.trials[2].jobId);
      await save("optical/syntax-retry",syntaxAudit);
    }
    const receipts=await delivered();
    await save("optical/receipts",receipts);
    const audit=auditFrames(recorded,report,receipts);
    // Only after the autonomous run, exercise the human's model/result commands.
    for (const preset of ["model","result"]) {
      await pane.locator("[data-workbench-layout-menu]").click({timeout:5000});
      await pane.locator('[data-workbench-preset="'+preset+'"]').click({timeout:5000});
      await pane.locator('[data-deformation-view="overlay"]').waitFor({
        state:preset==="model"?"detached":"visible",timeout:5000,
      });
      const chosen=report.trials[report.selection-1];
      assert.equal(await pane.locator("[data-harness-follow] bdi[title]:not([data-harness-metric])")
        .getAttribute("title"),chosen.jobId);
      assert.equal(await pane.evaluate(()=>window.__kyuubikiGui.state().selectedVersionId),chosen.versionId);
    }
    assert.deepEqual([writes.length,calls.length],[13,expectedCalls]);
    assert.deepEqual([...errors,...carrier.errors],[]);
    await save("optical",{source:"fixture model + desktop IPC, real Lese and fresh solver jobs",calls,writes,jobs,
      authored,rejectLimit,rejected:carrier.trace.filter(v=>v.rejected),visits:carrier.trace.length,audit,elapsed:Date.now()-before});
    console.log(browser.browserType().name(),audit,"6/6 solver jobs + 18 view steps + earlier result");
  } catch(e) {
    console.log({visits:carrier?.trace.slice(-5),writes,calls:calls.length,errors,
      status:await hub.locator("#mission-status").textContent({timeout:1000}).catch(()=>null)});
    await snap("failure").catch(()=>{});
    throw e;
  } finally {
    await carrier?.close();
    await context.close();
    await installer.close();
  }
}

const out=process.env.DEV_EVIDENCE_DIR || path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const folder=await mkdtemp(path.join(out,"harness-live-"));
await writeFile(path.join(folder,"lese-version.json"),JSON.stringify(leseVersion,null,2)+"\n",{flag:"wx"});
await mkdir(path.join(folder,"optical"));
console.log(path.relative(ROOT,folder));
const desktop=await createDesktopShellRegressionEnvironment();
try {
  const browser=await launchStudyBrowser();
  try {
    await withStudyServices(async suite=>{
      if (!takeover) return run(browser,desktop,suite,folder);
      const rows=[];
      for (let i=1;i<=inputs.length;i++) rows.push(await run(browser,desktop,suite,folder,i));
      const feasible=key=>rows.filter(r=>r[key].within).map(r=>r.index);
      assert.deepEqual(feasible("v1"),[1,2,4,5,6]);
      assert.deepEqual(feasible("v2"),[1,2,4]);
      assert.equal(new Set(rows.flatMap(r=>[r.v1.job,r.v2.job])).size,12);
      await writeFile(path.join(folder,"takeover.json"),
        JSON.stringify({source:"fixture replies and desktop IPC, real Lese and solver jobs",rows},null,2),{flag:"wx"});
    },{requiredSolver:[tool]});
    if (takeover) {
      const {verifyOpticalArchives}=await import("./hub-harness-optical-takeover.shared.mjs");
      await withStudyServices(suite=>verifyOpticalArchives(browser,folder,suite,sizes));
    }
  } finally {await browser.close();}
} finally {await desktop.cleanup();}
