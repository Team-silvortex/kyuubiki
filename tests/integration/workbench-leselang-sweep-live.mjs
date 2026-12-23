// Opt-in dual-worker proof. The host seeds the synthetic sensor beam, checks
// a model's proposal, then separately authorizes saving and dispatching it.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./desktop-shell-regression.shared.mjs";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { verifyEditorReopen } from "./workbench-leselang-case-reopen.shared.mjs";
import { withStudyRestart } from "./hub-research-live.shared.mjs";
import { launchStudyBrowser } from "./hub-research.shared.mjs";
import { controlProgram } from "./workbench-leselang-projection-author.shared.mjs";
import { localAuthor } from "./lese-local-author.shared.mjs";
import { checkLeseReceipt, routeLeselangBridge, runGrantedLese } from "./leselang-browser-bridge.shared.mjs";
import { get } from "./workbench-project-lese.shared.mjs";
import { batchControl } from "./workbench-case-evidence.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
const [port,digest,mode,model,modelPort]=process.argv.slice(2);
assert.ok(root && (mode==="--local-author"?process.argv.length===7:!mode && [2,4].includes(process.argv.length)));
const peer=port?{port:Number(port),sha256:digest}:undefined;
const version=await describeLeselang(root);
const dist=path.resolve(root,"packages/javascript/dist");
const {createNodeAgentTransport}=await import(pathToFileURL(path.join(dist,"node/index.js")));
await mkdir(path.join(ROOT,"outputs"),{recursive:true});
const out=await mkdtemp(path.join(ROOT,"outputs","lese-sweep-"));
console.log(path.relative(ROOT,out));
const save=(name,data)=>writeFile(path.join(out,name+".json"),JSON.stringify(data,null,2)+"\n",{mode:0o600,flag:"wx"});
const author=mode && await localAuthor({model,port:modelPort,out,limit:8,protocol:[]});

const L=0.24,E=69e9,w=0.02,h=0.005,I=w*h**3/12,S=w*h**2/6;
const P=-1,M=-0.02,q=-1.4,limitMM=0.59;
const estimatedMM=0.4;
const beam={
  nodes:[0,L/2,L].map((x,i)=>({id:"n"+i,x,fix_y:!i,fix_rz:!i,load_y:i===2?P:0,moment_z:i===2?M:0})),
  elements:[0,1].map(i=>({id:"b"+i,node_i:i,node_j:i+1,youngs_modulus:E,
    moment_of_inertia:I,section_modulus:S,distributed_load_y:q})),
};
const events=[],writes=[];
const run={start:new Date(),version,limitMM,estimatedMM,beam,events,writes,complete:false};
const call=(page,id,p={})=>page.evaluate(([action,payload])=>window.__kyuubikiGui.invoke(action,payload),[id,p]);
const settled=(page,count)=>page.waitForFunction(n=>window.__kyuubikiGui.state().loadCaseBatch?.total===n,count,{timeout:6000});
const snap=(page,name)=>page.screenshot({path:path.join(out,name+".png")});


