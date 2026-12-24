// A real Hub UI and Workbench, isolated Orchestra/agents and blank library.
// Only the shell/file picker and (by default) the planner are simulated.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkTrussViewport, compareSolves, verifyLibrary } from "./hub-truss-check.shared.mjs";
import { checkStudyProject, checkStudyRestart } from "./hub-truss-project.shared.mjs";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser, missionBrowser } from "./hub-research.shared.mjs";
import { withStudyRestart, withStudyServices } from "./hub-research-live.shared.mjs";

const [mode = "--fixture", model, port, scenario] = process.argv.slice(2);
const live = mode === "--local-model";
const takeover = mode === "--takeover";
if (live) {
  assert.match(model, /^[a-zA-Z0-9_.:-]{1,80}$/);
  assert.match(port, /^\d{5}$/);
  assert.ok(+port >= 11000 && +port <= 65535);
} else if (!takeover) assert.equal(mode,"--fixture");
const gantry = live && scenario === "--gantry";
const goal = gantry ? "Design a lightweight aluminum instrument gantry (E=69 GPa) from scratch. Five joints in mm are required: [0,0], [720,0], [360,220], [180,145], [540,145]. The first two are the pin and roller; the instrument loads act on the center top joint. Choose connectivity and sizes yourself. Use a symmetric, triangulated layout. First satisfy every limit, then minimize total bar volume. Revise after checking the results." :
  "Design an aluminum tabletop instrument stand, E = 69 GPa. The pin and roller are at (0,0) and (600,0) mm. Support a sensor at (300,180) mm. Choose connectivity and bar sizes yourself. Evaluate all cases and try to reduce volume in a second design.";
const brief = gantry ? {"spanMm":720,"displacementMm":0.28,"stressMPa":26,"forcesN":[[0,-210],[70,-150],[-65,-135],[25,-190]],"calls":8,"loadPointMm":[360,220],"modulusGPa":69,"otherJointsMm":[[180,145],[540,145]]} :
  {"spanMm":600,"displacementMm":0.35,"stressMPa":35,"forcesN":[[0,-150],[40,-110],[-40,-110]],"calls":5};
const {forcesN:forces,calls:limit} = brief;
const design = {nodes:[[0,0],[600,0],[300,180]],pin:0,roller:1,loadNode:2,modulusGPa:69,
  bars:[[0,1],[0,2],[1,2]].map(([i,j]) => ({i,j,areaMm2:5}))};
const replies = [{...design,roller:2},design,{areasMm2:[10,10,10]},{areasMm2:[9,8,8]},{areasMm2:[]}];
const output = path.join(ROOT, "outputs");
await mkdir(output, {recursive:true});
const out = await mkdtemp(path.join(output, "truss-study-"));
console.log(path.relative(ROOT, out));
const save = (file, data) => writeFile(path.join(out,file), JSON.stringify(data,null,2)+"\n",{mode:0o600,flag:"wx"});

