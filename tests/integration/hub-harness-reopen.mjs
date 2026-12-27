// No Hub or API access. Reopen exactly one offline export and compare it
// against the corresponding observer's independent read of the study database.
import assert from "node:assert/strict";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { physicalInput } from "./hub-harness-readback.shared.mjs";
import { checkSpatialTrial } from "./hub-harness-spatial-audit.shared.mjs";

const [folder,snapshot,name="harness-study.html"]=process.argv.slice(2);
const native=/^outputs\/native-harness-[a-zA-Z0-9]{6}$/.test(folder);
assert.ok(native || /^outputs\/harness-live-[a-zA-Z0-9]{6}\/[a-z0-9_-]{1,32}$/.test(folder));
assert.match(name,/^[a-zA-Z0-9_-]{1,100}\.html$/);
if (native) assert.match(snapshot,/^readback-\d+$/);
const dir=path.join(ROOT,folder);
const file=path.join(dir,name);
const proof=native ? path.join(dir,snapshot+".json") : dir+".json";
for (const p of [file,proof]) assert.equal(await realpath(p),p);
const raw=JSON.parse(await readFile(proof,"utf8"));
const rows=native?raw.rows:raw.jobs;
const url=pathToFileURL(file).href;
const browser=await launchStudyBrowser();
try {
  const offline=browser.browserType().name()!=="webkit";
  const ctx=await browser.newContext({offline,javaScriptEnabled:false,serviceWorkers:"block",viewport:{width:1160,height:880}});
  const requests=[];
  ctx.on("request",req=>requests.push(req.url()));
  await ctx.route("**/*",route=>{
    const r=route.request();
    return r.url()===url && r.method()==="GET" && r.isNavigationRequest() ? route.continue() : route.abort();
  });
  const page=await ctx.newPage();
  await page.goto(url);
  if (!offline) await ctx.setOffline(true);
  assert.equal(await page.locator("script,iframe,object,embed").count(),0);
  assert.deepEqual(requests,[url]);
  const report=JSON.parse(await page.locator("details pre").textContent());
  assert.equal(report.format,"kyuubiki.harness-lese/v1");
  assert.deepEqual(report.progress,{phase:"done",jobs:report.trials.length});
  assert.ok(report.trials[report.selection-1] && report.trials.length>0);
  const title=await page.locator("h1").textContent();
  assert.equal(title,report.readout.title);
  assert.equal(await page.title(),"Kyuubiki · "+title);
  assert.equal(await page.locator("header span").textContent(),"Harness / Lese");
  assert.ok(title.endsWith("#"+report.selection),"Visible report title must identify the selected trial");
  assert.ok(report.modelCalls.length>report.trials.length && report.modelCalls.length<=10);
  assert.ok(report.modelCalls.every((call,i)=>call.round===i+1 && call.status>=200 && call.status<300));
  assert.equal(await page.locator("dl dd").count(),report.trials.length);
  assert.equal(await page.locator("footer code").textContent(),report.jobGroup);
  const same=rows.filter(r=>r.job.project_id===report.jobGroup);
  assert.equal(same.length,report.trials.length);
  const visited=new Set(),spatial=[];
  for (const [i,row] of report.trials.entries()) {
    assert.equal(row.trial,i+1);
    assert.ok(!visited.has(row.jobId));
    visited.add(row.jobId);
    const {job,version,result}=same.find(r=>r.job.job_id===row.jobId);
    assert.equal(job.status,"completed");
    assert.equal(job.worker_id,row.workerId);
    assert.equal(job.model_version_id,row.versionId);
    assert.equal(version.version_id,row.versionId);
    assert.equal(row.projectId,report.jobGroup);
    assert.equal(version.project_id,row.projectId);
    assert.equal(version.model_id,row.modelId);
    assert.equal("solve_"+version.kind,row.input.tool);
    const spec=report.tools.find(s=>s.tool===row.input.tool);
    const table=(items,columns)=>items.map(item=>columns.map(c=>item[c.split(":")[0]]));
    assert.deepEqual(physicalInput(version.payload),physicalInput(result.input));
    for (const data of [version.payload,result.input]) {
      assert.deepEqual(row.input.nodes,table(data.nodes,spec.nodes));
      assert.deepEqual(row.input.members,table(data.elements,spec.members));
    }
    assert.deepEqual(Object.keys(row.metrics).sort(),Object.keys(spec.results).sort());
    for (const [k,value] of Object.entries(row.metrics)) assert.equal(value,result[k]);
    assert.deepEqual(row.readings,table(result.nodes,Object.keys(spec.nodal)));
    if (row.input.tool==="solve_truss_3d") spatial.push({trial:row.trial,...checkSpatialTrial(row,result)});
    if (row.input.tool==="solve_thermal_bar_1d" && report.trials.slice(0,i).some(r=>r.input.tool==="solve_heat_bar_1d")) {
      const {trial,referenceC}=row.temperatureFrom;
      assert.ok(Number.isInteger(trial) && trial>=1 && trial<=i && Number.isFinite(referenceC));
      const source=same.find(r=>r.job.job_id===report.trials[trial-1].jobId);
      assert.equal(source.version.kind,"heat_bar_1d");
      const field=new Map(source.result.input.nodes.map(({x},j)=>[x,source.result.nodes[j].temperature]));
      assert.equal(field.size,result.input.nodes.length);
      for (const n of result.input.nodes) assert.equal(n.temperature_delta,field.get(n.x)-referenceC);
      assert.ok((await page.locator("dl dt").nth(i).textContent()).includes("ΔT ← #"+trial+" "));
    } else assert.ok(!Object.hasOwn(row,"temperatureFrom"));
    assert.equal(await page.locator("dl dd").nth(i).textContent(),report.readout.facts[i][1]);
  }
  const verified={source:native?"native-candidate":"fixture-planner",file:name,readback:path.basename(proof),
    htmlSha256:createHash("sha256").update(await readFile(file)).digest("hex"),
    engine:browser.browserType().name(),project:report.jobGroup,selection:report.selection,
    verifiedJobs:visited.size,planner:report.planner,modelCalls:report.modelCalls,
    ...(spatial.length?{spatial}:{})};
  // Preserve the original Chromium evidence when cross-checking the same export on WebKit.
  const stem=verified.engine==="chromium" ? name : name+"."+verified.engine;
  await writeFile(path.join(dir,stem+".verified.json"),JSON.stringify(verified,null,2)+"\n",{flag:"wx"});
  await page.screenshot({path:path.join(dir,stem+".png")});
  console.log(folder,verified);
} finally { await browser.close(); }
