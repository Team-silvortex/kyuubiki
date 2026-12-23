// Opt-in, keyless, real local model -> Lese VM -> standalone Workbench -> real Agents.
// No prebuilt design, synthetic model replies, project seed, or fallback solver.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { checkTrussViewport, compareSolves, verifyLibrary } from "./hub-truss-check.shared.mjs";
import { checkStudyProject, checkStudyRestart } from "./hub-truss-project.shared.mjs";
import { get } from "./workbench-project-lese.shared.mjs";
import { describeLeselang } from "./leselang-version.shared.mjs";
import { authorStudy } from "./workbench-truss-bridge.shared.mjs";
import { cards, localAuthor, scaledBrief, sha } from "./workbench-truss-author.shared.mjs";
import { publishLocalReport } from "./workbench-truss-report.shared.mjs";

const [mode,model,port,flag,factor] = process.argv.slice(2);
const root = process.env.KYUUBIKI_LESELANG_ROOT;
assert.ok(root && mode==="--local-model" && (process.argv.length===5 ||
  (process.argv.length===7 && flag==="--load-factor" && /^\d+(?:\.\d+)?$/.test(factor))),
  "KYUUBIKI_LESELANG_ROOT must point to the pinned worker; pass --local-model NAME PORT [--load-factor K]");
const loadFactor = Number(factor??1);
const brief = scaledBrief(loadFactor);
const version = await describeLeselang(root);
const output = path.join(ROOT,"outputs");
await mkdir(output,{recursive:true});
const out = await mkdtemp(path.join(output,"lese-truss-"));
console.log(path.relative(ROOT,out));
const save = (key,data) => writeFile(path.join(out,key+".json"),JSON.stringify(data,null,2)+"\n",
  {flag:"wx",mode:0o600});
const author = await localAuthor(model,port,save,brief);
const start = performance.now();
const elapsed = () => Math.round(performance.now()-start);
const events = [];
function mark(event,detail) {
  const row = {ms:elapsed(),event,...detail};
  events.push(row);
  if (event==="program") console.log("Lese",detail.stage,detail.reuse ? "reuse" : "call "+detail.call,detail.sha256);
  else if (event==="measured") console.log("Readback",detail.round,detail.volumeCm3,detail.maxMm,detail.peakMPa,detail.pass);
  else if (event!=="editor" && event!=="write") console.log(JSON.stringify(row));
}

async function study({frontend,api}) {
  const browser = await launchStudyBrowser();
  const viewport = {width:1512,height:940};
  const context = await browser.newContext({viewport,acceptDownloads:true,serviceWorkers:"block",
    recordVideo:process.env.KYUUBIKI_STUDY_RECORD_LOCAL==="1" ? {dir:out,size:viewport} : undefined});
  const page = await context.newPage();
  const snap = name=>page.screenshot({path:path.join(out,name+".png")});
  try {
    const {doc,assets,writes,history} = await authorStudy(page,frontend,root,author,snap,mark);
    await author.verify();
    doc.profile = author.profile;
    doc.worker = version;
    doc.modelCalls = author.usage;
    doc.programs = assets.map(({name,source})=>({name,sha256:sha(source)}));
    doc.readback = history;
    doc.elapsedMs = elapsed();
    const solves = [];
    for (const {results} of doc.designs) {
      for (const row of results) {
        const {job,result} = await get(api+"/api/v1/jobs/"+encodeURIComponent(row.jobId));
        solves.push({jobId:job.job_id,projectId:job.project_id,workerId:job.worker_id,
          versionId:job.model_version_id,result});
      }
    }
    assert.equal(writes.length,1+2*solves.length);
    await save("solves",solves);
    await save("report",doc);
    const maxError = compareSolves(doc,solves,false);
    await verifyLibrary(page.request,api,doc,writes);
    await save("viewport",await checkTrussViewport(page,doc,solves));
    mark("independent",{jobs:solves.length,writes:writes.length,best:doc.best,maxError,
      agents:[...new Set(solves.map(s=>s.workerId))]});
    const video = page.video();
    await context.close();
    if (video) {
      await video.saveAs(path.join(out,"Study.webm"));
      await video.delete();
    }
    const transfer = await checkStudyProject(browser,{frontend,api},out,doc,solves,assets);
    mark("transfer",{reviewed:transfer.reviewed,scripts:transfer.scripts.length,newJobs:transfer.newJobs});
    return {transfer,assets,solves};
  } catch (error) {
    if (!page.isClosed()) await snap("stopped").catch(()=>{});
    throw error;
  } finally {
    await browser.close();
  }
}

try {
  await save("mission",{cards:{...cards,brief},loadFactor,version,profile:author.profile});
  await withStudyRestart(study,async (services,{transfer,assets,solves}) => {
    const browser = await launchStudyBrowser();
    try {
      const restart = await checkStudyRestart(browser,services,transfer,solves,assets);
      const bundle = sha(await readFile(path.join(out,"Study.kyuubiki")));
      await save("study-transfer",{...transfer,restart,bundle});
      mark("restart",{...restart,bundle});
    } finally { await browser.close(); }
  });
  mark("complete",{model,calls:author.usage.length});
} finally {
  await save("events",{elapsedMs:elapsed(),events,usage:author.usage});
}
console.log("Offline review:",await publishLocalReport(out));