async function propose(page) {
  const endpoint={window:"workbench",epoch:randomUUID()};
  const carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:raw=>raw});
  const bridge=await routeLeselangBridge(page,page.url(),dist);
  const grant={prefix:"Probe",count:5,allowed:[-1,0,1,1.25,1.5,1.75,2],required:[-1,0,1,2],
    contextId:await page.evaluate(()=>window.__kyuubikiGui.state().loadCaseBatch.contextId)};
  run.grant=grant;
  const visit=await page.evaluateHandle(g=>window.__kyuubikiLoadSweepLeseVisit(g),grant);
  const mission="Plan a proportional service-load sweep for a simulated sensor beam. Assume a linear response. "+
    "Choose the one optional factor whose predicted displacement magnitude is closest to the specified limit.";
  const execute=async(controls,script,readOnly)=>{
    try {
      const answer=await runGrantedLese({controls,carrier,endpoint,sdk:bridge.sdk,program:script.program});
      const {receipt,ops}=checkLeseReceipt(answer,readOnly);
      events.push({at:new Date(),file:script.file,sha256:script.sha256,receipt,ops});
      return {text:answer.report.result.value,receipt,ops};
    } finally {await controls.dispose();}
  };
  try {
    const reader=author?await author.write({stage:"read",mission,task:"Observe receipt and return its value. No writes.",
      available:{receipt:"observe"}}):controlProgram(null);
    let feedback;
    for(let attempt=0;attempt<3;attempt++){
      const plan=await visit.evaluateHandle(v=>v.open());
      try {
        const {task,available,...obs}=await plan.evaluate(p=>p.card());
        const observation={...obs,estimatedMMAtUnitFactor:estimatedMM,limitMM};
        const script=author?await author.write({stage:"plan",mission,task,available,observation,feedback}):
          {file:"propose-load-sweep.lese",program:await readFile(path.join(ROOT,"apps/frontend/examples/leselang/propose-load-sweep.lese"),"utf8")};
        const candidate=await execute(await plan.evaluateHandle(p=>p.controls),script,false);
        assert.deepEqual(candidate.ops.filter(([op])=>op==="gui.set_text"),[["gui.set_text","factors"]]);
        assert.deepEqual(candidate.ops.filter(([op])=>op==="gui.click"),[["gui.click","propose_sweep"]]);
        const {phase,factors,reason}=candidate.receipt;
        assert.equal((await call(page,"state/listLoadCases")).cases.length,0);
        if(phase==="rejected"){feedback=reason;continue;}
        assert.equal(phase,"prepared");
        const distance=f=>Math.abs(Math.abs(f)*estimatedMM-limitMM);
        const optional=factors.filter(f=>!grant.required.includes(f));
        const closest=grant.allowed.filter(f=>!grant.required.includes(f)).sort((a,b)=>distance(a)-distance(b))[0];
        if(optional.length!==1 || optional[0]!==closest){
          feedback="Preview only. Optional measurement is not the closest to the requested limit. "+
            "Minimize abs(abs(factor)*estimatedMMAtUnitFactor-limitMM).";
          continue;
        }
        const committed=await plan.evaluate((p,text)=>p.confirm(text),candidate.text);
        const result=await execute(await visit.evaluateHandle(v=>v.observe()),reader,true);
        assert.equal(result.text,committed);
        assert.equal(result.receipt.phase,"applied");
        assert.deepEqual(result.receipt.factors,factors);
        return result.receipt;
      } finally {await plan.dispose();}
    }
    throw Error("No acceptable proposal. No write or solve requested.");
  } finally {
    await visit.evaluate(v=>v.close());
    await visit.dispose();
    await carrier.close(endpoint);
    await bridge.close();
  }
}

async function prepare(page) {
  const {projectId}=await call(page,"project/create",{name:"Sensor beam "+Date.now()});
  assert.ok(projectId);
  await page.waitForFunction(id=>window.__kyuubikiGui.state().selectedProjectId===id,projectId);
  await call(page,"state/replaceBeamModel",beam);
  await page.waitForFunction(()=>window.__kyuubikiGui.state().studyKind==="beam_1d");
  await settled(page,0);
  const count=writes.length;
  const applied=await propose(page);
  run.factors=applied.factors;
  const list=async()=>(await call(page,"state/listLoadCases")).cases;
  const after=await list();
  assert.deepEqual(after.map(c=>c.name),applied.added);
  await call(page,"history/undo");
  await settled(page,0);
  assert.deepEqual(await list(),[]);
  await call(page,"history/redo");
  await settled(page,run.factors.length);
  assert.deepEqual(await list(),after);
  run.undoRedo=true;
  run.proposalNetworkWrites=writes.length-count;
  assert.equal(run.proposalNetworkWrites,0);
  await snap(page,"edited");
  const saved=await call(page,"model/saveAs",{name:"Combined force, torque and distributed load"});
  assert.equal(saved.ok,true);
  await page.waitForFunction(()=>!!window.__kyuubikiGui.state().selectedVersionId);
  const receipt=await batchControl(page,{action:"compare",maxParallel:2});
  assert.ok(receipt.runId);
  await page.waitForFunction(()=>["completed","failed"].includes(window.__kyuubikiGui.state().loadCaseBatch?.status),
    null,{timeout:60000});
  const {report}=await call(page,"state/loadCaseReport",{runId:receipt.runId});
  assert.equal(report.editor.projectId,projectId);
  assert.equal(report.status,"completed");
  assert.equal(report.completed,run.factors.length);
  assert.equal(report.study,"beam_1d");
  assert.deepEqual(report.cases.map(r=>r.name),applied.added);
  await snap(page,"completed");
  return report;
}

