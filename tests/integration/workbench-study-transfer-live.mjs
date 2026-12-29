// Normal user controls + native SDK. This test neither loads a Lese bridge
// nor starts Python, a model API, or the user's installed runtime.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { runStudyController } from "./workbench-headless-control.shared.mjs";

const evidenceRoot = process.env.DEV_EVIDENCE_DIR || path.join(ROOT,"outputs");
await mkdir(evidenceRoot,{recursive:true});
const out = await mkdtemp(path.join(evidenceRoot,"workbench-sdk-"));
console.log(path.relative(ROOT,out));
const save = (name,object) => writeFile(path.join(out,name),JSON.stringify(object,null,2)+"\n",{mode:0o600,flag:"wx"});
const expected = {solve_kind:"axial_bar_1d",payload:{
  length:1.2,area:0.01,elements:6,tip_force:1800,youngs_modulus:210e9,
}};

async function open(page,frontend) {
  await page.goto(frontend+"/?newProject=blank",{waitUntil:"networkidle"});
  await page.locator('[aria-label="workbench-rail:system"]').click();
  await page.locator('[data-workbench-system-surface-tab="settings"]').click();
  await page.locator('[data-workbench-system-settings-page="scripts"]').click();
  await page.locator('[data-workbench-pwdt-page="headless"]').click();
  const panel = page.locator("[data-study-transfer]");
  await panel.waitFor({state:"visible"});
  return panel;
}

async function download(page,panel) {
  const event = page.waitForEvent("download");
  await panel.locator("[data-study-export]").click();
  const file = await event;
  assert.equal(file.suggestedFilename(),"axial_bar_1d.job.json");
  const model = JSON.parse(await readFile(await file.path(),"utf8"));
  await file.delete();
  assert.deepEqual(model,expected);
  return model;
}

async function choose(page,panel) {
  const event = page.waitForEvent("filechooser");
  await panel.locator("[data-study-verify]").click();
  return event;
}

async function verify(page,panel,filename) {
  const picker = await choose(page,panel);
  await picker.setFiles(path.join(out,filename));
}

