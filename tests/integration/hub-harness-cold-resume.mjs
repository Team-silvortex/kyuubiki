// Opt in: fresh GUI contexts and separate service lifetimes. The two planners
// and desktop IPC are fixtures. Lese, SQLite, Orchestra and both Agents are real.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDesktopShellRegressionEnvironment, ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { driver, proposal } from "./hub-harness-author.shared.mjs";
import { inputs, assertRetainedTrials, auditCheckpoint, auditReport } from "./hub-harness-cold-audit.shared.mjs";

const fault=process.env.KYUUBIKI_COLD_PROBE;
const lostWrites=new Map([["lost-claim",1],["lost-record",2],["lost-final",5]]);
const lostEffects=new Map([["lost-model","/models"],["lost-solve","/jobs"]]);
assert.ok([undefined,"superseded","race","syntax","duplicate","transport"].includes(fault) ||
  lostWrites.has(fault) || lostEffects.has(fault));
const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root);
const key="kyuubiki.hub.harness-bookmarks.v1";
const goal="Compare the six XY brackets at 120 N. Peak displacement ≤ 0.45 mm. Peak stress ≤ 50 MPa. Minimize member volume.";

function answer(i) {
  if (i===6) return proposal("finish",{selection:"6",note:"Six trials compared."});
  const {tool,nodes,members}=inputs[i];
  const inspect=i%2?"select_supports,view_iso,focus":"select_loads,view_top,focus";
  return proposal(tool,{nodes:JSON.stringify(nodes),members:JSON.stringify(members),inspect});
}

const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const folder=await mkdtemp(path.join(out,"cold-resume-"));
const save=(name,info)=>writeFile(path.join(folder,name+".json"),JSON.stringify(info,null,2)+"\n",{flag:"wx"});
console.log(path.relative(ROOT,folder));

// Keep both real PATCH requests pending until both workbenches have checked
// the same three jobs. Let the service, not the fixture, arbitrate the claim.
async function raceClaims(browser,desktop,suite,index) {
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
  const visits=await Promise.allSettled(["A","B"].map(id=>visit(browser,desktop,suite,"race-"+id,index,barrier)));
  for (const outcome of visits) if (outcome.status==="rejected") throw outcome.reason;
  assert.equal(contenders.size,2);
  const winners=visits.map(v=>v.value).filter(Boolean);
  assert.equal(winners.length,1);
  return winners[0];
}

