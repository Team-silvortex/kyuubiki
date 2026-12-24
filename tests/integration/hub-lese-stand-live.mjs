// Opt-in end-to-end trial. Each run owns a fresh database, a local Orchestra
// and two Rust Agents. No external model, credentials, or installed services.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { createDesktopShellRegressionEnvironment, ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { studyCarrier } from "./hub-lese-carrier.shared.mjs";
import { standProgram } from "./hub-lese-fixture.shared.mjs";
import { standExample } from "./hub-lese-stand-receipts.shared.mjs";
import { localStudyArgs } from "./hub-research-loopback.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root,"Set KYUUBIKI_LESELANG_ROOT to the built, pinned Lese checkout");
const version=await describeLeselang(root);
const option=process.argv[2];
assert.ok(["--control","--fourth","--tight","--single"].includes(option));
const local=localStudyArgs(process.argv.slice(3));
assert.ok(process.argv.length===3 || (local && process.argv.length===6));
const provider=local?.model??"offline-fixture";
const fourth=option==="--fourth",tight=option==="--tight",expected=standExample(option.slice(2));
const n=expected.loadsN.length,total=3*n;
const exec=promisify(execFile);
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
  const snap=(name,page=workbench)=>page.screenshot({path:path.join(folder,name+".png")});
  const writes=[],calls=[];
  let carrier;
  if (local) await context.grantPermissions(["local-network-access"],{origin:"http://tauri.localhost"});
  await hub.route(local?local.origin+"/api/chat":"https://model.example/v1/chat/completions",async route=>{
    const req=route.request(),headers={"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    try {
      if (req.method()==="OPTIONS") return await route.fulfill({status:204,headers});
      assert.equal(req.method(),"POST");
      const {model,messages}=req.postDataJSON(), i=calls.length;
      assert.equal(model,provider);
      assert.ok(i<12 && !/job_id|worker_id|model_version_id|projectId|test-session-only/.test(req.postData()));
      const count=writes.filter(p=>p.endsWith("/jobs")).length;
      const {current:{stage},observation}=JSON.parse(messages[1].content);
      if (stage==="design") {
        assert.deepEqual(observation.brief,expected);
        assert.equal(observation.remaining,3-count/n);
        if (!calls.some(c=>c.stage===stage && c.solves===count)) await snap(!count?"layout":"revision-"+count/n);
      }
      const call={stage,solves:count};
      calls.push(call);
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
      const content=standProgram(messages,i,expected);
      await route.fulfill({headers,json:{choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}});
    } catch (e) { errors.push(e.message.slice(0,240)); await route.abort(); }
  });
  // Preserve the editor origin without ever touching the regular :3000 service.
  await workbench.route("http://127.0.0.1:3000/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    try {
      assert.ok(!req.headers().authorization && !req.postData()?.includes("test-session-only"));
      if (!["GET","HEAD"].includes(req.method()) && url.pathname!=="/api/v1/security-events") {
        const i=writes.length;
        const expected=i===0?/^projects$/:i===1?/^projects\/[\w-]+\/models$/:
          i===total*2+1?/^projects\/[\w-]+\/lese$/:i%2===0?/^fem\/truss-3d\/jobs$/:
          /^models\/[\w-]+\/versions\/after\/[\w-]+$/;
        assert.ok(calls.length>0 && i<=total*2+1 && url.pathname.startsWith("/api/v1/"));
        assert.match(url.pathname.slice(8),expected);
        writes.push(url.pathname);
      }
      const response=await route.fetch({url:frontend+url.pathname+url.search,maxRedirects:0});
      try { await route.fulfill({response}); } finally {await response.dispose();}
    } catch (e) {
      errors.push(url.pathname+": "+e.message.slice(0,200));
      await route.abort().catch(()=>{});
    }
  });
  try {
    await installer.goto(desktop.installerUrl,{waitUntil:"networkidle"});
    await hub.bringToFront();
    await open();
    carrier=await studyCarrier({root,hub,windows,installer,suite,inspect:()=>snap("installer",installer)});
    await hub.locator("#mission-lese").click();
    await hub.locator("#mission-lese-stand").click();
    if (local) {
      await hub.locator("#assistant-provider").selectOption("custom");
      await hub.locator("#assistant-model-preset").selectOption("ollama");
      await hub.locator("#assistant-base-url").fill(local.origin);
      assert.equal(await hub.locator("#assistant-api-key").inputValue(),"");
    } else await configure();
    await hub.locator("#assistant-model-name").fill(provider);
    await hub.locator("#mission-provider").click();
    await hub.locator("#mission-bind").check();
    await hub.locator("#mission-stand-summary").click();
    if (fourth) {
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
    const started=Date.now();
    await start();
    await hub.locator('#mission-room:is([data-tone="done"],[data-tone="failed"],[data-tone="stopped"])')
      .waitFor({timeout:local?900000:150000});
    const ms=Date.now()-started;
    assert.deepEqual(errors.concat(carrier.errors),[]);
    assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"done");
    assert.equal(await hub.locator("iframe").count(),0);
    assert.equal(windows.opened,1);
    assert.deepEqual([...new Set(carrier.trace.map(row=>row.window))].sort(),["hub","installer","workbench"]);
    assert.equal(await workbench.locator("#study-state").getAttribute("data-phase"),"done");
    await snap("hub-summary",hub);
    assert.equal(confirmations.length,local?0:1);
    assert.ok(local?calls.length>=9 && calls.length<=12:calls.length===10);
    assert.equal(writes.length,total*2+2);
    const controls=frame.locator("[data-review-load]");
    await frame.locator("#study-trial-1:enabled").waitFor({timeout:5000});
    assert.equal(await frame.locator(".assistant-float-launcher, .rail-button--assistant, [data-pilot-toggle]").count(), 0,
      "a project under Hub control does not offer a second model session");
    await snap("winner");
    const reviewed=[];
    for (let i=1;i<=3;i++) {
      await frame.locator("#study-trial-"+i).click();
      const preview=frame.locator('[data-review-design="'+i+'"]');
      await preview.waitFor({timeout:4000});
      assert.equal(await controls.locator("option").count(),n);
      const limiting=Number(await controls.inputValue());
      const label=await frame.locator("#study-trial-"+i+" bdi").first().textContent();
      assert.ok(label.startsWith((fourth?"工况 ":"Case ")+limiting+" · "));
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
    await hub.locator("#mission-report").click();
    await hub.waitForFunction(()=>window.__studySaves?.length===1);
    const [doc]=await hub.evaluate(()=>window.__studySaves);
    assert.equal(doc.kind,"page");
    const report=JSON.parse(doc.content);
    assert.deepEqual(report.rows.map(row=>row.jobId),reviewed);
    assert.equal(report.lese.model,provider);
    await save("report",report);
    const variant=fourth?"-four":tight?"-tight":n===1?"-single":"";
    await save("trial",{mode:(local?"--local":"--fixture")+"-stand"+variant+"-bind",builds,version,
      ms,calls,writes,reviewed,visits:carrier.trace,shell:"browser-fixture",author:provider});
    console.log({ms,calls:calls.length,visits:carrier.trace.length,writes:writes.length});
    await exec("cargo",["test","--locked","--offline","--target-dir","target/desktop-cache/macos",
      "--manifest-path","apps/hub-gui/src-tauri/Cargo.toml","native_export_from_study_receipts","--","--ignored"],
      {cwd:ROOT,env:{...process.env,KYUUBIKI_STUDY_RUN:path.basename(folder),CARGO_PROFILE_TEST_DEBUG:"0",CARGO_INCREMENTAL:"0"}});
    const {stdout}=await exec(process.execPath,["tests/integration/hub-lese-reopen.mjs",rel,api],{cwd:ROOT});
    console.log(stdout);
  } catch(e) {
    await snap("stopped",hub).catch(()=>{});
    console.error({calls,changes:writes.length,visits:carrier?.trace.slice(-3),errors,transport:carrier?.errors,
      status:await hub.locator("#mission-status").textContent({timeout:1000}).catch(()=>"no status")});
    throw e;
  } finally {
    await carrier?.close();
    await context.close();
    await installer.close();
  }
}

const desktop=await createDesktopShellRegressionEnvironment();
try {
  const browser=await launchStudyBrowser();
  try { await withStudyServices(suite=>exercise(browser,desktop,suite),{requiredSolver:"solve_truss_3d"}); }
  finally { await browser.close(); }
} finally { await desktop.cleanup(); }
