// Opt-in end-to-end trial. Each run owns a fresh database, a local Orchestra
// and two Rust Agents. No external model, credentials, or installed services.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { inspectEditor, exportAndReopen } from "./hub-lese-trial.shared.mjs";
import { createDesktopShellRegressionEnvironment, ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { observeStudyProgress } from "./hub-leselang-authoring.shared.mjs";
import { standProgram } from "./hub-lese-fixture.shared.mjs";
import { standExample } from "./hub-lese-stand-receipts.shared.mjs";
import { projectReadback } from "./hub-lese-receipts.shared.mjs";
import { localStudyArgs } from "./hub-research-loopback.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root,"Set KYUUBIKI_LESELANG_ROOT to the built, pinned Lese checkout");
const version=await describeLeselang(root);
const option=process.argv[2];
assert.ok(["--control","--fourth","--tight","--single"].includes(option));
const local=localStudyArgs(process.argv.slice(3));
const edit=process.argv[3]==="--handoff-edit";
const stop=edit || process.argv[3]==="--handoff-stop", refused=process.argv[3]==="--handoff-refused";
const invalid=process.argv[3]==="--handoff-invalid";
const handoff=process.argv.length===4 && (stop || refused || invalid || process.argv[3]==="--handoff");
assert.ok(process.argv.length===3 || handoff || (local && process.argv.length===6));
const provider=local?.model??"offline-fixture";
const partner=handoff ? "design-fixture" : undefined;
const fourth=option==="--fourth",tight=option==="--tight",expected=standExample(option.slice(2));
const viaHome=process.env.KYUUBIKI_STUDY_FROM_HOME==="1";
if (viaHome) assert.ok(fourth && handoff && !local,"Home probe requires the four-load handoff fixture");
if (edit) assert.ok(fourth && handoff);
const record=process.env.KYUUBIKI_STUDY_FILM==="1";
if (record) assert.ok(fourth && handoff && !local && !refused && !invalid,
  "Film is limited to the four-load offline handoff or takeover fixture");
const n=expected.loadsN.length,total=3*n;
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
const folder=await mkdtemp(path.join(out,"hub-lese-"));
const rel=path.relative(ROOT,folder);
console.log(rel,option,version.projectVersion);
const save=(name,data)=>writeFile(path.join(folder,name+".json"),JSON.stringify(data,null,2)+"\n",
  {flag:"wx",mode:0o600});

async function exercise(browser,desktop,suite) {
  const {frontend,api,builds}=suite;
  const {page:hub,workbench,windows,context,frame,open,configure,start,errors,confirmations}=await missionBrowser(browser,{
    frontend,width:1460,height:1010,language:fourth?"zh":"en",
  });
  const installer=await browser.newPage({viewport:{width:1320,height:880}});
  const engine={engine:browser.browserType().name(),version:browser.version()};
  const snap=(name,page=workbench)=>page.screenshot({path:path.join(folder,name+".png")});
  const calls=[],observations=[];
  async function observe(phase,round,jobs) {
    const {snapshot:value,revision}=await observeStudyProgress(hub);
    assert.equal(revision,version.revision);
    const transfers=round===10?2:round>7?1:0;
    assert.deepEqual(value,{visible:true,phase,jobs,round,feasible:null,
      handoff:{lastPlanner:transfers===1?"partner":"primary",transfers,remainingCalls:12-round},
      ...(phase==="failed" && refused && {failure:{code:"http",status:404,providerCode:"model_not_found"}})});
    observations.push(value);
  }
  let carrier, lateReply, visitsBeforeDenial, film, passed=false;
  if (local) await context.grantPermissions(["local-network-access"],{origin:"http://tauri.localhost"});
  await hub.route(local?local.origin+"/api/chat":"https://model.example/v1/chat/completions",async route=>{
    const req=route.request(),headers={"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    try {
      if (req.method()==="OPTIONS") return await route.fulfill({status:204,headers});
      assert.equal(req.method(),"POST");
      const {model,messages}=req.postDataJSON(), i=calls.length;
      const delegated=handoff && (i===7 || i===8);
      assert.equal(model,delegated?partner:provider);
      assert.ok(i<12 && !/job_id|worker_id|model_version_id|projectId|test-session-only/.test(req.postData()));
      const count=writes.filter(p=>p.endsWith("/jobs")).length;
      const {current:{stage},observation}=JSON.parse(messages[1].content);
      if (handoff) {
        const checkpoint=JSON.parse(messages[0].content.split("Hub handoff (outside Lese): ")[1].split("\n")[0]);
        assert.equal(checkpoint.role,delegated?"partner":"primary");
        assert.equal(checkpoint.verifiedJobs,count);
        assert.equal(checkpoint.current,stage);
        assert.equal(checkpoint.remainingCallsIncludingThis,12-i);
        assert.equal(checkpoint.acceptedPrograms.length,i-Number(i>=8));
        if (i>=6) await observe("planning",i+1,count);
        assert.ok(!JSON.stringify(messages).includes("@next-model primary\nfn"));
        if (i===7 || i===9) {
          assert.equal(messages.length,2,"a fresh planner never receives another planner's chat");
          const transfer=(fourth?"已交接给 ":"Handed off to ")+model+" · FEM ✓ "+count;
          assert.ok((await hub.locator("#mission-status").innerText()).includes(transfer));
          assert.ok(!(await hub.locator("#mission-usage").innerText()).includes(delegated?provider:partner));
          await snap("handoff-"+i,hub);
          if (film) {
            film.show("Hub","交给"+(delegated?"协作规划器":"主规划器"),"只交接工程、脚本和回执。",
              "已确认 "+count+" 项，不重复求解。");
            await film.hold(1800);
          }
        }
      }
      if (stage==="design") {
        assert.deepEqual(observation.brief,expected);
        assert.equal(observation.remaining,3-count/n);
        if (!calls.some(c=>c.stage===stage && c.solves===count)) await snap(!count?"layout":"revision-"+count/n);
      }
      const call={stage,solves:count,...(handoff && {model})};
      calls.push(call);
      if (film && stage!=="inspect" && !(stop && i===8)) {
        if (i===8) {
          film.show("Hub","截面格式不符","这份提案未被执行。","协作规划器根据反馈修正。");
          await film.hold(1600);
        }
        film.show("Workbench","","约束：位移 ≤ "+expected.limitMm+" mm",
          "轴向应力 ≤ "+expected.limitMPa+" MPa");
      }
      if (local) {
        assert.ok(!req.headers().authorization && !req.headers().cookie);
        const start=performance.now();
        const response=await route.fetch({maxRedirects:0,timeout:114000});
        try {
          const {prompt_eval_count:input,eval_count:output}=await response.json();
          Object.assign(call,{ms:Math.round(performance.now()-start),status:response.status(),input,output});
          return await route.fulfill({response});
        } finally {await response.dispose();}
      }
      assert.equal(count,i<7?0:i<9?n:n*2);
      if (i===7 && (invalid||refused)) visitsBeforeDenial=carrier.trace.length;
      if (refused && i===7) {
        return await route.fulfill({status:404,headers,json:{error:{code:"model_not_found",message:"private fixture response"}}});
      }
      // Request a hand-back on a rejected proposal. Its correction must still
      // reach the partner, and only the accepted revision can return control.
      const next=handoff && (i===6 ? "partner" : invalid && i===7 ? "unapproved-fixture" :
        i===7 || i===8 ? "primary" : null);
      const content=(next ? "// @next-model "+next+"\n" : "")+standProgram(messages,i,expected);
      const reply=()=>route.fulfill({headers,json:{choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}});
      if (stop && i===8) {
        lateReply=reply;
        film?.show(edit?"Workbench":"Hub","现在交还控制权","修正回复仍在途中。","测试程序模拟人工接管。");
        await film?.hold(2100);
        const take=edit?frame.locator("[data-follow-take]"):hub.locator("#mission-stop");
        await take.click({timeout:5000});
      } else await reply();
    } catch (e) { errors.push(e.message.slice(0,240)); await route.abort(); }
  });
  const manual=edit?{}:undefined;
  const {writes,checkpoints}=await inspectEditor({workbench,frontend,windows,errors,calls,manual,
    solvers:Array(total).fill("solve_truss_3d")});
  try {
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await hub.bringToFront();
    await open(viaHome?async page=>{
      const request="设计一个三维仪器支架，尺寸 240 × 180 × 200 mm，弹性模量 69 GPa，位移 ≤ 0.045 mm，应力 ≤ 9 MPa。四组载荷 [0,0,-180] N；[65,-30,-150] N；[-45,50,-160] N；[90,75,-180] N。尽量减轻。";
      await page.locator("#home-study-settings").click();
      await page.locator("#home-study-route").selectOption("");
      await page.locator("#home-study-settings").click();
      await page.locator("#home-study-request").fill(request);
      await snap("request",page);
      await page.locator("#hub-mission-open").click();
    }:undefined);
    carrier=await studyCarrier({root,hub,windows,installer,suite,inspect:async()=>{
      film?.show("Installer","核对求解能力","检查两台本机 Agent 的","三维桁架求解器。");
      await snap("installer",installer);
      await film?.hold(1400);
    }});
    if (!viaHome) {
      await hub.locator("#mission-lese").click();
      await hub.locator("#mission-lese-stand").click();
    }
    if (local) {
      await hub.locator("#assistant-provider").selectOption("custom");
      await hub.locator("#assistant-model-preset").selectOption("ollama");
      await hub.locator("#assistant-base-url").fill(local.origin);
      assert.equal(await hub.locator("#assistant-api-key").inputValue(),"");
    } else await configure();
    await hub.locator("#assistant-model-name").fill(provider);
    if (handoff) {
      await hub.locator("#mission-partner").selectOption(":custom");
      await hub.locator("#mission-partner-name").fill(partner);
      assert.ok((await hub.locator("#mission-provider").innerText()).includes(provider+" ↔ "+partner));
    }
    await hub.locator("#mission-provider").click();
    await hub.locator("#mission-bind").check();
    if (!viaHome) await hub.locator("#mission-stand-summary").click();
    if (viaHome) {
      assert.equal(await hub.locator("#mission-request-review").isVisible(),true);
      assert.equal(await hub.locator("#mission-request-check").isVisible(),false);
      const forces=await hub.locator("#mission-stand-loads input").evaluateAll(nodes=>nodes.map(n=>n.valueAsNumber));
      assert.deepEqual(forces,expected.loadsN.flat());
      assert.equal(calls.length+writes.length+confirmations.length,0);
    } else if (fourth) {
      await hub.locator("#mission-stand-add").click();
      for (const [i,key] of ["Fx","Fy","Fz"].entries())
        await hub.locator("#mission-stand-4-"+key).fill(String(expected.loadsN[3][i]));
    } else if (tight) {
      await hub.locator("#mission-stand-loads button").last().click();
      for (const k of ["widthMm","depthMm","heightMm","modulusGPa","limitMm","limitMPa"])
        await hub.locator("#mission-stand-"+k).fill(String(expected[k]));
      await hub.locator("#mission-stand-stock").fill(expected.stockMm2.join(", "));
    } else if (n===1) {
      for (let i=0;i<2;i++) await hub.locator("#mission-stand-loads button").last().click();
      await hub.locator("#mission-stand-stock").fill(expected.stockMm2.join(", "));
      for (const [i,key] of ["Fx","Fy","Fz"].entries())
        await hub.locator("#mission-stand-1-"+key).fill(String(expected.loadsN[0][i]));
    }
    assert.ok((await hub.locator("#mission-stand-budget").textContent()).includes("FEM 3 × "+n+" = "+total));
    await snap("approval",hub);
    if (record) {
      const {standFilm}=await import("./hub-lese-film.shared.mjs");
      film=await standFilm({browser,folder,hub,workbench,installer,total,calls});
      await film.hold(2400);
    }
    const started=Date.now();
    await start();
    await hub.locator('#mission-room:is([data-tone="done"],[data-tone="failed"],[data-tone="stopped"])')
      .waitFor({timeout:local?900000:150000});
    const ms=Date.now()-started;
    assert.deepEqual(errors.concat(carrier.errors),[]);
    assert.equal(await hub.locator("iframe").count(),0);
    assert.equal(windows.opened,1);
    assert.deepEqual([...new Set(carrier.trace.map(row=>row.window))].sort(),["hub","installer","workbench"]);
    if (stop || refused || invalid) {
      const status=stop?"stopped":"failed";
      await hub.locator("#mission-new:visible").waitFor({timeout:6000});
      assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),status);
      await observe(status,calls.length,n);
      await frame.locator('[data-editor-mode="'+(stop?"manual":"failed")+'"]').waitFor({timeout:8000});
      const text=await hub.locator("#mission-status").innerText();
      assert.ok(text.includes("FEM "+n+"/"+total),text);
      assert.ok(await hub.locator("#mission-report").isHidden());
      assert.equal(await frame.locator("[data-write-unconfirmed]").count(),0);
      await snap(status+"-hub",hub);
      await snap(status+"-editor");
      if (edit) {
        assert.ok(lateReply);
        const {takeStand}=await import("./hub-lese-stand-takeover.shared.mjs");
        await takeStand({hub,frame,film,n,manual,lateReply,snap});
      } else if (stop) {
        assert.ok(lateReply);
        film?.show("Hub","已停止自动操作","现在让滞留的回复抵达。","检查是否又提交了新作业。");
        await lateReply();
        await film?.hold(1800);
        film?.show("Workbench","工作台已交还","检查已保存的工程版本","和求解任务，核对有无新增。");
        await film?.hold();
      } else if (invalid) {
        assert.match(text,/交接请求无效|Invalid model handoff/);
        assert.doesNotMatch(text,/unapproved-fixture/);
      } else {
        assert.match(text,/404/);
        assert.doesNotMatch(text,/private fixture/);
        await hub.locator("#mission-new").click();
        assert.equal(await hub.evaluate(()=>document.activeElement.id),"mission-partner-name");
        assert.equal(await hub.locator("#assistant-model-name").inputValue(),provider);
      }
      const get=async path=>{
        const res=await fetch(api+"/api/v1/"+path,{redirect:"error",signal:AbortSignal.timeout(5000)});
        assert.equal(res.status,200);
        return res.json();
      };
      const {projects}=await get("projects"),{jobs}=await get("jobs");
      assert.equal(projects.length,1);
      assert.equal(jobs.length,n);
      const {rows,workers}=await projectReadback(get,projects[0].project_id,jobs,null,false,0);
      assert.equal(new Set(rows.map(row=>row.jobId)).size,n);
      assert.equal(calls.length,stop?9:8);
      if (!stop) assert.equal(carrier.trace.length,visitsBeforeDenial,"no VM entry on a denied reply");
      assert.equal(writes.length,n*2+1);
      assert.equal(checkpoints.length,n);
      assert.equal(windows.journal.pending.size,0);
      assert.deepEqual(windows.journal.completed,checkpoints);
      assert.deepEqual(errors.concat(carrier.errors),[]);
      const counts={status,ms,jobs:jobs.length,versions:rows.length,workers,calls:calls.length};
      const automatedWrites=writes.slice();
      if (edit) {
        const continuation=await manual.resume({rows,get,project:projects[0].project_id,expected});
        assert.equal(calls.length,9);
        assert.equal(checkpoints.length,n+1);
        assert.deepEqual(writes,[...automatedWrites,...continuation.requests]);
        assert.equal(windows.journal.pending.size,0);
        assert.deepEqual(windows.journal.completed,checkpoints);
        assert.deepEqual(errors.concat(carrier.errors),[]);
        await save("manual",continuation);
        console.log({manualVersion:continuation.latest.version,manualJob:continuation.latest.jobId,
          forceN:continuation.loadN,...continuation.actual});
      }
      await save("interruption",{...counts,flag:process.argv[3],version,builds,browser:engine,writes:automatedWrites,visits:carrier.trace,
        shell:"browser-fixture",requests:calls,observations,project:projects[0].project_id});
      if (!edit) film?.show("Workbench","迟到的回复未追加作业","独立回读："+rows.length+" 个版本，"+jobs.length+" 项求解。","未完成的任务没有生成报告。");
      await film?.hold(2700);
      passed=true;
      console.log(counts);
      return;
    }
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"done");
    assert.equal(await workbench.locator("#study-state").getAttribute("data-phase"),"done");
    if (handoff) await observe("done",calls.length,total);
    if (handoff) assert.ok((await hub.locator("#mission-usage").innerText())
      .includes(provider+" × 7 → "+partner+" × 2 → "+provider+" × 1"));
    await snap("hub-summary",hub);
    assert.equal(confirmations.length,local?0:1);
    assert.ok(local?calls.length>=9 && calls.length<=12:calls.length===10);
    assert.equal(writes.length,total*2+2);
    assert.equal(windows.journal.pending.size,0);
    assert.equal(new Set(checkpoints.map(row=>row.requestId)).size,total);
    assert.deepEqual(windows.journal.completed,checkpoints);
    const controls=frame.locator("[data-review-load]");
    await frame.locator("#study-trial-1:enabled").waitFor({timeout:5000});
    assert.equal(await frame.locator(".assistant-float-launcher, .rail-button--assistant, [data-pilot-toggle]").count(), 0,
      "a project under Hub control does not offer a second model session");
    await snap("winner");
    film?.show("Workbench","查看三版的限制工况","求解结束。接下来由测试程序","逐项切换视口，核对作业编号。");
    await film?.hold();
    const reviewed=[];
    for (let i=1;i<=3;i++) {
      await frame.locator("#study-trial-"+i).click();
      const preview=frame.locator('[data-review-design="'+i+'"]');
      await preview.waitFor({timeout:4000});
      assert.equal(await controls.locator("option").count(),n);
      const limiting=Number(await controls.inputValue());
      const label=await frame.locator("#study-trial-"+i+" bdi").first().textContent();
      assert.ok(label.startsWith((fourth?"工况 ":"Case ")+limiting+" · "));
      film?.show("Workbench","方案 #"+i+"   /   工况 "+limiting,"验收回看，未重新计算。",label);
      await film?.hold(1600);
      for (let j=1;j<=n;j++) {
        await controls.selectOption(String(j));
        const v=(i-1)*n+j;
        await frame.locator("[data-live-job]").filter({hasText:"V"+v+" ·"}).waitFor({timeout:3000});
        assert.equal(await controls.getAttribute("title"),"["+expected.loadsN[j-1].join(", ")+"] N");
        const job=await preview.getAttribute("data-review-job");
        assert.equal(await frame.locator("[data-live-job]").getAttribute("data-live-job"),job);
        reviewed.push(job);
      }
      if (i===1 && fourth) await snap("over-limit");
    }
    film?.show("Hub","汇总计算结果","测试程序从 Hub 导出报告。","独立对照模型、载荷与结果。");
    await film?.hold(1600);
    await hub.locator("#mission-report").click();
    await hub.waitForFunction(()=>window.__studySaves?.length===1);
    const [doc]=await hub.evaluate(()=>window.__studySaves);
    assert.equal(doc.kind,"page");
    const report=JSON.parse(doc.content);
    assert.deepEqual(report.rows.map(row=>row.jobId),reviewed);
    assert.equal(report.lese.model,provider);
    assert.equal(report.lese.partner,partner);
    if (handoff) {
      assert.deepEqual(report.modelCalls.map(c=>c.model),calls.map(c=>c.model));
      assert.deepEqual(report.modelCalls.filter(c=>c.requestedNext).map(c=>[c.round,c.requestedNext]),
        [[7,partner],[8,provider],[9,provider]]);
      assert.ok(report.lese.programs.every(p=>!p.source.includes("@next-model")));
      assert.ok(!doc.content.includes("test-session-only") && !doc.content.includes("model.example"));
    }
    await save("report",report);
    const variant=fourth?"-four":tight?"-tight":n===1?"-single":"";
    await save("trial",{mode:(local?"--local":"--fixture")+"-stand"+variant+"-bind",builds,version,
      browser:engine,entry:viaHome?"home-request":"mission-form",
      ms,calls,writes,reviewed,visits:carrier.trace,shell:"browser-fixture",author:provider,partner,
      observations,checkpointReceipts:checkpoints.map(row=>row.operation)});
    console.log({ms,calls:calls.length,visits:carrier.trace.length,writes:writes.length});
    await exportAndReopen(folder,api);
    await film?.report();
    passed=true;
  } catch(e) {
    await snap("stopped",hub).catch(()=>{});
    await snap("stopped-editor",workbench).catch(()=>{});
    console.error({calls,changes:writes.length,visits:carrier?.trace.slice(-3),errors,transport:carrier?.errors,
      status:await hub.locator("#mission-status").textContent({timeout:1000}).catch(()=>"no status")});
    throw e;
  } finally {
    try {await film?.close(passed);}
    finally {
      await carrier?.close();
      await context.close();
      await installer.close();
    }
  }
}

const desktop=await createDesktopShellRegressionEnvironment();
try {
  const browser=await launchStudyBrowser();
  try { await withStudyServices(suite=>exercise(browser,desktop,suite),{requiredSolver:"solve_truss_3d"}); }
  finally { await browser.close(); }
} finally { await desktop.cleanup(); }