async function visit(browser,desktop,suite,stage,index,barrier) {
  const {frontend}=suite;
  const {page:hub,context,workbench,windows,errors,open,configure,start}=await missionBrowser(browser,{
    frontend,width:1390,height:920,language:"en",
  });
  const installer=await browser.newPage({viewport:{width:1240,height:840}});
  const resume=stage!=="before", lost=lostWrites.get(stage);
  let dropped=false;
  const syntax=stage==="syntax", duplicate=fault==="duplicate" && stage==="after";
  const effect=lostEffects.get(stage);
  const transport=stage==="transport";
  const block=resume && stage!=="after" && !lost && !effect && !barrier && !syntax && !transport;
  let conflict=false;
  const model=resume?"second-planner":"first-planner";
  const writes=[],reads=[],calls=[];
  let carrier;
  const editor=()=>workbench.frames().find(frame=>frame.url().includes("/research/harness"));
  const snap=(name,page)=>page.screenshot({path:path.join(folder,stage+"-"+name+".png")});
  if (resume) await hub.addInitScript(([key,value])=>{
    if (location.origin==="http://tauri.localhost") localStorage.setItem(key,value);
  },[key,index]);
  try {
    await workbench.route("http://127.0.0.1:3000/**",async route=>{
      const req=route.request(),{pathname,search}=new URL(req.url());
      try {
        assert.ok(!req.headers().authorization && !req.postData()?.includes("test-session-only"));
        if (req.method()==="GET") reads.push(pathname);
        else if (pathname!=="/api/v1/security-events") {
          writes.push(pathname);
          assert.ok(!block && calls.length>0,"write before planning");
          assert.match(pathname,/^\/api\/v1\/(projects(\/[\w-]+\/(models|lese))?|fem\/truss-3d\/jobs)$/);
        }
        const patch=req.method()==="PATCH" && pathname.endsWith("/lese") ? req.postDataJSON().base_revision : null;
        const claim=patch===1;
        if (claim && barrier) await barrier(stage);
        const response=await route.fetch({url:frontend+pathname+search,maxRedirects:0});
        try {
          if (claim && barrier && response.status()===409) {
            assert.equal((await response.json()).error,"project_scripts_conflict");
            conflict=true;
          }
          if (effect && req.method()==="POST" && pathname.endsWith(effect)) {
            // The write reached the real service. Only lose its response to the editor.
            assert.ok(!dropped,"ambiguous write was submitted again");
            assert.ok(response.ok(),"service did not accept the write");
            dropped=true;
            await route.abort("connectionclosed");
          } else if (lost && patch===lost) {
            assert.ok(!dropped,"unexpected write retry");
            assert.ok(response.ok());
            assert.equal((await response.json()).script_set.revision,lost+1);
            dropped=true;
            await route.abort("connectionclosed");
          } else await route.fulfill({response});
        } finally {await response.dispose();}
      } catch(error) { errors.push(pathname+" "+error.message.slice(0,180));await route.abort().catch(()=>{}); }
    });
    await hub.route("https://model.example/v1/chat/completions",async route=>{
      const headers={"access-control-allow-origin":"http://tauri.localhost","access-control-allow-methods":"POST",
        "access-control-allow-headers":"authorization, content-type"};
      try {
        if (route.request().method()==="OPTIONS") return await route.fulfill({status:204,headers});
        const request=route.request().postDataJSON();
        assert.equal(request.model,model);
        const repair=(syntax && calls.length===4) || (duplicate && calls.length===2);
        assert.deepEqual(request.messages.map(m=>m.role),repair?["system","user","assistant","user"]:["system","user"]);
        assert.ok(!block,"a stale checkpoint reached the model");
        assert.doesNotMatch(JSON.stringify(request.messages),/first-planner|projectId|jobId|workerId|test-session-only/);
        const body=request.messages[1].content;
        let content;
        if (!calls.length) {
          assert.match(body,/two complete independent Lese programs/);
          if (resume) {
            assert.equal(new Set(reads.filter(p=>p.includes("/jobs/"))).size,3);
            assert.equal(new Set(reads.filter(p=>p.includes("/model-versions/"))).size,3);
            assert.equal(writes.length,0);
            await snap("verified",workbench);
          }
          content=JSON.stringify(driver);
        } else {
          const i=(resume?3:0)+calls.length-1-Number(repair || (duplicate && calls.length>2));
          const card=JSON.parse(body);
          assert.equal(card.goal,goal);
          assert.equal(card.verified.length,i);
          assert.equal(card.limits.solvesLeft,6-i);
          assert.equal(card.limits.callsIncludingThis,10-(resume?4:0)-calls.length);
          assert.deepEqual(card.verified.map(r=>r.input),inputs.slice(0,i));
          if (resume) assert.deepEqual(card.projectCheckpoint,{verifiedThrough:i,lastVerifiedLese:answer(i-1)});
          else assert.equal(card.projectCheckpoint,undefined);
          content=answer(i);
          if (duplicate && calls.length===1) content=answer(0);
          if (duplicate && repair) {
            assert.equal(card.lastRejectedBeforeExecution,"duplicate:1");
            assert.equal(request.messages[2].content,answer(0));
            assert.equal(writes.length,0,"a rejected duplicate must not consume the claim or create a job");
          }
          if (syntax && i===5) {
            if (repair) assert.match(request.messages[3].content,/Rejected locally before dispatch/);
            content=repair?'fn main() = bind(one: "a", body: one':'fn main() = bind(one, "a", body: one)';
          }
        }
        calls.push({model,round:calls.length+1});
        if (transport && calls.length===4) return await route.abort("connectionclosed");
        await route.fulfill({headers,json:{choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}});
      } catch(error) { errors.push(error.message.slice(0,260));await route.abort().catch(()=>{}); }
    });
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await open(async page=>{
      if (resume) return page.locator("#home-study-resume").click();
      await page.locator("#home-study-request").fill(goal);
      await page.locator("#hub-mission-open").click();
    });
    carrier=await studyCarrier({root,hub,windows,installer,suite,kind:"harness",inspect:async()=>{}});
    await configure();
    await hub.locator("#assistant-model-name").fill(model);
    if (resume) {
      assert.ok(await hub.locator("#mission-author").isChecked());
      assert.match(await hub.locator("#mission-title").textContent(),/Resume/);
    } else {
      await hub.locator("#mission-author").check();
      await hub.locator("#mission-checkpoint").check();
    }
    assert.equal(writes.length+calls.length,0);
    await start();
    await hub.locator("#mission-new:visible").waitFor({timeout:90000});
    const status=await hub.locator("#mission-status").textContent();
    const tone=await hub.locator("#mission-room").getAttribute("data-tone");
    const latest=await hub.evaluate(k=>localStorage.getItem(k),key);
    assert.deepEqual([...errors,...carrier.errors],[]);
    assert.equal(dropped,!!lost || !!effect);
    if (effect) {
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,2,status);
      assert.equal(writes.filter(w=>w.endsWith("/models")).length,1);
      assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,Number(stage==="lost-solve"));
      assert.equal(writes.filter(w=>w.endsWith("/lese")).length,1);
      assert.equal(await hub.locator("#mission-report").isHidden(),true);
      assert.match(status,stage==="lost-solve" ? /Solve not confirmed.*job history.*do not resubmit/ :
        /Model save not confirmed.*pending saves.*do not save again/);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,unconfirmed:effect});
      console.log(stage,{calls:calls.length,writes:writes.length,status});
      return;
    }
    if (lost>1) {
      const extra=lost===2?1:3;
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,lost===2?2:5,status);
      assert.match(status,/Checkpoint not confirmed|Check project|Do not resubmit/i);
      assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,extra);
      assert.equal(writes.filter(w=>w.endsWith("/models")).length,extra);
      assert.equal(writes.filter(w=>w.endsWith("/lese")).length,lost);
      assert.equal(await hub.locator("#mission-report").isHidden(),true);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,droppedRevision:lost+1});
      return;
    }
    if (syntax || transport) {
      assert.equal(tone,"failed",status);
      assert.match(status,syntax ? /Archived through trial 5.*Proposal script/ :
        /Archived through trial 5.*do not replay.*Delivery unknown.*usage/);
      assert.equal(calls.length,syntax ? 5 : 4);
      assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,2);
      assert.equal(writes.filter(w=>w.endsWith("/models")).length,2);
      assert.equal(writes.filter(w=>w.endsWith("/lese")).length,3);
      assert.equal(await hub.locator("#mission-report").isHidden(),true);
      assert.deepEqual(JSON.parse(latest),[]);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status});
      return;
    }
    if (lost || conflict) {
      assert.equal(tone,"failed",status);
      assert.equal(calls.length,2,status);
      assert.deepEqual(writes,["/api/v1/projects/"+JSON.parse(index)[0].projectId+"/lese"]);
      assert.equal(latest,index);
      await save(stage,{fixture:"planners + desktop IPC",calls,writes,status,conflict});
      console.log(stage,{calls:calls.length,writes:writes.length,status,conflict});
      return;
    }
    assert.equal(tone,block?"failed":resume?"done":"stopped",status);
    assert.equal(calls.length,block?0:duplicate?6:resume?5:4,status);
    assert.equal(writes.filter(w=>w.endsWith("/jobs")).length,block?0:3);
    assert.equal(writes.filter(w=>w.endsWith("/models")).length,block?0:3);
    assert.equal(writes.filter(w=>w.endsWith("/projects")).length,resume?0:1);
    assert.equal(writes.filter(w=>w.endsWith("/lese")).length,block?0:resume?5:1);
    await save(stage,{fixture:"planners + desktop IPC",calls,writes,status});
    console.log(stage,{calls:calls.length,writes:writes.length,status});
    if (block) {
      assert.equal(writes.length,0);
      assert.equal(latest,index);
      return;
    }
    await editor().locator('[data-editor-mode="done"]').waitFor({timeout:5000});
    await snap("hub",hub);
    await snap("editor",workbench);
    if (!resume) {
      assert.match(status,/3 trials saved/);
      assert.ok(await hub.locator("#mission-report").isHidden());
      assert.equal(JSON.parse(latest).length,1);
      assert.deepEqual(Object.keys(JSON.parse(latest)[0]).sort(),["digest","projectId"]);
      return latest;
    }
    assert.deepEqual(JSON.parse(latest),[]);
    assert.equal(await hub.locator("[data-restored]").count(),3);
    await hub.locator("#mission-format").selectOption("page");
    await hub.locator("#mission-report").click();
    await hub.waitForFunction(()=>window.__studySaves?.length===1,null,{timeout:5000});
    const report=JSON.parse(await hub.evaluate(()=>window.__studySaves[0].content));
    assert.equal(report.trials.length,6);
    assert.equal(report.modelCalls.length,duplicate?10:9);
    assert.ok(report.readout.notes[0].startsWith("first-planner × 4 → second-planner × "+(duplicate?6:5)+" · "));
    assert.equal(report.selection,6);
    assert.equal(report.jobGroup,JSON.parse(index)[0].projectId);
    await save("report",report);
    return report;
  } catch(error) {
    console.error(stage,{calls,writes,errors,carrier:carrier?.errors,
      status:await hub.locator("#mission-status").textContent({timeout:1200}).catch(()=>null),
      visible:await editor()?.locator("[data-harness-follow]").textContent({timeout:1200}).catch(()=>null)});
    await snap("failure",hub).catch(()=>{});
    throw error;
  } finally {
    await carrier?.close();
    await context.close();
    await installer.close();
  }
}

