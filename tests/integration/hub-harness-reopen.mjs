// No Hub or API access. Reopen exactly one offline export and compare it
// against the corresponding observer's independent read of the study database.
import assert from "node:assert/strict";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { physicalInput } from "./hub-harness-readback.shared.mjs";
import { verifyComparison, verifyOrdinaryCalls } from "./hub-harness-comparison.shared.mjs";
import { checkSpatialTrial } from "./hub-harness-spatial-audit.shared.mjs";

const [folder,snapshot,name="harness-study.html",paired]=process.argv.slice(2);
const native=/^outputs\/native-harness-[a-zA-Z0-9]{6}$/.test(folder);
const cold=/^(?:outputs\/)?cold-resume-[a-zA-Z0-9]{6}$/.test(folder);
assert.ok(native || cold || /^outputs\/harness-live-[a-zA-Z0-9]{6}\/[a-z0-9_-]{1,32}$/.test(folder));
assert.match(name,/^[a-zA-Z0-9_-]{1,100}\.html$/);
if (native) assert.match(snapshot,/^readback-\d+$/);
if (paired!==undefined) {
  assert.ok(native,"an extra JSON export is only needed for an installed visit");
  assert.match(paired,/^[a-zA-Z0-9_-]{1,100}\.json$/);
}
const dir=cold && !folder.startsWith("outputs/")
  ? path.resolve(process.env.DEV_EVIDENCE_DIR || path.join(ROOT,"outputs"),folder)
  : path.join(ROOT,folder);
const file=path.join(dir,name);
const proof=native ? path.join(dir,snapshot+".json") : cold ? path.join(dir,"audit.json") : dir+".json";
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
  let jsonSha256;
  if (paired!==undefined) {
    const other=path.join(dir,paired);
    assert.equal(await realpath(other),other);
    const json=await readFile(other,"utf8");
    assert.ok(isDeepStrictEqual(report,JSON.parse(json)),"native HTML and JSON exports differ");
    jsonSha256=createHash("sha256").update(json).digest("hex");
    if (raw.summary?.jsonSha256) assert.equal(jsonSha256,raw.summary.jsonSha256);
  }
  assert.equal(report.format,"kyuubiki.harness-lese/v1");
  assert.deepEqual(report.progress,{phase:"done",jobs:report.trials.length});
  assert.ok(report.trials[report.selection-1] && report.trials.length>0);
  const title=await page.locator("h1").textContent();
  assert.equal(title,report.readout.title);
  assert.deepEqual(await page.locator("main > p").allTextContents(),report.readout.notes);
  if (!native) {
    const approved=path.join(dir,"report.json");
    assert.equal(await realpath(approved),approved);
    const submitted=JSON.parse(await readFile(approved,"utf8"));
    assert.deepEqual(report,submitted,"saved HTML must preserve the approved report, including comparison scope");
    if (cold) {
      assert.equal(report.jobGroup,raw.id);
      assert.equal(report.selection,raw.best);
      assert.equal(createHash("sha256").update(JSON.stringify(report)).digest("hex"),raw.reportSha256);
      assert.deepEqual(report.trials.map(t=>t.jobId),raw.audit.map(t=>t.job));
    }
  }
  assert.equal(await page.title(),"Kyuubiki · "+title);
  assert.equal(await page.locator("header span").textContent(),"Harness / Lese");
  assert.ok(title.endsWith("#"+report.selection),"Visible report title must identify the selected trial");
  assert.equal(await page.locator("dl dd").count(),report.trials.length);
  assert.deepEqual(await page.locator("dl dt").allTextContents(),report.readout.facts.map(f=>f[0]));
  assert.equal(await page.locator("footer code").textContent(),report.jobGroup);
  // A matching submitted JSON and HTML cannot attest to a decision-only visit.
  let criteria="submitted-report";
  if (native || raw.comparisons) criteria=verifyComparison(report,raw.comparisons);
  else verifyOrdinaryCalls(report);
  if (report.readout.selectionRules) {
    // The decision criteria should be visible before the rows. Mark by
    // selection index, not by searching rounded values or matching labels.
    const verifyLayout=async()=>{
      const marker=await page.locator('dl [aria-current="true"] dt').allTextContents();
      assert.deepEqual(marker,[report.readout.facts[report.selection-1][0]]);
      const fits=await page.locator("main").evaluate(main=>{
        const top=main.querySelector("dl").getBoundingClientRect().top;
        return document.documentElement.scrollWidth<=window.innerWidth &&
          [...main.querySelectorAll("p")].every(p=>p.getBoundingClientRect().bottom<=top) &&
          [...main.querySelectorAll("dt,dd")].every(f=>f.scrollWidth<=f.clientWidth+1);
      });
      assert.ok(fits,"criteria before the rows; no sideways scrolling");
    };
    await verifyLayout();
    await page.setViewportSize({width:360,height:720});
    await verifyLayout();
    await page.setViewportSize({width:1160,height:880});
    await page.emulateMedia({media:"print"});
    assert.equal(await page.locator("dl").evaluate(dl=>getComputedStyle(dl).breakInside),"auto");
    assert.equal(await page.locator("dl div").first().evaluate(row=>getComputedStyle(row).breakInside),"avoid");
    await page.emulateMedia({media:"screen"});
  }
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
  const verified={source:native?"native-candidate":cold?"cold-fixture-planners":"fixture-planner",file:name,readback:path.basename(proof),
    htmlSha256:createHash("sha256").update(await readFile(file)).digest("hex"),
    ...(paired && {paired,jsonSha256}),
    engine:browser.browserType().name(),project:report.jobGroup,selection:report.selection,
    verifiedJobs:visited.size,criteria,planner:report.planner,modelCalls:report.modelCalls,
    ...(report.decisionRecovery && {decisionRecovery:report.decisionRecovery}),
    ...(spatial.length?{spatial}:{})};
  // Preserve the original Chromium evidence when cross-checking the same export on WebKit.
  const stem=name+(paired?".paired":"")+(verified.engine==="chromium"?"":"."+verified.engine);
  await writeFile(path.join(dir,stem+".verified.json"),JSON.stringify(verified,null,2)+"\n",{flag:"wx"});
  await page.screenshot({path:path.join(dir,stem+".png"),fullPage:true});
  if (cold && process.env.KYUUBIKI_UPDATE_DOC_SCREENSHOTS==="1" &&
      raw.revision===.44 && raw.usage.first==="first-planner" && raw.usage.second==="second-planner" &&
      raw.best===4 && verified.verifiedJobs===6 && report.readout.language.startsWith("en")) {
    await page.locator("main").screenshot({animations:"disabled",scale:"css",
      path:path.join(ROOT,"docs/assets/screenshots/harness-revised-report.png")});
  }
  console.log(folder,verified);
} finally { await browser.close(); }
