// Run after Hub has opened an empty study. Hold a REAL completed job response,
// take over through the editor, and release the old read only after v2 solves.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { driver, proposal } from "./hub-harness-author.shared.mjs";
import { holdTerminal } from "./hub-harness-takeover.shared.mjs";
import { physicalInput } from "./hub-harness-readback.shared.mjs";
import { readbackSpatialRevisions } from "./workbench-takeover-readback.shared.mjs";
import { checkOpticalSolution, checkSpatialTrial } from "./hub-harness-spatial-audit.shared.mjs";
import { solverInput } from "../../apps/desktop-shared/ui/harness-tools.js";

const edit={node:2,axis:"y",from:-120,to:-120.12};
const jobTime=5000;

function auditVersion(bundle,input,n) {
  const version=bundle.model_versions.find(v=>v.version_number===n);
  const job=bundle.jobs.find(j=>j.model_version_id===version.version_id);
  const result=bundle.results.find(r=>r.job_id===job.job_id).result;
  assert.equal(job.status,"completed");
  assert.equal(version.model_id,bundle.models[0].model_id);
  assert.equal(version.project_id,bundle.project.project_id);
  for (const mesh of [result.input,version.payload]) assert.deepEqual(physicalInput(mesh),solverInput(input));
  const metrics={max_displacement:result.max_displacement,max_stress:result.max_stress};
  const readings=result.nodes.map(p=>[p.ux,p.uy,p.uz]);
  const audit=checkSpatialTrial({input,metrics,readings},result);
  return {job:job.job_id,version:version.version_id,worker:job.worker_id,loadN:input.nodes[2][7],
    ...audit,within:audit.maxDispMm<=0.45 && audit.maxStressMPa<=50};
}

// Inject one stale *read* only after verifying the unmodified on-disk export.
// All writes, both solves and the first download use the real isolated stack.
async function staleControl(page,download,frontend,local,v1,v2,saveBytes) {
  const url=frontend+"/api/v1/jobs/"+encodeURIComponent(v2.job);
  const older=local.results.find(r=>r.job_id===v1.job);
  const newer=local.results.find(r=>r.job_id===v2.job);
  const seen=[];
  const stale=async route=>{
    const res=await route.fetch({maxRedirects:0});
    try {
      const body=await res.json();
      seen.push({method:route.request().method(),status:res.status(),job:body.job.job_id,result:body.result});
      await route.fulfill({response:res,json:{...body,result:older.result}});
    } finally {await res.dispose();}
  };
  await page.route(url,stale);
  let partial;
  try {partial=await download(true);}
  finally {await page.unroute(url,stale);}
  assert.deepEqual(seen,[{method:"GET",status:200,job:v2.job,result:newer.result}]);
  for (const field of ["project","active_model_id","active_version_id","model_versions"]) {
    assert.deepEqual(partial.local[field],local[field],field);
  }
  const jobs=structuredClone(local.jobs);
  delete jobs.find(job=>job.job_id===v2.job).units;
  assert.deepEqual(partial.local.jobs,jobs);
  assert.deepEqual(partial.local.results,[older]);
  await saveBytes("T6-stale-control",partial.bytes);
  const recovered=await download(false);
  assert.deepEqual(recovered.local.results,local.results);
  assert.equal(recovered.local.active_version_id,v2.version);
  return {source:"injected v1 result in v2 GET response",partial:true,retained:v1.job,
    excluded:v2.job,sha256:partial.sha256,recoveredResults:recovered.local.results.length};
}