async function readWithWorkflowPanel(page, id, result) {
  const workflow = {id:"verify/saved-study",steps:[
    {action:"job_fetch",payload:{job_id:id}},
    {action:"result_fetch",payload:{job_id:"{{steps.1.result.job_id}}"}},
  ]};
  const event = page.waitForEvent("filechooser");
  await page.locator("[data-headless-import]").click();
  await (await event).setFiles({name:"verify.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(workflow))});
  const draft = page.locator("[data-headless-draft]");
  await draft.filter({hasText:workflow.id}).waitFor({state:"visible"});
  // Do not run a default template or a partially imported program.
  assert.deepEqual(JSON.parse(await draft.innerText()),workflow);
  for (const format of ["json","html","batch"]) {
    const download = page.waitForEvent("download");
    await page.locator('[data-headless-export="'+format+'"]').click();
    const file = await download;
    const contents = await readFile(await file.path(),"utf8");
    await file.delete();
    if (format === "html") {
      assert.ok(contents.includes(workflow.id) && contents.includes(id));
    } else if (format === "json") {
      assert.deepEqual(JSON.parse(contents).workflow,workflow);
    } else {
      const batch = JSON.parse(contents);
      assert.equal(batch.workflow_id,workflow.id);
      assert.deepEqual(batch.steps[1].payload.fields.job_id,{kind:"binding",source:{kind:"step_result",step:1,output:"job_id"}});
    }
  }
  await page.locator("[data-headless-run]").click();
  const prefix = "[result] step 2 result_fetch: ";
  const log = page.locator("[data-headless-log]").filter({hasText:prefix});
  await log.waitFor({state:"visible"});
  const rows = (await log.innerText()).split("\n");
  assert.deepEqual(rows.slice(0,4),["[step 1] start job_fetch","[step 1] done job_fetch",
    "[step 2] start result_fetch","[step 2] done result_fetch"]);
  const record = JSON.parse(rows.find(row => row.startsWith(prefix)).slice(prefix.length));
  assert.equal(record.job_id,id);
  for (const field of ["tip_displacement","max_stress","reaction_force"]) assert.equal(record.result[field],result[field]);
}

await withStudyServices(async ({frontend,api,observeAgents}) => {
  const browser = await launchStudyBrowser();
  const reads=[],writes=[],errors=[],startupAudit=[];
  let opening=true;
  function trace(r) {
    const route=new URL(r.url()).pathname;
    if (opening && route==="/api/v1/security-events" && r.method()==="POST") {
      const {action,source}=r.postDataJSON();
      startupAudit.push({action,source});
    } else if (route.startsWith("/api/") && !["GET","OPTIONS","HEAD"].includes(r.method())) writes.push(route);
    if (/^\/api\/v1\/(jobs|results)\/[^/]+$/.test(route)) reads.push(route);
    if (/pyodide|__test_leselang/.test(route)) errors.push("unexpected VM");
  }
  async function fresh() {
    opening=true;
    const page=await browser.newPage({viewport:{width:1400,height:900},serviceWorkers:"block"});
    page.setDefaultTimeout(8000);
    page.on("pageerror",err=>errors.push(err.name));
    page.on("request",trace);
    const panel=await open(page,frontend);
    opening=false;
    for (const event of startupAudit) assert.deepEqual(event,{action:"governance/runtime-drift",source:"governance"});
    return {page,panel};
  }
  try {
    const before=await observeAgents();
    const original=await fresh();
    const model=await download(original.page,original.panel);
    const pendingPicker=await choose(original.page,original.panel);
    await original.panel.locator("[data-study-close]").click();
    assert.equal(await pendingPicker.element().evaluate(input => input.isConnected),false);
    await original.panel.locator("[data-study-export]").waitFor({state:"visible"});
    await original.page.close();
    const run=await runStudyController(api,"callback",model);
    await save("result.json",run);
    await save("receipt.json",run.record);
    await save("request.json",model);
    const {job_id:id,record:{result}}=run;
    const {page,panel}=await fresh();
    assert.equal(await page.locator("[data-study-show]").count(),0);
    const empty=await choose(page,panel);
    await empty.setFiles([]);
    await panel.locator("[data-study-export]").waitFor({state:"visible"});
    assert.equal(await empty.element().evaluate(input => input.isConnected),false);
    assert.equal(await panel.getByRole("alert").count(),0);
    assert.deepEqual(reads,[]);
    const wrong=structuredClone(run);
    wrong.record.result.input.tip_force++;
    await save("wrong.json",wrong);
    await verify(page,panel,"wrong.json");
    await panel.getByRole("alert").waitFor({state:"visible"});
    assert.deepEqual(reads,[]);
    assert.equal(await page.locator("[data-study-show]").count(),0);
    await verify(page,panel,"result.json");
    const show=panel.locator("[data-study-show]");
    await show.waitFor({state:"visible"});
    assert.equal(await panel.getByRole("alert").count(),0);
    assert.ok((await panel.getByRole("status").innerText()).includes(id));
    const pair=["/api/v1/jobs/"+id,"/api/v1/results/"+id];
    assert.deepEqual(reads,pair);
    assert.equal(await page.locator('[data-workbench-inspector-tab="result"]').count(),0);
    await page.screenshot({path:path.join(out,"preview.png")});
    // Cancel after the final GET has left the browser, not before the user
    // authorized display. The real response is delivered, never substituted.
    const pending=page.waitForResponse(r => new URL(r.url()).pathname===pair[1]);
    await page.route("**"+pair[1],async route=>{
      await panel.locator("[data-study-close]").click();
      await route.continue();
    },{times:1});
    await show.click();
    const reply=await pending;
    assert.equal(reply.status(),200);
    assert.equal(await reply.finished(),null);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('[data-workbench-inspector-tab="result"]').count(),0);
    assert.equal(await show.count(),0);
    assert.deepEqual(reads,[...pair,...pair]);
    await verify(page,panel,"receipt.json");
    await show.waitFor({state:"visible"});
    assert.ok((await panel.getByRole("status").innerText()).includes(id));
    await show.click();
    const details=page.locator('[data-workbench-inspector-result-page="details"]');
    for (const [field,value] of [["tip_displacement",1800*1.2/(0.01*210e9)],["max_stress",180000],["reaction_force",-1800]]) {
      const metric=details.locator('[data-workbench-metric="'+field+'"] strong');
      assert.equal(await metric.innerText(),value.toExponential(3));
      assert.ok(Math.abs(result[field]-value) <= 1e-12 * Math.abs(value));
    }
    assert.deepEqual(reads,[...pair,...pair,...pair,...pair]);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    await page.screenshot({path:path.join(out,"returned.png")});
    await readWithWorkflowPanel(page,id,result);
    assert.deepEqual(reads,[...pair,...pair,...pair,...pair,...pair]);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    const after=await observeAgents();
    const starts=after.map((a,i)=>{
      assert.equal(a.instance,before[i].instance);
      return a.starts-before[i].starts;
    });
    assert.deepEqual([...starts].sort(),[0,1]);
    const list=async name=>{
      const response=await fetch(api+"/api/v1/"+name,{redirect:"error",signal:AbortSignal.timeout(5000)});
      assert.equal(response.status,200);
      return (await response.json())[name];
    };
    assert.deepEqual((await list("jobs")).map(j=>j.job_id),[id]);
    assert.deepEqual(await list("projects"),[]);
    const evidence={id,kind:model.solve_kind,reopened:true,cancelledLateDisplay:true,wrongFileRejected:true,
      emptyPickerRecovered:true,cancelledPendingPickerDetached:true,headlessBatchReadback:true,
      verifiedFiles:["result.json","receipt.json"],
      reads,writes,starts,errors,startupAudit,
      tipM:result.tip_displacement,stressPa:result.max_stress,reactionN:result.reaction_force};
    await save("observed.json",evidence);
    console.log("verified manual SDK exchange",id,evidence.tipM,evidence.stressPa);
  } catch (err) {
    await browser.contexts().at(-1)?.pages()[0]?.screenshot({path:path.join(out,"failure.png")});
    throw err;
  } finally {
    await browser.close();
  }
},{requiredSolver:"solve_bar_1d"});
