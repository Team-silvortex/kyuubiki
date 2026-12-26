// Opt-in. Only the model replies, Tauri IPC and app mailbox are fixtures.
// The editor, Lese VM, local database, Orchestra and two workers are real.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDesktopShellRegressionEnvironment, ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { inspectEditor } from "./hub-lese-trial.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { availableTools, solverInput } from "../../apps/desktop-shared/ui/harness-tools.js";
import { cases, coupled } from "./hub-harness-cases.shared.mjs";
import { physicalInput } from "./hub-harness-readback.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root);
const version=await describeLeselang(root);
const methods=cases.map(c=>c.input.tool).sort();
assert.equal(new Set(methods).size,methods.length);
assert.deepEqual(availableTools(methods).map(t=>t.id).sort(),methods);
const filter=process.argv.slice(2);
const scenarios=[...cases,coupled,{...cases[0],id:"takeover",take:true},
  {...cases[0],id:"journal-offline",noJournal:true}];
const tasks=!filter.length?[cases[0],coupled]:filter.includes("--all")?scenarios:scenarios.filter(t=>filter.includes(t.id));
assert.ok(tasks.length);
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const folder=await mkdtemp(path.join(out,"harness-live-"));
console.log(path.relative(ROOT,folder),version.projectVersion);
function near(x,y){assert.ok(Number.isFinite(x) && Math.abs(x-y)<=1e-10*Math.abs(y),x+" vs "+y);}