export async function takeOverOptical({suite,hub,workbench,windows,carrier,input,index,errors,start,
  calls,writes,checkpoints,snap,save,saveBytes}) {
  const {api,frontend}=suite;
  const baseline=structuredClone(input);
  assert.equal(baseline.nodes[edit.node][7],edit.to);
  baseline.nodes[edit.node][7]=edit.from;
  const first=proposal(input.tool,{nodes:JSON.stringify(baseline.nodes),
    members:JSON.stringify(baseline.members),inspect:"select_loads,view_top,focus"});
  const route="https://model.example/v1/chat/completions";
  await hub.route(route,async request=>{
    const headers={"access-control-allow-origin":"http://tauri.localhost",
      "access-control-allow-methods":"POST","access-control-allow-headers":"authorization, content-type"};
    try {
      if (request.request().method()==="OPTIONS") return await request.fulfill({status:204,headers});
      const {messages}=request.request().postDataJSON();
      assert.ok(calls.length<2,"Takeover must end planning");
      if (!calls.length) assert.match(messages[1].content,/two complete independent Lese programs/);
      else {
        const card=JSON.parse(messages[1].content);
        assert.match(card.goal,/120 N/);
        assert.deepEqual(card.verified,[]);
      }
      const content=calls.length ? first : JSON.stringify(driver);
      calls.push(content);
      await request.fulfill({headers,json:{choices:[{message:{role:"assistant",content},finish_reason:"stop"}]}});
    } catch(error) {
      errors.push(error.message.slice(0,180));
      await request.abort().catch(()=>{});
    }
  });
  const take=await holdTerminal({workbench,frontend,errors},edit);
  const pane=()=>workbench.frames().find(f=>f.url().includes("/research/harness"));
  const before=Date.now();
  await start();
  const observed=await take(pane,"overlap",name=>snap("T"+index+"-"+name));
  await hub.locator("#mission-new:visible").waitFor({timeout:15000});
  assert.equal(await hub.locator("#mission-room").getAttribute("data-tone"),"stopped");
  assert.equal(await hub.locator("#mission-report").isVisible(),false);
  assert.deepEqual([calls.length,writes.length,checkpoints.length],[2,5,2]);
  assert.deepEqual(windows.journal.completed,checkpoints);
  assert.ok(carrier.trace.every(r=>r.effects && !r.error && !r.failure && !r.rejected));
  const {original,newer,frame}=observed;
  const res=await fetch(api+"/api/v1/projects/"+original.project+"/bundle",
    {redirect:"error",signal:AbortSignal.timeout(jobTime)});
  assert.equal(res.status,200);
  const bundle=await res.json();
  assert.deepEqual([bundle.models.length,bundle.model_versions.length,bundle.jobs.length,bundle.results.length],[1,2,2,2]);
  const v1=auditVersion(bundle,baseline,1),v2=auditVersion(bundle,input,2);
  assert.deepEqual([v1.job,v1.version,v2.version],[observed.job.job_id,original.version,newer.version]);
  assert.notEqual(v1.job,v2.job);
  assert.equal(bundle.models[0].latest_version_id,v2.version);
  assert.equal(v1.volumeMm3,v2.volumeMm3);
  for (const key of ["maxDispMm","maxStressMPa","energyJ"]) {
    const ratio=(edit.to/edit.from)**(key==="energyJ"?2:1);
    assert.ok(Math.abs(v2[key]/v1[key]-ratio)<1e-10,key+" must track the load change");
  }
  const consoleText=await frame.locator('[data-workbench-panel="console"]').textContent({timeout:jobTime});
  assert.ok(consoleText.includes(v2.job) && !consoleText.includes(v1.job),"stale job in console");
  assert.equal(await frame.locator("[data-harness-metric],[data-follow-take]").count(),0);
  const readout=await frame.locator("[data-workbench-3d-readout]").textContent({timeout:jobTime});
  assert.ok(readout.includes("n2 · selected node") && readout.includes("|u| "+(v2.maxDispMm/1000).toExponential(5)+" m"),
    "selected point does not match v2: "+readout);
  assert.ok(readout.includes(v2.maxDispMm.toPrecision(6)+" mm"));
  assert.ok(!readout.includes(v1.maxDispMm.toPrecision(6)+" mm"));
  const overflow=await frame.locator("[data-workbench-3d-readout]").evaluate(card=>{
    const width=card.querySelector("rect").width.baseVal.value;
    return [...card.querySelectorAll("text")].filter(t=>t.getBBox().x+t.getBBox().width>width).map(t=>t.textContent);
  });
  assert.deepEqual(overflow,[]);
  const proof={index,calls:calls.length,writes,v1,v2,readout,bundle,elapsed:Date.now()-before};
  await save("optical/T"+index+"-jobs",proof);
  await workbench.close();
  const reopened=await readbackSpatialRevisions(frontend,bundle,async({page,bytes,local,download})=>{
    await saveBytes("T"+index,bytes);
    if (index===6) return {negativeControl:await staleControl(page,download,frontend,local,v1,v2,saveBytes)};
  });
  assert.equal(reopened.latest,v2.version);
  assert.deepEqual([...errors,...carrier.errors],[]);
  assert.deepEqual([calls.length,writes.length],[2,5]);
  await save("optical/T"+index+"-reopened",reopened);
  console.log("T"+index,v1.maxDispMm,v2.maxDispMm,"mm",v1.within,v2.within,"two versions reopened");
  return {index,v1,v2,reopened};
}

