// Browser acceptance harness only. All solvers and both controllers are separate native processes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkTetrahedron, tetrahedronReference } from "./spatial-tetrahedron.shared.mjs";
import { ROOT } from "./desktop-shell-regression.shared.mjs";

const callback="sdks/rust/target/debug/examples/controlled_study";
const managed="sdks/rust/adapters/lese/target/debug/examples/managed_study";
const cli="workers/rust/target/release/kyuubiki-headless";
function execute(program,args,input="") {
  return new Promise((resolve,reject)=>{
    const p=execFile(path.join(ROOT,program),args,{
      cwd:ROOT,timeout:70000,maxBuffer:1024*1024,env:{PATH:process.env.PATH},
    },(err,stdout,stderr)=>{
      if (err) return reject(Error(path.basename(program)+" failed: "+(err.code ?? err.signal)+" "+stderr.slice(-400)));
      try {resolve(JSON.parse(stdout));}
      catch {reject(Error(path.basename(program)+" did not return JSON"));}
    });
    p.stdin.on("error",reject);
    p.stdin.end(input);
  });
}

function near(v,w) {
  assert.ok(Number.isFinite(v) && Math.abs(v-w)<=Math.abs(w)*1e-9+1e-14, v+" != "+w);
}

export async function runStudyController(api, controller, request) {
  const endpoint=new URL(api);
  assert.equal(endpoint.hostname,"127.0.0.1");
  assert.ok(["callback","lese"].includes(controller));
  const run=await execute(controller==="callback"?callback:managed,["--execute",endpoint.port],JSON.stringify(request)+"\n");
  assert.equal(run.controller,controller);
  assert.deepEqual(run.steps,["Submit","Wait","ReadResult"]);
  assert.equal(run.record.schema_version,"kyuubiki.study-receipt/v1");
  assert.equal(run.record.solve_kind,request.solve_kind);
  assert.equal(run.record.job_id,run.job_id);
  assert.deepEqual(run.record.result.input,request.payload);
  return run;
}

export async function compareHeadless({api,ports,observeAgents,request,out,exchange}) {
  const endpoint=new URL(api);
  assert.equal(endpoint.hostname,"127.0.0.1");
  assert.equal(request.solve_kind,"truss_3d");
  const input=JSON.stringify(request)+"\n";
  const save=(name,text)=>writeFile(path.join(out,name),text,{mode:0o600,flag:"wx"});
  await save("study-request.json",input);
  const standalone=await readFile(path.join(ROOT,"sdks/rust/examples/controlled_study/truss.json"),"utf8");
  assert.deepEqual(request,JSON.parse(standalone));
  const expected=tetrahedronReference(request.payload,1500);
  const get=async suffix=>{
    const r=await fetch(api+"/api/v1/"+suffix,{redirect:"error",signal:AbortSignal.timeout(5000)});
    assert.equal(r.status,200,suffix);
    return r.json();
  };
  const agents=await observeAgents();
  const comparisons=[], transientProjects=new Set(), cases=new Set();
  const started=performance.now();
  for (const controller of ["direct","callback","lese","cli"]) {
    const before=await observeAgents();
    const then=performance.now();
    let result,jobId,record;
    if (controller==="direct") {
      const run=await execute(callback,["--direct-agent",String(ports[0])],input);
      assert.equal(run.controller,"direct");
      result=run.result;
    } else if (controller==="cli") {
      const template=await execute(cli,["init","--template","direct_truss_3d","--json"]);
      assert.deepEqual(template.workflow.steps.map(s=>s.action),["solve_truss_3d","job_wait","result_fetch"]);
      template.workflow.steps[0].payload.model=request.payload;
      await save("workflow.json",JSON.stringify(template,null,2)+"\n");
      const run=await execute(cli,["run",path.join(out,"workflow.json"),"--execute","--executor","service",
        "--execution-posture","research","--api-base-url",api,"--json","--report-out",path.join(out,"cli-report.json")]);
      assert.equal(run.status,"ok");
      assert.equal(run.executed_step_count,3);
      jobId=run.steps[0].result_preview.job_id;
      assert.ok(run.steps.every(s=>s.status==="executed" && s.result_preview.job_id===jobId));
      record=run.steps[2].result_preview;
    } else {
      const run=await exchange(controller,request);
      jobId=run.job_id;
      record=run.record;
    }
    const after=await observeAgents();
    const deltas=after.map((a,i)=>{
      assert.equal(a.instance,agents[i].instance);
      return a.starts-before[i].starts;
    });
    assert.deepEqual([...deltas].sort(),[0,1],controller+" must start exactly one solve");
    const worker=after[deltas.indexOf(1)].id;
    if (controller!=="direct") {
      assert.match(jobId,/^[A-Za-z0-9_-]+$/);
      assert.ok(!comparisons.some(row=>row.jobId===jobId));
      const {job}=await get("jobs/"+jobId);
      assert.equal(job.job_id,jobId);
      assert.equal(job.status,"completed");
      assert.equal(job.worker_id,"rust-agent-rpc@"+worker);
      assert.equal(job.has_result,true);
      // AnalysisJobSupport generates transient IDs even without a project.
      // Require unique job context, no version binding and no library writes.
      for (const [id,seen] of [[job.project_id,transientProjects],[job.simulation_case_id,cases]]) {
        assert.match(id,/^[a-f0-9]{16}$/);
        assert.ok(!seen.has(id));
        seen.add(id);
      }
      assert.equal(job.model_version_id,null);
      const saved=await get("results/"+jobId);
      assert.equal(saved.job_id,jobId);
      assert.equal(record.job_id,jobId);
      assert.deepEqual(record.result,saved.result);
      result=saved.result;
      await save(controller+"-job.json",JSON.stringify(job,null,2)+"\n");
    }
    await save(controller+"-result.json",JSON.stringify(result,null,2)+"\n");
    const reading=checkTetrahedron(request.payload,result,expected);
    if (comparisons.length) {
      const base=comparisons[0];
      near(reading.maxMm,base.maxMm);
      near(reading.peakMPa,base.peakMPa);
      assert.equal(reading.criticalBar,base.criticalBar);
    }
    assert.deepEqual((await get("projects")).projects,[]);
    const jobs=(await get("jobs")).jobs;
    const ids=[...comparisons.map(r=>r.jobId),jobId].filter(Boolean);
    assert.deepEqual(jobs.map(j=>j.job_id).sort(),ids.sort());
    const row={controller,worker,jobId,starts:1,elapsedMs:Math.round(performance.now()-then),...reading};
    comparisons.push(row);
    console.log("verified",controller,jobId??"no control plane",worker,row.maxMm,row.energyJ);
  }
  assert.equal(transientProjects.size,3);
  assert.equal(cases.size,3);
  return {sha256:createHash("sha256").update(input).digest("hex"),expected,comparisons,
    elapsedMs:Math.round(performance.now()-started),agents};
}