async function verify(api,report) {
  const samples=[];
  for(const [i,row] of report.cases.entries()){
    const factor=run.factors[i];
    const {job,result}=await get(api+"/api/v1/jobs/"+row.jobId);
    assert.equal(job.status,"completed");
    assert.equal(job.project_id,report.editor.projectId);
    assert.equal(job.worker_id,row.workerId);
    assert.ok(result.input.elements.every(e=>e.youngs_modulus===E));
    for(const [j,n] of result.input.nodes.entries()){
      assert.equal(n.load_y,(beam.nodes[j].load_y*factor)||0);
      assert.equal(n.moment_z,(beam.nodes[j].moment_z*factor)||0);
      assert.equal(n.fix_y,!j);
      assert.equal(n.fix_rz,!j);
    }
    assert.deepEqual(result.input.elements.map(e=>e.distributed_load_y),[q*factor||0,q*factor||0]);
    const uy=factor*(P*L**3/3+M*L**2/2+q*L**4/8)/(E*I);
    const stress=Math.abs(factor*(P*L+M+q*L**2/2))/S;
    assert.ok(Math.abs(uy-result.nodes[2].uy)<1e-14);
    assert.ok(Math.abs(Math.abs(uy)-row.maxDisplacement)<1e-14);
    assert.ok(Math.abs(stress-row.maxStress)<1e-5);
    samples.push({name:row.name,jobId:job.job_id,worker:job.worker_id,factor,uy,u:Math.abs(uy),stress,
      pass:row.maxDisplacement*1e3<=limitMM,errorM:uy-result.nodes[2].uy,errorPa:stress-row.maxStress});
  }
  assert.deepEqual(new Set(samples.map(s=>s.worker)),new Set(run.builds.map(b=>"rust-agent-rpc@"+b.id)));
  return samples;
}

async function experiment({frontend,api,builds}) {
  run.builds=builds;
  const browser=await launchStudyBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:920},serviceWorkers:"block"});
  page.on("request",q=>{if(!["GET","HEAD","OPTIONS"].includes(q.method())) writes.push(new URL(q.url()).pathname);});
  try {
    await page.goto(frontend+"/?newProject=blank",{waitUntil:"networkidle"});
    await page.waitForFunction(()=>window.__kyuubikiLoadSweepLeseVisit && window.__kyuubikiGui.state().projectCatalogLoaded);
    const report=await prepare(page);
    run.report=report;
    await save("report",report);
    run.samples=await verify(api,report);
    const bundle=()=>get(api+"/api/v1/projects/"+report.editor.projectId+"/bundle");
    const before=await bundle();
    await save("project",before);
    assert.equal(before.model_versions.length,1);
    const [version]=before.model_versions;
    assert.equal(version.material,"custom");
    assert.equal(version.payload.material,"custom");
    assert.equal(version.payload.youngs_modulus_gpa,E/1e9);
    assert.deepEqual(version.payload.load_cases.entries.map(c=>c.name),report.cases.map(c=>c.name));
    assert.equal(before.models[0].material,"custom");
    assert.equal(before.jobs.length,run.factors.length);
    assert.equal(before.results.length,before.jobs.length);
    run.complete=true;
    return {report,before};
  } catch(error) {
    await snap(page,"failed").catch(()=>{});
    throw error;
  } finally {
    run.end=new Date();
    run.author=author?.summary();
    await save("observed",run);
    await browser.close();
  }
}

await withStudyRestart(experiment,async({api,frontend},{report,before})=>{
  const reopened=await get(api+"/api/v1/projects/"+report.editor.projectId+"/bundle");
  assert.deepEqual(reopened.jobs,before.jobs);
  assert.deepEqual(reopened.model_versions,before.model_versions);
  assert.deepEqual(reopened.results,before.results);
  const samples=await verify(api,report);
  await save("reopened",{at:new Date(),jobs:reopened.jobs.length,samples});
  await verifyEditorReopen({frontend,api,report,before,root,author,save,snap});
  console.log("After restart",samples.map(s=>[s.name,s.worker,s.u,s.stress]));
},{peer});
