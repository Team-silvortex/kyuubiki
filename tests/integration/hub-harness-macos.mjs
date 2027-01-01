// Opt-in native Hub exercise. Only a person using Hub can grant the study.
// The observer reads the isolated Orchestra, never the model connection.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { withStudyServices } from "./hub-research-live.shared.mjs";
import { isolatedEditor, editorFingerprint } from "./hub-isolated-origin.shared.mjs";
import { openTrial } from "./hub-lese-macos.shared.mjs";
import { physicalInput, sampleTrial } from "./hub-harness-readback.shared.mjs";
import { observeComparison } from "./hub-harness-comparison.shared.mjs";

assert.equal(process.platform,"darwin");
const loginSession=process.argv[2]==="--manual-login";
assert.ok(process.argv[2]==="--manual" || loginSession);
const out=path.join(ROOT,"outputs");
await mkdir(out,{recursive:true});
let trialId, trace;
const watchFrames=process.env.KYUUBIKI_HARNESS_TRACE==="1";
const rebuild=process.argv[3];
if (rebuild!==undefined) {
  assert.ok(loginSession);
  assert.match(rebuild,/^native-harness-[a-zA-Z0-9]{6}$/);
  const prior=path.join(out,rebuild,"build.json");
  assert.equal(await realpath(prior),prior);
  const {candidates}=JSON.parse(await readFile(prior,"utf8"));
  trialId=candidates.find(c=>c.product==="Hub").id.match(/^com\.kyuubiki\.hub\.trial([a-z0-9]{6})$/)?.[1];
  assert.ok(trialId);
  for (const role of ["Hub","Installer","Workbench"]) {
    assert.equal(candidates.find(c=>c.product===role).id,"com.kyuubiki."+role.toLowerCase()+".trial"+trialId);
  }
}
const evidence=await mkdtemp(path.join(out,"native-harness-"));
const home=await mkdtemp(path.join(os.tmpdir(),"kyuubiki-harness-"));
const terminal=createInterface({input:process.stdin,terminal:false});
const proof={started:new Date().toISOString(),mode:"macOS native candidates · isolated loopback"};
const save=(key,data)=>writeFile(path.join(evidence,key+".json"),JSON.stringify(data,null,2)+"\n",
  {mode:0o600,flag:"wx"});
console.log("Evidence:",path.relative(ROOT,evidence));

async function observe({api,builds,observeAgents}) {
  const get=async suffix=>{
    const res=await fetch(api+"/api/v1/"+suffix,{redirect:"error",signal:AbortSignal.timeout(6000)});
    assert.equal(res.status,200);
    return res.json();
  };
  const {projects}=await get("projects");
  const {jobs}=await get("jobs");
  const rows=[];
  for (const item of jobs) {
    if (item.status!=="completed") continue;
    const {job,result}=await get("jobs/"+encodeURIComponent(item.job_id));
    const {version}=await get("model-versions/"+encodeURIComponent(job.model_version_id));
    const {model}=await get("models/"+encodeURIComponent(version.model_id));
    assert.equal(job.job_id,item.job_id);
    assert.equal(job.status,"completed");
    assert.equal(version.version_id,job.model_version_id);
    assert.equal(model.latest_version_id,version.version_id);
    assert.equal(version.project_id,job.project_id);
    assert.ok(projects.some(p=>p.project_id===job.project_id));
    assert.ok(builds.some(b=>job.worker_id==="rust-agent-rpc@"+b.id));
    assert.deepEqual(physicalInput(result.input),physicalInput(version.payload));
    rows.push({job,version,result});
  }
  console.log("Readback",projects.length,"projects,",jobs.length,"jobs,",rows.length,"verified.");
  for(const {version,result} of rows) {
    console.log(version.kind,Object.fromEntries(Object.entries(result).filter(([,v])=>Number.isFinite(v))));
  }
  const comparisons=[];
  for (const id of new Set(rows.map(r=>r.job.project_id))) {
    const {script_set:assets}=await get("projects/"+encodeURIComponent(id)+"/lese");
    assert.equal(assets.project_id,id);
    comparisons.push(await observeComparison(id,assets.lese,rows.filter(r=>r.job.project_id===id)));
  }
  return {comparisons,agents:await observeAgents(),projects:projects.map(p=>p.project_id),catalog:projects.map(p=>({
    projectId:p.project_id,models:p.models.map(m=>({modelId:m.model_id,latestVersion:m.latest_version_id})),
  })),jobs:jobs.map(j=>[j.job_id,j.status]),rows};
}

try {
  await withStudyServices(async suite=>{
    const trial=await openTrial(home,suite,{loginSession,trialId});
    try {
      await save("build",{...proof,agents:suite.builds,candidates:trial.builds,rebuild});
      console.log("Trial Hub:",loginSession?"paired debug bundles":home,
        "· type check for independent readback; stop to close only this trial.");
      let turn=0, checkpoint=0;
      if (trace) console.log("Workbench frame sampling on. Type frames to persist a snapshot.");
      for await(const action of terminal) {
        if(action==="stop") break;
        if(action==="frames" && trace) {
          const last=trace.batches.at(-1);
          if (!last) console.log("No editor frames yet.");
          else {
            const name="frames-"+(++checkpoint);
            await save(name,trace.batches);
            console.log("Saved",name,trace.batches.length,"batches; visit frame",last.frames,"errors",last.errors);
          }
          continue;
        }
        if(action!=="check") continue;
        const sample=await sampleTrial({trial,observe:()=>observe(suite),save,turn:++turn});
        if (sample.ok) console.log("Saved readback-"+turn,sample.windows);
        else console.error("Unconfirmed sample; trial still running.",sample.failure);
      }
    } finally {await trial.close();}
  },{prepareAssets:async(assets,origin)=>{
       const root=await isolatedEditor(home,assets,origin,proof);
       if (watchFrames) {
         const { traceEditor }=await import("./hub-harness-frame-trace.shared.mjs");
         trace=await traceEditor(root,origin);
         proof.editor={...proof.editor,unobserved:proof.editor.served,
           observer:trace.sha256,served:await editorFingerprint(root)};
       }
       return root;
     },
     requiredSolver:["solve_spring_1d","solve_torsion_1d","solve_truss_3d"]});
} finally {
  trace?.close();
  terminal.close();
  await rm(home,{recursive:true,force:true});
}