async function bundle(suite,project) {
  const response=await fetch(suite.api+"/api/v1/projects/"+project+"/bundle",{redirect:"error"});
  assert.equal(response.status,200);
  return response.json();
}

async function supersede(suite,first) {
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

const desktop=await createDesktopShellRegressionEnvironment();
try {
  const browser=await launchStudyBrowser();
  try {
    await withStudyRestart(async suite=>{
      const index=await visit(browser,desktop,suite,"before");
      const {projectId}=JSON.parse(index)[0];
      const first=await bundle(suite,projectId);
      assert.equal(first.jobs.length,3);
      assert.equal(first.lese.scripts.length,6);
      return {index,first,projectId,proof:auditCheckpoint(first)};
    },async(suite,{index,first,projectId,proof})=>{
      const prior=await bundle(suite,projectId);
      assertRetainedTrials(first,prior);
      assert.deepEqual(auditCheckpoint(prior),proof);
      if (lostEffects.has(fault)) {
        await visit(browser,desktop,suite,fault,index);
        const solved=fault==="lost-solve";
        const stopped=await bundle(suite,projectId);
        assert.equal(stopped.lese.scripts.length,7);
        assert.equal(stopped.lese.scripts.at(-1).name,"Study-resumed.lese");
        assert.equal(stopped.models.length,4);
        assert.equal(stopped.model_versions.length,4);
        assert.equal(stopped.jobs.length,solved?4:3);
        assertRetainedTrials(first,stopped);
        const newVersion=stopped.model_versions.find(v=>!prior.models.some(m=>m.model_id===v.model_id));
        assert.ok(newVersion);
        // Reopening with the old bookmark must not regenerate even a missing job.
        await visit(browser,desktop,suite,"already-claimed",index);
        const after=await bundle(suite,projectId);
        assert.deepEqual(after.models,stopped.models);
        assert.deepEqual(after.lese,stopped.lese);
        assert.equal(after.jobs.length,stopped.jobs.length);
        assert.equal(after.results.length,after.jobs.length);
        const jobs=after.jobs.filter(j=>j.model_version_id===newVersion.version_id);
        assert.equal(jobs.length,Number(solved));
        if (solved) assert.equal(jobs[0].status,"completed");
        await save("reconciled",{projectId,jobs:after.jobs.map(j=>j.job_id),version:newVersion.version_id});
        console.log(fault+" · retained 3 + "+jobs.length+" jobs without retry or export");
        return;
      }
      if (fault==="syntax" || fault==="transport" || lostWrites.get(fault)>1) {
        await visit(browser,desktop,suite,fault,index);
        const stopped=await bundle(suite,projectId);
        const at=fault==="lost-final"?undefined:fault==="lost-record"?4:5;
        assertRetainedTrials(first,stopped);
        const retained=auditCheckpoint(stopped,proof,at);
        await save("retained",retained);
        await visit(browser,desktop,suite,"already-claimed",index);
        const attempted=await bundle(suite,projectId);
        assert.deepEqual(attempted.jobs,stopped.jobs);
        assert.deepEqual(attempted.lese,stopped.lese);
        console.log(fault+" · "+retained.audit.length+" verified trials on disk · no replay or premature export");
        return;
      }
      if (fault==="superseded" || fault==="lost-claim") {
        if (fault==="superseded") {
          const newId=await supersede(suite,first);
          await visit(browser,desktop,suite,fault,index);
          const after=await bundle(suite,projectId);
          assert.ok(after.models.some(m=>m.latest_version_id===newId));
          assert.deepEqual(after.lese,prior.lese);
          assert.deepEqual(after.jobs,prior.jobs);
        } else {
          await visit(browser,desktop,suite,fault,index);
          const claimed=await bundle(suite,projectId);
          assert.deepEqual(claimed.jobs,prior.jobs);
          assert.equal(claimed.lese.scripts.length,7);
          assert.equal(claimed.lese.scripts.at(-1).name,"Study-resumed.lese");
          await visit(browser,desktop,suite,"already-claimed",index);
          const after=await bundle(suite,projectId);
          assert.deepEqual(after.lese,claimed.lese);
          assert.deepEqual(after.jobs,prior.jobs);
        }
        console.log(fault+": original three jobs retained, no duplicate solve");
        return;
      }
      const wrong=JSON.parse(index);
      wrong[0].digest=wrong[0].digest.replace(/^./,s=>s==="0"?"1":"0");
      await visit(browser,desktop,suite,"wrong-digest",JSON.stringify(wrong));
      const report=fault==="race"?await raceClaims(browser,desktop,suite,index):
        await visit(browser,desktop,suite,"after",index);
      const done=await bundle(suite,projectId);
      assertRetainedTrials(first,done);
      const result=auditCheckpoint(done,proof);
      for (let i=0;i<6;i++) {
        const source=done.lese.scripts.find(p=>p.name==="Study-trial-"+(i+1)+".lese").source;
        assert.equal(source,answer(i));
      }
      const usage=auditReport(done,result,report,"second-planner");
      await visit(browser,desktop,suite,"reused",index);
      assert.deepEqual((await bundle(suite,projectId)).jobs,done.jobs);
      await save("audit",{...result,usage});
      console.log("6 verified unique jobs · 3 + 3 · independent optical equilibrium");
    },{requiredSolver:["solve_truss_3d"]});
  } finally { await browser.close(); }
} finally { await desktop.cleanup(); }
