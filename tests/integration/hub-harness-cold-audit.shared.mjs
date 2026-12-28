// Independently check the project, not the Hub's progress count. No archived
// Lese is evaluated, and no grant or model connection is needed by this check.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {checkSpatialTrial,checkOpticalSolution} from "./hub-harness-spatial-audit.shared.mjs";
import {physicalInput} from "./hub-harness-readback.shared.mjs";

export const sizes=[[190,10,10],[190,10,9],[190,9,9],[190,9,10],[188.25,10,9],[188.226,10,9]];
export const inputs=sizes.map(([h,a,b])=>({tool:"solve_truss_3d",nodes:[
  [0,0,0,true,true,true,0,0,0],[0,-h/1000,0,true,true,true,0,0,0],[.32,0,0,false,false,true,0,-120,0],
],members:[[0,2,a/1e6,69e9],[1,2,b/1e6,69e9]]}));
const digest=text=>createHash("sha256").update(text).digest("hex");
const names=["checkpoint","activate","observe","trial-1","trial-2","trial-3","resumed",
  "next-activate","next-observe","trial-4","receipt-4","trial-5","receipt-5","trial-6","receipt-6","finish","completed"];
function literal({source}) {
  const prefix="fn main() = ";
  assert.ok(source.startsWith(prefix));
  const text=JSON.parse(source.slice(prefix.length));
  assert.equal(typeof text,"string");
  return JSON.parse(text);
}
function index(items,key,n) {
  const map=new Map(items.map(v=>[v[key],v]));
  assert.equal(items.length,n);
  assert.equal(map.size,n);
  return map;
}

// Matching IDs or even matching extrema are insufficient: a retained solve
// must still point at the same model, payload, result and script bindings.
export function assertRetainedTrials(initial,continued) {
  assert.equal(continued.project.project_id,initial.project.project_id);
  for (const [table,key] of [["models","model_id"],["model_versions","version_id"],
    ["jobs","job_id"],["results","job_id"]]) {
    const byId=index(continued[table],key,continued[table].length);
    for (const row of initial[table]) assert.deepEqual(byId.get(row[key]),row,table+" changed: "+row[key]);
  }
  for (const field of ["scripts","bindings"]) {
    const before=initial.lese[field];
    assert.deepEqual(continued.lese[field].slice(0,before.length),before);
  }
}

function archivedRows(scripts,n) {
  const rows=literal(scripts[0]).history.slice();
  for (let i=4;i<=n;i++) rows.push(literal(scripts[names.indexOf("receipt-"+i)]));
  return rows;
}