// Deliberately run after destroying the study database. A fresh editor must
// be able to read the files on disk without looking up the previous jobs.
export async function verifyOpticalArchives(browser,folder,{frontend,api,observeAgents},sizes) {
  const page=await browser.newPage({viewport:{width:1390,height:920}});
  const unexpected=[],proof=[];
  const root=path.join(folder,"optical");
  const emptyHistory=async()=>{
    const res=await fetch(api+"/api/v1/jobs",{signal:AbortSignal.timeout(5000),redirect:"error"});
    assert.equal(res.status,200);
    assert.deepEqual((await res.json()).jobs,[]);
    assert.deepEqual((await observeAgents()).map(a=>a.starts),[0,0]);
  };
  try {
    await emptyHistory();
    page.setDefaultTimeout(10000);
    page.on("pageerror",err=>unexpected.push(err.name));
    page.on("request",req=>{
      const url=new URL(req.url());
      if (url.pathname.startsWith("/api/") && url.pathname!=="/api/v1/security-events" &&
        (!["GET","OPTIONS","HEAD"].includes(req.method()) || url.pathname.startsWith("/api/v1/jobs/"))) {
        unexpected.push([req.method(),url.pathname]);
      }
    });
    await page.goto(frontend+"/?newProject=blank&desktopLanguage=en",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiGui?.state().projectCatalogLoaded);
    await page.evaluate(()=>window.__kyuubikiPwdt.openSidebar("library"));
    await page.evaluate(()=>window.__kyuubikiPwdt.openTabs({libraryTab:"projects"}));
    for (const tab of ["manage","exchange"])
      await page.locator('[data-workbench-library-project-page="'+tab+'"]').click();
    const reader=page.locator(".project-archive-reader");
    const picker=reader.locator('[data-workbench-library-project-action="inspect-results"]');
    assert.ok(await picker.isVisible());
    const select=reader.locator('[data-workbench-archive="job"]');
    const table=reader.locator('[data-workbench-archive="displacements"]');
    const {rows}=JSON.parse(await readFile(path.join(folder,"takeover.json"),"utf8"));
    assert.equal(rows.length,6);
    for (const {index,v1,v2,reopened} of [...rows,{...rows[5],index:"6-stale-control"}]) {
      const partial=typeof index==="string";
      const name="T"+index+".kyuubiki.json";
      const file=path.join(root,name);
      const bytes=await readFile(file);
      const digest=createHash("sha256").update(bytes).digest("hex");
      assert.equal(digest,(partial ? reopened.negativeControl : reopened).sha256);
      const {bundle}=JSON.parse(await readFile(path.join(root,"T"+parseInt(index,10)+"-jobs.json"),"utf8"));
      await picker.setInputFiles(file);
      await select.waitFor();
      assert.equal(await select.locator("option").count(),2);
      const readings=[];
      for (const {job,version} of [v1,v2]) {
        await select.selectOption(job);
        assert.equal(await select.inputValue(),job);
        assert.ok((await select.locator("option:checked").textContent()).startsWith(job===v1.job ? "v1 · " : "v2 · "));
        if (partial && job===v2.job) {
          assert.equal(await table.count(),0);
          assert.equal(await reader.locator("details").count(),1);
          readings.push({job,version,excluded:true});
          continue;
        }
        const result=bundle.results.find(r=>r.job_id===job).result;
        assert.equal(await table.locator("thead th").last().innerText(),"uy (m)");
        const values=await table.locator("tbody tr").evaluateAll(list=>list.map(tr=>{
          const data=tr.querySelector("td data");
          const b=data.getBoundingClientRect(),cell=tr.cells[1].getBoundingClientRect();
          return [tr.cells[0].textContent,data.value,data.title,data.textContent,
            data.getClientRects().length,b.left>=cell.left && b.right<=cell.right];
        }));
        assert.deepEqual(values,result.nodes.map(({id,uy})=>{
          const raw=String(uy);
          return [id,raw,raw+" m",raw.length>12 ? uy.toExponential(5) : raw,1,true];
        }));
        const details=reader.locator("details").nth(1);
        await details.locator("summary").click();
        const archived=JSON.parse(await details.locator("pre").innerText());
        assert.deepEqual(archived,result);
        const analytical=checkOpticalSolution(sizes[parseInt(index,10)-1],job===v1.job ? 120 : 120.12,archived);
        await details.locator("summary").click();
        readings.push({job,version,uyM:values.map(([id,value])=>[id,value]),analytical});
      }
      if (index===6) {
        await page.screenshot({path:path.join(root,"T6-readonly.png")});
        // Drop only the old checkpoint, keeping its attached result. A broken
        // replacement must clear the last displayed table and allow same-name retry.
        const broken=JSON.parse(bytes);
        broken.model_versions=broken.model_versions.filter(v=>v.version_id!==v1.version);
        assert.equal(broken.model_versions.length,1);
        await picker.setInputFiles({name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(broken))});
        const alert=reader.getByRole("alert");
        await alert.waitFor();
        assert.match(await alert.innerText(),/missing model version/);
        assert.equal(await select.count(),0);
        assert.equal(await table.count(),0);
        await page.screenshot({path:path.join(root,"T6-missing-checkpoint.png")});
        await picker.setInputFiles(file);
        await select.waitFor();
        assert.equal(await alert.count(),0);
        await select.selectOption(v1.job);
        await table.waitFor();
        assert.deepEqual(await table.locator("tbody tr").evaluateAll(rows=>rows.map(tr=>
          [tr.cells[0].textContent,tr.querySelector("td data").value])),readings[0].uyM);
      }
      await reader.locator('[data-workbench-archive="close"]').click();
      await select.waitFor({state:"detached"});
      assert.equal(await table.count(),0);
      proof.push({name,digest,readings,...(index===6 ? {
        missingCheckpoint:{removed:v1.version, rejected:true, sameNameRetryJob:v1.job}
      } : {})});
    }
    await emptyHistory();
    assert.deepEqual(unexpected,[]);
    await writeFile(path.join(folder,"readonly.json"),JSON.stringify({source:"fresh library after study shutdown",
      triggeredJobs:0,projectWrites:0,proof},null,2),{flag:"wx"});
    console.log("Reopened 6 full files and a partial control in an empty library, 0 solves or project writes");
  } finally {await page.close();}
}