async function run(browser,{frontend,api}) {
  const {page,workbench,context,frame,open,configure,start,errors,confirmations} = await missionBrowser(browser,{
    frontend,width:1512,height:940,language:"en",
  });
  const origin = live ? "http://127.0.0.1:"+port : "https://model.example";
  const endpoint = origin + (live ? "/api/chat" : "/v1/chat/completions");
  const snap = name => (workbench.url() === "about:blank" ? page : workbench).screenshot({path:path.join(out,name+".png")});
  const calls = [], writes = [], reads = [], events = [];
  let hold;
  const waiting = new Promise(resolve => { hold = resolve; });
  const began = performance.now();
  const stored = new Map();
  const rows = () => Array.from(stored.values(),({job,result})=>({jobId:job.job_id,
    workerId:job.worker_id,projectId:job.project_id,versionId:job.model_version_id,result}));
  const elapsed = () => Math.round(performance.now()-began);
  if (live && browser.browserType().name() === "chromium")
    await context.grantPermissions(["local-network-access"],{origin:"http://tauri.localhost"});
  await page.route(origin+"/**", async route => {
    const req = route.request();
    const headers = {"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    try {
      assert.equal(req.url(),endpoint);
      if (req.method() === "OPTIONS") return await route.fulfill({status:204,headers});
      assert.equal(req.method(),"POST");
      assert.ok(!live || (!req.headers().authorization && !req.headers().cookie));
      const body = req.postDataJSON();
      assert.equal(body.model,live ? model : "design-model");
      assert.equal(body.messages.length,2);
      assert.ok(!/test-session-only|job_id|worker_id|model_version_id|project(Id|_id)/.test(req.postData()));
      const card = JSON.parse(body.messages[1].content);
      assert.equal(card.goal,goal);
      const scaling = !!card.range;
      if (scaling) {
        assert.ok(card.checked.length);
        assert.ok(card.worstRatio>0 && card.range.min>0 && card.range.max>=card.range.min);
      } else assert.deepEqual(card.casesFxFyN,forces);
      assert.equal(writes.length,card.checked.length ? 1+2*card.checked.length*forces.length : 0);
      if (card.checked.length && !scaling) assert.equal(card.evidence.length,forces.length);
      if (!live && calls.length === 1) assert.ok(card.fix);
      const n = calls.length;
      assert.ok(n<limit);
      calls.push({ms:elapsed(),checked:card.checked.length,repair:!!card.fix,scaling});
      if (card.checked.length) await snap("review-"+(n+1));
      if (live) {
        const response = await route.fetch({maxRedirects:0,timeout:114000});
        try { return await route.fulfill({response,headers}); } finally { await response.dispose(); }
      }
      const respond = () => route.fulfill({headers,json:{choices:[{message:{
        role:"assistant",content:JSON.stringify(replies[n])},finish_reason:"stop"}]}});
      if (takeover && card.checked.length) return hold(respond);
      if (!n) await page.locator("#mission-stop").click({trial:true,timeout:3000});
      return await respond();
    } catch(e) {
      errors.push("model: "+e.message.slice(0,160));
      await route.abort().catch(()=>{});
    }
  });
  await workbench.route("http://127.0.0.1:3000/**", async route => {
    const req = route.request(), url = new URL(req.url());
    try {
      assert.ok(!req.headers().authorization && !req.postData()?.includes("test-session-only"));
      if (req.method()==="POST") {
        if (url.pathname !== "/api/v1/security-events") {
          const i = writes.length;
          const allowed = i===0 ? /^projects$/ : i===1 ? /^projects\/[\w-]+\/models$/ :
            i%2===0 ? /^fem\/truss-2d\/jobs$/ : /^models\/[\w-]+\/versions\/after\/[\w-]+$/;
          assert.ok(calls.length && i<=2*forces.length*limit);
          assert.match(url.pathname,/^\/api\/v1\//);
          assert.match(url.pathname.slice(8),allowed);
          writes.push({path:url.pathname,body:req.postDataJSON()});
          events.push({ms:elapsed(),write:url.pathname});
        }
      } else {
        assert.ok(["GET","HEAD"].includes(req.method()));
        if (url.pathname.startsWith("/api/")) reads.push(url.pathname);
      }
      const response = await route.fetch({url:frontend+url.pathname+url.search,maxRedirects:0});
      try {
        if (response.ok() && /^\/api\/v1\/jobs\/[\w-]+$/.test(url.pathname)) {
          const job = await response.json();
          if (job?.result && job.job?.status==='completed') stored.set(job.job.job_id,job);
        }
        if (!response.ok()) events.push({ms:elapsed(),status:response.status(),path:url.pathname});
        return await route.fulfill({response});
      } finally { await response.dispose(); }
    } catch(e) {
      if (!/closed|aborted/i.test(e.message)) errors.push(url.pathname+" "+e.message.slice(0,160));
      await route.abort().catch(()=>{});
    }
  });
  try {
    await open();
    await page.locator("#mission-truss").click();
    await page.locator("#mission-goal").fill(goal);
    for (const [field,value] of Object.entries({span:brief.spanMm,move:brief.displacementMm,
      stress:brief.stressMPa,forces:forces.join("\n"),point:brief.loadPointMm?[brief.loadPointMm,...brief.otherJointsMm].join("\n"):"",modulus:brief.modulusGPa??""}))
      await page.locator("#mission-truss-"+field).fill(String(value));
    await page.locator("#mission-truss-calls").selectOption(String(limit));
    if (live) {
      await page.locator("#assistant-provider").selectOption("custom");
      await page.locator("#assistant-model-preset").selectOption("ollama");
      await page.locator("#assistant-base-url").fill(origin);
      await page.locator("#assistant-model-name").fill(model);
      assert.equal(await page.locator("#assistant-api-key").inputValue(),"");
      await page.locator("#mission-provider").click();
    } else await configure();
    await snap("approval");
    await start();
    if (takeover) {
      // Hold the first revision proposal until the editor has handed control back.
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("No revision request after the first design")), 60000);
      });
      const respond = await Promise.race([waiting,timeout]).finally(() => clearTimeout(timer));
      await page.locator("#mission-stop").click();
      await frame.locator('[data-editor-mode="manual"]').waitFor();
      await page.locator("#mission-new").waitFor();
      await respond();
      // Jobs point to versions. Check their owner against the editor's actual save target.
      const modelId = /^\/api\/v1\/models\/([\w-]+)\/versions\/after\//.exec(writes[3]?.path)?.[1];
      assert.ok(modelId);
      const results = Array.from(stored.values(), ({job}) => ({
        jobId:job.job_id, modelId, versionId:job.model_version_id,
      }));
      assert.equal(results.length, forces.length);
      await verifyLibrary(page.request,api,{
        jobGroup:rows()[0].projectId, brief, designs:[{
          design:{...design,bars:design.bars.map(({i,j,areaMm2}) => [i,j,areaMm2])},results,
        }],
      },writes);
      assert.equal(await page.locator("#mission-room").getAttribute("data-tone"),"stopped");
      assert.equal(await page.locator("#mission-report").isVisible(),false);
      assert.equal(calls.length,3);
      assert.equal(writes.length,1+2*forces.length);
      assert.deepEqual(errors,[]);
      await snap("takeover");
      console.log(JSON.stringify({mode,jobs:results.length,writes:writes.length,lateReply:"not applied"}));
      return;
    }
    await page.locator('#mission-room:is([data-tone="done"],[data-tone="failed"],[data-tone="stopped"])')
      .waitFor({timeout:live ? 480000 : 180000});
    await snap("results");
    assert.deepEqual(errors,[]);
    assert.equal(await page.locator("#mission-room").getAttribute("data-tone"),"done");
    assert.equal(confirmations.length,live ? 0 : 1);
    await frame.locator('[data-editor-mode="done"]').waitFor();
    await page.locator("#mission-report").click();
    await page.waitForFunction(()=>window.__studySaves?.length===1);
    await page.locator("#mission-format").selectOption("report");
    await page.locator("#mission-report").click();
    await page.waitForFunction(()=>window.__studySaves?.length===2);
    const [html,json] = await page.evaluate(()=>window.__studySaves);
    assert.equal(html.content,json.content);
    assert.ok(!json.content.includes("test-session-only"));
    const doc = JSON.parse(json.content);
    assert.equal(doc.modelCalls.length,calls.length);
    assert.equal(doc.progress.jobs,doc.designs.length*forces.length);
    assert.equal(writes.length,1+2*doc.progress.jobs);
    assert.equal(await frame.locator("[data-truss-best]").getAttribute("data-truss-best"),String(doc.best??"none"));
    if (!live) assert.equal(doc.designs.length,3);
    assert.deepEqual(doc.brief,brief);
    if (gantry) {
      const {nodes,pin,roller,loadNode,modulusGPa} = doc.designs[0].design;
      assert.deepEqual(nodes[pin],[0,0]);
      assert.deepEqual(nodes[roller],[720,0]);
      assert.deepEqual(nodes[loadNode],[360,220]);
      assert.equal(modulusGPa,69);
      assert.deepEqual(nodes.map(n=>n.join()).sort(),["0,0","180,145","360,220","540,145","720,0"]);
    }
    compareSolves(doc,rows(),!gantry);
    await save("viewport.json", await checkTrussViewport(frame, doc, rows()));
    await verifyLibrary(page.request,api,doc,writes);
    await save("report.json",doc);
    const transfer = live ? null : await checkStudyProject(browser, {frontend,api}, out, doc, rows());
    console.log(JSON.stringify({mode,ms:elapsed(),planner:doc.planner,calls:doc.modelCalls,
      jobs:doc.progress.jobs,best:doc.best,designs:doc.designs.map(({volumeCm3,maxMm,peakMPa,pass})=>({volumeCm3,maxMm,peakMPa,pass}))}));
    if (transfer) return { transfer, solves:rows() };
  } catch(e) {
    await snap("failed").catch(()=>{});
    console.error(errors,await page.locator("#mission-status").textContent({timeout:500}).catch(()=>"no status"));
    throw e;
  } finally {
    await save("solves.json",rows());
    await save("events.json",{mode,elapsed:elapsed(),calls,events,reads});
    await context.close();
  }
}

async function study(services) {
  const browser = await launchStudyBrowser();
  try { return await run(browser,services); } finally { await browser.close(); }
}

if (mode === "--fixture") {
  await withStudyRestart(study, async (services, { transfer, solves }) => {
    const browser = await launchStudyBrowser();
    try {
      const restart = await checkStudyRestart(browser, services, transfer, solves);
      await save("study-transfer.json", { ...transfer, restart });
      console.log("Restart:", JSON.stringify(restart));
    } finally { await browser.close(); }
  });
} else {
  await withStudyServices(study);
}