export function auditCheckpoint(bundle,before,interruptedAt) {
  if (interruptedAt!==undefined) assert.ok(before && [4,5].includes(interruptedAt));
  const n=interruptedAt ?? (before?6:3);
  const {scripts,bindings}=bundle.lese;
  const id=bundle.project.project_id;
  const count=n===3?6:n===6?17:names.indexOf("receipt-"+n)+1;
  assert.deepEqual(scripts.map(p=>p.name),names.slice(0,count).map(name=>"Study-"+name+".lese"));
  const byGuid=index(scripts,"guid",count);
  const attached=index(bindings,"script_guid",count);
  for (const [guid,p] of byGuid) {
    assert.equal(attached.get(guid).model_id,null);
    assert.ok(p.source.trim().length);
  }
  const fingerprint=digest(JSON.stringify(scripts.slice(0,6).map(({name,source})=>({name,source}))));
  const start=literal(scripts[0]);
  assert.equal(start.schema,"kyuubiki.harness-checkpoint/v1");
  assert.equal(start.history.length,3);
  assert.ok(start.usage.length>=4 && start.usage.length<=7);
  const rows=archivedRows(scripts,n);
  if (before) {
    assert.equal(before.id,id);
    assert.equal(before.fingerprint,fingerprint);
    assert.equal(literal(scripts[6]).after,3);
    if (n===6) assert.deepEqual(literal(scripts.at(-1)),{selection:6,count:6});
  }
  assert.equal(rows.length,n);
  for (const field of ["jobId","versionId","modelId"]) index(rows,field,n);
  const jobs=index(bundle.jobs,"job_id",n);
  const versions=index(bundle.model_versions,"version_id",n);
  const results=index(bundle.results,"job_id",n);
  const models=index(bundle.models,"model_id",n);
  const audit=rows.map((row,i)=>{
    assert.equal(row.trial,i+1);
    assert.equal(row.projectId,id);
    assert.deepEqual(row.input,inputs[i]);
    assert.deepEqual(row.inspect,row.inspected);
    assert.ok(row.inspected?.length>0);
    const job=jobs.get(row.jobId);
    const version=versions.get(row.versionId);
    assert.equal(models.get(row.modelId).latest_version_id,row.versionId);
    assert.equal(version.model_id,row.modelId);
    assert.equal(version.version_number,1);
    assert.equal(job.model_version_id,row.versionId);
    assert.equal(job.worker_id,row.workerId);
    assert.equal(job.status,"completed");
    assert.equal(job.has_result,true);
    const {result}=results.get(row.jobId);
    assert.deepEqual(physicalInput(result.input),physicalInput(version.payload));
    const {nodes,elements}=result.input;
    assert.deepEqual(nodes.map(p=>[p.x,p.y,p.z,p.fix_x,p.fix_y,p.fix_z,p.load_x,p.load_y,p.load_z]),inputs[i].nodes);
    assert.deepEqual(elements.map(e=>[e.node_i,e.node_j,e.area,e.youngs_modulus]),inputs[i].members);
    for(const k of ["max_displacement","max_stress"]) assert.equal(row.metrics[k],result[k]);
    const ref=checkOpticalSolution(sizes[i],120,result);
    const spatial=checkSpatialTrial(row,result);
    return {trial:i+1,job:row.jobId,model:row.modelId,version:row.versionId,worker:row.workerId,
      displacementMm:result.max_displacement*1000,stressMPa:result.max_stress*1e-6,
      volumeMm3:spatial.volumeMm3,energyJ:result.total_strain_energy,errorMm:ref.errorMm,
      residualN:spatial.freeResidualN,views:row.inspected};
  });
  if(before) assert.deepEqual(audit.slice(0,3),before.audit);
  const passes=audit.filter(row=>row.displacementMm<=.45 && row.stressMPa<=50);
  assert.deepEqual(passes.map(r=>r.trial),[1,2,4,5,6].filter(i=>i<=n));
  const best=passes.slice().sort((a,b)=>a.volumeMm3-b.volumeMm3)[0].trial;
  assert.equal(best,n>=5?n:2);
  return {id,fingerprint,model:start.model,usage:start.usage,best,audit,
    scripts:scripts.map(({name,source})=>({name,sha256:digest(source)}))};
}

export function auditReport(bundle,proof,report,nextModel) {
  assert.equal(report.format,"kyuubiki.harness-lese/v1");
  assert.deepEqual(report.progress,{phase:"done",jobs:6});
  assert.equal(report.jobGroup,proof.id);
  assert.equal(report.selection,proof.best);
  assert.equal(report.trials.length,6);
  assert.equal(report.readout.facts.length,6);
  assert.notEqual(nextModel,proof.model);
  const calls=report.modelCalls, split=proof.usage.length;
  assert.ok(calls.length>=split+5 && calls.length<=10);
  assert.deepEqual(calls.slice(0,split),proof.usage);
  assert.ok(report.readout.notes[0].startsWith(proof.model+" × "+split+" → "+nextModel+" × "+(calls.length-split)+" ·"));
  calls.forEach(({round,ms,status},i)=>{
    assert.equal(round,i+1);
    assert.ok(Number.isSafeInteger(ms) && ms>=0 && status===200);
  });
  const files=bundle.lese.scripts;
  const rows=archivedRows(files,6);
  for (const [i,row] of rows.entries()) {
    const {label,inspect,inspected,...publicRow}=row;
    assert.deepEqual(report.trials[i],publicRow);
    assert.ok(report.readout.facts[i][1].includes(inspected.join(" → ")));
  }
  return {first:proof.model,second:nextModel,calls:[split,calls.length-split],
    totalMs:calls.reduce((s,m)=>s+m.ms,0),input:calls.every(m=>m.tokens)?calls.reduce((s,m)=>s+m.tokens.input,0):null,
    output:calls.every(m=>m.tokens)?calls.reduce((s,m)=>s+m.tokens.output,0):null};
}