async function exercise(browser,desktop,suite,task) {
  const {frontend}=suite;
  const {page:hub,workbench,windows,context,open,configure,start,errors}=await missionBrowser(browser,{
    frontend,width:1320,height:920,language:task.id==="spring"?"zh":"en",
  });
  const installer=await browser.newPage({viewport:{width:1240,height:840}});
  const snap=(name,page=hub)=>page.screenshot({path:path.join(folder,task.id+"-"+name+".png")});
  const calls=[];
  const metric=i=>i && task.secondMetric ? task.secondMetric : task.metric;
  const editor=()=>workbench.frames().find(f=>f.url().includes("/research/harness"));
  const {writes,checkpoints}=await inspectEditor({workbench,windows,frontend,errors,calls,
    solvers:[task.input.tool,task.next??task.input.tool],separateModels:true});
  let carrier,probes=0;
  const catalog=async()=>{
    const response=await fetch(suite.api+"/api/v1/projects");
    assert.equal(response.status,200);
    return (await response.json()).projects.map(p=>p.project_id).sort();
  };
  const before=task.noJournal ? await catalog() : null;
  if (task.noJournal) {
    windows.journal.invoke=(_visit,request)=>{
      if (request.action==="list_checkpoint_intents") probes++;
      throw Error("checkpoint:journal_unavailable");
    };
  }
  await hub.route("https://model.example/v1/chat/completions",async route=>{
    const req=route.request(),headers={"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    try {
      if (req.method()==="OPTIONS") return await route.fulfill({status:204,headers});
      const {messages}=req.postDataJSON(), card=JSON.parse(messages[1].content);
      assert.equal(card.goal,task.goal);
      assert.deepEqual(card.tools.map(t=>t.tool).sort(),methods);
      assert.ok(!/projectId|workerId|jobId|modelId|test-session-only/.test(req.postData()));
      assert.equal(card.verified.length,calls.length);
      if (card.verified.length) {
        const row=card.verified.at(-1);
        near(row.metrics[metric(calls.length-1)],task.values[calls.length-1]);
        await snap("trial-"+calls.length,workbench);
      }
      const answer=[
        {action:"solve",label:"Baseline",input:task.input},
        task.transfer && calls.length===1
          ? {action:"solve",label:"Use the measured temperatures",...task.transfer(card.verified[0])}
          : {action:"revise",label:"Adjust one parameter",base:1,changes:[task.change]},
        {action:"finish",selection:2,note:"Compare trial 2 with the baseline."},
      ][calls.length];
      assert.ok(answer);
      calls.push({card,answer});
      if (task.take && calls.length===2) {
        await editor().locator("[data-follow-take]").click({timeout:5000});
        await editor().locator('[data-editor-mode="manual"]').waitFor({timeout:5000});
      }
      await route.fulfill({headers,json:{choices:[{message:{role:"assistant",content:JSON.stringify(answer)},finish_reason:"stop"}]}})
        .catch(error=>{if (!task.take || calls.length!==2) throw error;});
    } catch(error) {
      errors.push(String(error).slice(0,200));
      await route.abort().catch(()=>{});
    }
  });
  const at=Date.now();
  try {
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await hub.bringToFront();
    await open(async page=>{
      await page.locator("#home-study-request").fill(task.goal);
      await snap("home");
      await page.locator("#hub-mission-open").click();
    });
    assert.ok(await hub.locator("#mission-room[data-harness]").isVisible());
    assert.equal(await hub.locator("#mission-modes").isVisible(),false);
    assert.equal(await hub.locator("#mission-request-text").textContent(),task.goal);
    carrier=await studyCarrier({root,hub,windows,installer,suite,kind:"harness",inspect:async()=>{
      assert.equal(await hub.locator("#mission-stage .harness-head button").isVisible(),false);
      await snap("installer",installer);
    }});
    await configure();
    assert.equal(calls.length+writes.length,0);
    await snap("review");
    await start();
    await hub.locator("#mission-new:visible").waitFor({timeout:90000});
    await snap("result");
    assert.deepEqual([...errors,...carrier.errors],[]);
    if (task.noJournal) {
      assert.ok(probes>0);
      assert.equal(calls.length,1);
      assert.deepEqual(writes,[]);
      assert.deepEqual(await catalog(),before);
      assert.match(await hub.locator("#mission-status").textContent(),/journal unavailable.*No project created/);
      assert.equal(await hub.locator("#mission-report").isVisible(),false);
      await editor().locator('[data-editor-mode="failed"]').waitFor({timeout:5000});
      assert.equal(await editor().locator("[data-write-unconfirmed]").count(),0);
      await snap("preflight",workbench);
      console.log(task.id,"stopped before creation; 0 writes");
      return;
    }
    if (task.take) {
      assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"stopped");
      await editor().locator('[data-editor-mode="manual"]').waitFor({timeout:5000});
      assert.equal(calls.length,2);
      assert.equal(writes.length,3);
      assert.equal(checkpoints.length,1);
      assert.equal(await hub.locator("#mission-report").isVisible(),false);
      assert.equal(await hub.locator("#mission-stage li[data-selected]").count(),0);
      const note=await hub.locator("#mission-stage li details small:last-child").textContent();
      const [projectId,modelId,versionId,jobId]=note.split(" · ").at(-1).split(" / ");
      for (const id of [projectId,modelId,versionId,jobId]) assert.match(id,/^[\w-]+$/);
      const {jobs}=await (await fetch(suite.api+"/api/v1/jobs")).json();
      const found=jobs.filter(job=>job.project_id===projectId);
      assert.deepEqual(found.map(job=>job.job_id),[jobId]);
      const {model}=await (await fetch(suite.api+"/api/v1/models/"+modelId)).json();
      assert.equal(model.latest_version_id,versionId);
      await snap("manual",workbench);
      await writeFile(path.join(folder,task.id+".json"),JSON.stringify({source:"fixture takeover",writes,found,model},null,2));
      console.log(task.id,"manual after first job; proposal #2 dropped",writes.length+" writes");
      return;
    }
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"done");
    assert.equal(await hub.locator("#mission-stage li[data-selected]").getAttribute("data-trial"),"2");
    assert.equal(writes.length,5);
    assert.equal(checkpoints.length,2);
    assert.equal(calls.length,3);
    assert.equal(carrier.trace.filter(v=>v.window==="workbench").length,4);
    assert.ok(carrier.trace.every(v=>v.effects && !v.error));
    const result=await hub.locator("#mission-stage li details small:last-child").allTextContents();
    assert.equal(result.length,2);
    for(const kind of ["page","report"]) {
      await hub.locator("#mission-format").selectOption(kind,{timeout:3000});
      await hub.locator("#mission-report").click({timeout:3000});
      await hub.waitForFunction(k=>window.__studySaves?.at(-1)?.kind===k,kind,{timeout:3000});
    }
    const saves=await hub.evaluate(()=>window.__studySaves);
    assert.deepEqual(saves.map(s=>s.kind),["page","report"]);
    assert.equal(saves[0].content,saves[1].content);
    assert.doesNotMatch(saves[0].content,/test-session-only|model\.example|Compare trial 2|Baseline/);
    assert.ok(!saves[0].content.includes(task.goal));
    const report=JSON.parse(saves[0].content);
    assert.equal(report.format,"kyuubiki.harness-lese/v1");
    assert.equal(report.selection,2);
    const count=editor().locator("[data-workbench-node-count]");
    assert.equal(await count.textContent({timeout:5000}),String(calls[2].card.verified[1].input.nodes.length));
    assert.equal(report.tools.length,task.next?2:1);
    assert.equal(report.modelCalls.length,3);
    if (task.id==="torsion") {
      assert.deepEqual(calls[2].card.verified.map(r=>r.checks[0].within),[false,true]);
      assert.match(report.readout.facts[0][1],/Free-end rotation 2.5 > 2 mrad/);
      assert.match(report.readout.facts[1][1],/Free-end rotation 1.25 ≤ 2 mrad/);
      for (const value of [false,true])
        assert.equal(await hub.locator('#mission-stage [data-within="'+value+'"]').count(),1);
    }
    if (task.transfer) {
      for (const record of calls[2].card.verified) near(record.volumeMm3,20000);
      assert.match(report.readout.facts[1][1],/Member volume 20000 mm³/);
      assert.deepEqual(calls[0].card.temperatureConstraints,{fixed:{end:"left",celsius:20},referenceC:20});
      assert.deepEqual(report.trials[1].temperatureFrom,{trial:1,referenceC:20});
      assert.deepEqual(calls[2].card.verified[1].temperatureFrom,report.trials[1].temperatureFrom);
      assert.match(report.readout.facts[1][0],/ΔT ← #1 .*20 °C/);
      assert.equal(await editor().locator('[data-harness-temperature-from="1"]').count(),1);
    }
    const jobs=[];
    for (const [index,note] of result.entries()) {
      const [projectId,modelId,versionId,jobId]=note.split(" · ").at(-1).split(" / ");
      for (const id of [projectId,modelId,versionId,jobId]) assert.match(id,/^[\w-]+$/);
      const read=async suffix=>{
        const res=await fetch(suite.api+"/api/v1/"+suffix,{redirect:"error",signal:AbortSignal.timeout(5000)});
        assert.equal(res.status,200);
        return res.json();
      };
      const {job,result}=await read("jobs/"+jobId);
      const {version}=await read("model-versions/"+versionId);
      const {model}=await read("models/"+modelId);
      assert.equal(job.status,"completed");
      assert.equal(job.model_version_id,versionId);
      assert.equal(model.latest_version_id,versionId);
      assert.equal(version.project_id,projectId);
      assert.equal(job.project_id,projectId);
      const input=solverInput(calls[2].card.verified[index].input);
      for (const saved of [result.input,version.payload]) assert.deepEqual(physicalInput(saved),input);
      near(result[metric(index)],task.values[index]);
      const trial=report.trials[index];
      assert.deepEqual([trial.projectId,trial.modelId,trial.versionId,trial.jobId],[projectId,modelId,versionId,jobId]);
      assert.deepEqual(trial.input,calls[2].card.verified[index].input);
      assert.equal(trial.metrics[metric(index)],result[metric(index)]);
      assert.equal(trial.workerId,job.worker_id);
      assert.equal(trial.base,task.next?0:index);
      jobs.push({job,version,result});
    }
    assert.equal(jobs[0].job.project_id,jobs[1].job.project_id);
    assert.notEqual(jobs[0].job.job_id,jobs[1].job.job_id);
    if (task.next) {
      const [heat,bar]=jobs.map(x=>x.result);
      assert.deepEqual(bar.input.nodes.map(node=>node.temperature_delta),heat.nodes.map(n=>n.temperature-20));
      near(heat.max_heat_flux,20000);
      near(bar.nodes[1].ux,46e-6);
    }
    const dst=path.join(folder,task.id);
    await mkdir(dst);
    await writeFile(path.join(dst,"report.json"),saves[0].content,{flag:"wx"});
    await writeFile(path.join(folder,task.id+".json"),JSON.stringify({
      version,source:"fixture-model + browser carriers; real Lese, editor, Orchestra and Agent",calls,
      writes,trace:carrier.trace,jobs,elapsed:Date.now()-at,
    },null,2));
    console.log(task.id,task.values,carrier.trace.length+" visits",writes.length+" writes",Date.now()-at+"ms");
  } catch(error) {
    console.log({writes,calls:calls.length,errors,carrier:carrier?.errors,trace:carrier?.trace,
      status:await hub.locator("#mission-status").textContent({timeout:2000}).catch(()=>null)});
    await snap("failure").catch(()=>{});
    await snap("editor",workbench).catch(()=>{});
    throw error;
  } finally {
    await carrier?.close();
    await context.close();
    await installer.close();
  }
}

const desktop=await createDesktopShellRegressionEnvironment();
try {
  const browser=await launchStudyBrowser();
  try {
    await withStudyServices(async suite=>{
      const failures=[];
      for (const task of tasks) {
        try { await exercise(browser,desktop,suite,task); }
        catch(error) {
          console.error("FAILED",task.id,error.message.slice(0,320));
          failures.push(task.id);
        }
      }
      assert.deepEqual(failures,[]);
    },{requiredSolver:methods});
  } finally {await browser.close();}
} finally {await desktop.cleanup();}
