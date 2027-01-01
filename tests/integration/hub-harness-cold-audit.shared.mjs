// Independently check the project, not the Hub's progress count. No archived
// Lese is evaluated, and no grant or model connection is needed by this check.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {checkSpatialTrial,checkOpticalSolution} from "./hub-harness-spatial-audit.shared.mjs";
import {physicalInput} from "./hub-harness-readback.shared.mjs";
import { verifyComparisonNotes } from "./hub-harness-comparison.shared.mjs";

export async function bundle(suite,project) {
  const response=await fetch(suite.api+"/api/v1/projects/"+project+"/bundle",{redirect:"error"});
  assert.equal(response.status,200);
  return response.json();
}

// No bookmark exists. Find the project independently from the entire isolated job history.
export async function unarchivedTrials(suite) {
  const response=await fetch(suite.api+"/api/v1/jobs",{redirect:"error"});
  assert.equal(response.status,200);
  const {jobs}=await response.json();
  assert.equal(jobs.length,2);
  const projectId=jobs[0].project_id;
  assert.match(projectId,/^[\w-]+$/);
  const data=await bundle(suite,projectId);
  auditUnarchivedTrials(jobs,data);
  return data;
}

// Exercise the production reader without a browser, IPC grant, planner or
// access to Hub storage. Keep the independent numeric audit outside this path.
export async function inspectFromReader({api,observeAgents},text,consumed=false,checkCopies) {
  assert.equal(typeof globalThis.window,"undefined");
  await import("../../apps/frontend/test/support/register-alias-loader.mjs");
  const {readBookmarkText}=await import("../../apps/desktop-shared/src/harness-checkpoint.ts");
  const {createStudyArchive}=await import("../../apps/frontend/src/lib/workbench/study-archive.ts");
  const {createProjectScriptService}=await import("../../apps/frontend/src/lib/workbench/project-script-service.ts");
  const ref=readBookmarkText(text);
  const project="/api/v1/projects/"+ref.projectId;
  const paths=["/api/v1/project-asset-formats",project+"/lese",project+"/bundle"];
  const reads=[];
  async function get(url,init) {
    assert.ok(paths.includes(url) && init.method==="GET" && !init.body);
    reads.push(url);
    const response=await fetch(api+url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(5000)});
    assert.equal(response.status,200);
    return response.json();
  }
  const before=await observeAgents();
  const current=()=>true; // One fixed read-only connection to the isolated test library.
  const scripts=createProjectScriptService(get,()=>current);
  const reader=createStudyArchive(scripts,id=>get("/api/v1/projects/"+id+"/bundle",{method:"GET"}));
  await reader.checkSupport();
  const open=reader.read(ref,["solve_truss_3d"],before.map(a=>a.id),current);
  const jobs=[];
  if (consumed) {
    await assert.rejects(open,/harness:checkpoint_changed/);
  } else {
    const {snapshot,data}=await open;
    await reader.verify(snapshot,data.history,current);
    if (checkCopies) {
      const sample=await get(project+"/bundle",{method:"GET"});
      const checks={};
      for (const variant of ["reordered","bundle-version","bundle-result","bundle-project","bundle-reading","bundle-kind"]) {
        const copy=structuredClone(sample);
        if (variant==="reordered") {
          for (const name of ["models","model_versions","jobs","results"]) copy[name].reverse();
        } else changeBundleCopy(copy,variant);
        const local=createStudyArchive(scripts,async()=>copy);
        try {
          await local.verify(snapshot,data.history,current);
          checks[variant]="accepted";
        } catch(error) {
          checks[variant]=error.message+":"+error.trial;
        }
      }
      await checkCopies("reader-copies",checks);
      console.log("Checkpoint reader",checks);
      assert.equal(checks.reordered,"accepted");
      for (const [name,status] of Object.entries(checks)) if (name!=="reordered")
        assert.equal(status,"harness:result_mismatch:1",name);
    }
    for (const row of data.history) jobs.push(row.jobId);
  }
  const after=await observeAgents();
  assert.deepEqual(after,before,"reading another host's checkpoint must not execute a job");
  return {project:ref.projectId,consumed,reads,jobs,starts:after.map((a,i)=>a.starts-before[i].starts)};
}

export const sizes=[[190,10,10],[190,10,9],[190,9,9],[190,9,10],[188.25,10,9],[188.226,10,9]];
export const inputs=sizes.map(([h,a,b])=>({tool:"solve_truss_3d",nodes:[
  [0,0,0,true,true,true,0,0,0],[0,-h/1000,0,true,true,true,0,0,0],[.32,0,0,false,false,true,0,-120,0],
],members:[[0,2,a/1e6,69e9],[1,2,b/1e6,69e9]]}));
const digest=text=>createHash("sha256").update(text).digest("hex");
const scriptDigests=scripts=>scripts.map(({name,source})=>({name,sha256:digest(source)}));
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

export function firstArchivedTrial(project) {
  return literal(project.lese.scripts[0]).history[0];
}

// Only change the delivered copy, never the saved job, version or bookmark.
export function changeBundleCopy(data,variant) {
  const trial=firstArchivedTrial(data);
  const version=data.model_versions.find(v=>v.version_id===trial.versionId);
  const result=data.results.find(r=>r.job_id===trial.jobId).result;
  if (variant==="bundle-version") {
    assert.equal(version.payload.nodes[2].load_y,-120);
    version.payload.nodes[2].load_y=-120.12;
  } else if (variant==="bundle-result") {
    assert.ok(Number.isFinite(result.elements[0].axial_force));
    result.elements[0].axial_force+=1;
  } else if (variant==="bundle-kind") {
    version.payload.kind="spring_1d";
  } else if (variant==="bundle-project") {
    assert.equal(version.project_id,trial.projectId);
    version.project_id="other-project";
  } else {
    assert.equal(variant,"bundle-reading");
    assert.ok(Number.isFinite(result.nodes[2].uy));
    result.nodes[2].uy*=1.01;
  }
}

// physicalInput compares resolved geometry, not the enclosing type or owner.
// Verify those before normalizing both archived and unarchived results.
function verifiedMesh(model,version,job,result) {
  assert.equal(model.kind,version.kind);
  if (model.latest_version_number!=null) assert.equal(model.latest_version_number,version.version_number);
  for (const key of ["job_id","project_id","model_version_id","simulation_case_id"]) {
    if (result.input?.[key]!=null && job[key]!=null) assert.equal(result.input[key],job[key]);
  }
  if (result.input?.kind!=null) assert.equal(result.input.kind,version.kind);
  const mesh=physicalInput(result.input);
  for (const payload of model.payload==null?[version.payload]:[version.payload,model.payload]) {
    if (payload?.kind!=null) assert.equal(payload.kind,version.kind);
    assert.deepEqual(mesh,physicalInput(payload));
  }
  return mesh;
}

export function auditCheckpoint(bundle,before,interruptedAt,revision) {
  if (interruptedAt!==undefined) assert.ok(before && [4,5,6].includes(interruptedAt));
  if (revision) assert.ok(before && !interruptedAt && [0.44,0.47].includes(revision));
  const closed=revision===0.47;
  const n=interruptedAt ?? (before && !closed?6:3);
  // The last solve can be durable even though the planner never returned a selection.
  const concluded=closed || (n===6 && interruptedAt===undefined);
  const {scripts,bindings}=bundle.lese;
  const id=bundle.project.project_id;
  const count=closed?11:n===3?6:concluded?17:names.indexOf("receipt-"+n)+1;
  const expected=closed?[...names.slice(0,9),"finish","completed"]:names.slice(0,count);
  assert.deepEqual(scripts.map(p=>p.name),expected.map(name=>"Study-"+name+".lese"));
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
  assert.ok(start.usage.length>=4 && start.usage.length<=8);
  const rows=archivedRows(scripts,n);
  if (before) {
    assert.equal(before.id,id);
    assert.equal(before.fingerprint,fingerprint);
    const claim=literal(scripts[6]);
    assert.equal(claim.after,3);
    if (revision) {
      assert.equal(claim.digest,fingerprint);
      assert.ok(start.goal.includes("Peak displacement ≤ 0.45 mm"));
      assert.deepEqual(claim.change,{metric:"max_displacement",unit:"mm",limit:0.45,next:revision});
    } else assert.ok(!Object.hasOwn(claim,"change"));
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
    const model=models.get(row.modelId);
    for (const record of [model,version,job]) assert.equal(record.project_id,id);
    assert.equal("solve_"+version.kind,row.input.tool);
    assert.equal(model.latest_version_id,row.versionId);
    assert.equal(version.model_id,row.modelId);
    assert.equal(version.version_number,1);
    assert.equal(job.model_version_id,row.versionId);
    assert.equal(job.worker_id,row.workerId);
    assert.equal(job.status,"completed");
    assert.equal(job.has_result,true);
    const {result}=results.get(row.jobId);
    verifiedMesh(model,version,job,result);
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
  const passes=audit.filter(row=>row.displacementMm<=(revision??.45) && row.stressMPa<=50);
  const passing=passes.map(r=>r.trial);
  assert.deepEqual(passing,closed?[1,2,3]:revision?[1,4]:[1,2,4,5,6].filter(i=>i<=n));
  const best=passes.slice().sort((a,b)=>a.volumeMm3-b.volumeMm3)[0].trial;
  assert.equal(best,closed?3:revision?4:n>=5?n:2);
  if (concluded) assert.deepEqual(literal(scripts.at(-1)),{selection:best,count:n});
  return {id,fingerprint,model:start.model,usage:start.usage,best,audit,passing,revision,
    ...(interruptedAt!==undefined && {interruptedAt}),scripts:scriptDigests(scripts)};
}

export function auditUnarchivedTrials(jobs,data) {
  const listed=index(jobs,"job_id",2);
  const projectId=jobs[0].project_id;
  assert.equal(data.project.project_id,projectId);
  assert.deepEqual(data.lese.scripts,[]);
  assert.deepEqual(data.lese.bindings,[]);
  const saved=index(data.jobs,"job_id",2);
  const versions=index(data.model_versions,"version_id",2);
  const models=index(data.models,"model_id",2);
  const results=index(data.results,"job_id",2);
  const observed=new Set();
  for (const [id,job] of listed) {
    const record=saved.get(id);
    const version=versions.get(job.model_version_id);
    const model=models.get(version?.model_id);
    const result=results.get(id)?.result;
    assert.ok(record && version && model && result,"incomplete saved trial: "+id);
    versions.delete(version.version_id); // A second job cannot claim the same version.
    for (const key of [projectId,id,version.version_id,model.model_id]) assert.match(key,/^[\w-]{1,128}$/);
    for (const row of [job,record,version,model]) assert.equal(row.project_id,projectId);
    for (const row of [job,record]) {
      assert.equal(row.status,"completed");
      assert.equal(row.has_result,true);
      assert.equal(row.model_version_id,version.version_id);
    }
    assert.equal(record.worker_id,job.worker_id);
    assert.ok(typeof job.worker_id==="string" && job.worker_id.trim());
    assert.equal(record.simulation_case_id,job.simulation_case_id);
    assert.equal(model.latest_version_id,version.version_id);
    assert.equal(version.version_number,1);
    const mesh=verifiedMesh(model,version,job,result);
    const input={tool:"solve_"+version.kind,
      nodes:mesh.nodes.map(p=>[p.x,p.y,p.z,p.fix_x,p.fix_y,p.fix_z,p.load_x,p.load_y,p.load_z]),
      members:mesh.elements.map(e=>[e.node_i,e.node_j,e.area,e.youngs_modulus])};
    observed.add(input);
    // Result rows are indexed, not ordered. Never reorder the retained export.
    function ordered(field,prefix) {
      assert.ok(Array.isArray(result[field]));
      const rows=result[field].slice().sort((a,b)=>a.index-b.index);
      assert.equal(rows.length,mesh[field].length);
      rows.forEach((row,i)=>{
        assert.equal(row.index,i);
        assert.equal(row.id,mesh[field][i].id);
        assert.equal(row.id,prefix+i);
      });
      return rows;
    }
    const nodes=ordered("nodes","n");
    const readings=nodes.map(p=>[p.ux,p.uy,p.uz]);
    // The reference also checks energies. Derive only omitted, optional columns
    // on a temporary view; any reported values must pass unchanged.
    const elements=ordered("elements","e").map(e=>({strain_energy_density:e.stress*e.strain/2,...e}));
    checkSpatialTrial({input,readings,metrics:result},{
      total_strain_energy:elements.reduce((sum,e,i)=>sum+e.strain_energy_density*e.length*mesh.elements[i].area,0),
      max_strain_energy_density:Math.max(...elements.map(e=>e.strain_energy_density)),
      ...result,nodes,elements});
  }
  // There is no checkpoint ordinal yet, and the service may return newest first.
  assert.deepEqual(observed,new Set(inputs.slice(0,2)));
}

// The resumed export has one two-model trail, not a single planner. Rebuild
// its visible totals from the receipts, never treating missing tokens as zero.
function auditCalls({model,usage},nextModel,n,{planner,modelCalls:calls,readout}) {
  assert.equal(planner,undefined);
  assert.notEqual(nextModel,model);
  const split=usage.length;
  assert.ok(calls.length>=split+(n===6?5:2) && calls.length<=10);
  assert.deepEqual(calls.slice(0,split),usage);
  let totalMs=0,input=0,output=0,complete=true;
  for (const [i,{round,ms,status,tokens,...extra}] of calls.entries()) {
    assert.deepEqual(extra,{});
    assert.equal(round,i+1);
    assert.ok(Number.isSafeInteger(ms) && ms>=0 && status===200);
    totalMs+=ms;
    if (tokens===undefined) {
      complete=false;
      continue;
    }
    assert.ok(tokens && [tokens.input,tokens.output].every(v=>Number.isSafeInteger(v) && v>=0));
    input+=tokens.input;
    output+=tokens.output;
  }
  const counts=complete && Number.isSafeInteger(input) && Number.isSafeInteger(output);
  const trail=model+" × "+split+" → "+nextModel+" × "+(calls.length-split);
  assert.equal(readout.notes[0],trail+" · API × "+calls.length+" · "+(totalMs/1000).toFixed(2)+" s"+
    (counts?" · ↑ "+input+" ↓ "+output+" tokens":""));
  return {first:model,second:nextModel,calls:[split,calls.length-split],totalMs,
    input:counts?input:null,output:counts?output:null};
}

function comparison(name,value,limit,unit,passes=value<=limit,other=limit) {
  const shown=Number(value.toPrecision(8));
  const clear=[limit,other].every(bound=>shown<bound && value<bound || shown>bound && value>bound);
  return name+" "+(clear?shown:value)+(passes?" ≤ ":" > ")+limit+" "+unit;
}

// Keep observer rows for offline reopen. Reconstructing them from the
// export would let a swapped reading corroborate itself.
export function offlineReadback(bundle,report) {
  const versions=index(bundle.model_versions,"version_id",report.trials.length);
  const results=index(bundle.results,"job_id",report.trials.length);
  const jobs=bundle.jobs.map(({job_id,project_id,model_version_id,worker_id,status})=>{
    const {model_id,version_id,project_id:owner,kind,payload}=versions.get(model_version_id);
    return {
      job:{job_id,project_id,model_version_id,worker_id,status},
      version:{model_id,version_id,project_id:owner,kind,payload},
      result:results.get(job_id).result,
    };
  });
  return {jobs,reportSha256:createHash("sha256").update(JSON.stringify(report)).digest("hex")};
}

export function auditReport(bundle,proof,report,nextModel) {
  assert.equal(proof.interruptedAt,undefined,"interrupted plan has no confirmed selection");
  assert.equal(report.format,"kyuubiki.harness-lese/v1");
  const n=proof.audit.length;
  assert.ok(n===6 || (n===3 && proof.revision===.47));
  assert.deepEqual(report.progress,{phase:"done",jobs:n});
  assert.equal(report.jobGroup,proof.id);
  assert.equal(report.selection,proof.best);
  assert.equal(report.trials.length,n);
  const {title,facts,language,selectionRules,limitChange}=report.readout;
  // The independent reader knows this fixture's two limits. Recover the
  // optional objective and floor from the original project, not the report.
  const files=bundle.lese.scripts;
  assert.deepEqual(scriptDigests(files),proof.scripts);
  const {goal}=literal(files[0]);
  // The installed tutorial and the isolated probe use different briefs.
  // Match their full sentences without borrowing the production parser.
  const sentences=goal.split(/\.(?:\s+|$)/);
  const axial=sentences.includes("Peak axial stress ≤ 50 MPa");
  const volume=sentences.includes("Minimize member volume") ||
    sentences.includes("After all six, choose the feasible design of least member volume using unrounded values");
  const minimum=Number(goal.match(/Run at least ([36]) trials\./)?.[1]??0);
  assert.deepEqual(selectionRules,{upper:[
    {metric:"max_displacement",limit:proof.revision??.45,unit:"mm"},
    {metric:"max_stress",limit:50,unit:"MPa",...(axial && {stress:"axial"})},
  ],allLoads:false,minLoads:1,...(minimum && {minTrials:minimum}),
    ...(volume && {objective:"min_member_volume"})});
  assert.deepEqual(limitChange,literal(files[6]).change);
  const zh=language.startsWith("zh");
  const displacement=zh?"最大位移":"Peak displacement";
  const stress=axial ? (zh?"最大轴向应力":"Peak axial stress") : (zh?"最大应力":"Peak stress");
  assert.equal(title,(zh?"试算记录 · 模型选择 #":"Trial record · model selection #")+proof.best);
  assert.equal(facts.length,n);
  verifyComparisonNotes(report.readout,selectionRules,limitChange,n);
  const usage=auditCalls(proof,nextModel,n,report);
  const rows=archivedRows(files,n);
  for (const [i,row] of rows.entries()) {
    const {label,inspect,inspected,...publicRow}=row;
    assert.deepEqual(report.trials[i],publicRow);
    const {displacementMm,stressMPa,volumeMm3}=proof.audit[i];
    const origin=!proof.revision?"":i<3?(zh?" · 沿用读数":" · Reused reading"):(zh?" · 新增试算":" · New trial");
    const heading="#"+(i+1)+" · truss_3d"+(row.base?" ← #"+row.base:"")+origin;
    // Compare the entire ordered row: filtering by language could hide a second, stale limit.
    const parts=[];
    const retained=proof.revision && i<3;
    if (retained) parts.push(zh?"原上限":"Original limit",
      comparison(displacement,displacementMm,.45,"mm",undefined,proof.revision));
    parts.push(comparison(displacement,displacementMm,proof.revision??.45,"mm",
        proof.passing.includes(i+1),retained ? .45 : undefined),
      comparison(stress,stressMPa,50,"MPa"),
      (zh?"杆件体积 ":"Member volume ")+Number(volumeMm3.toPrecision(8))+" mm³",
      (zh?"已确认视图：":"Confirmed views: ")+inspected.join(" → "));
    assert.deepEqual(facts[i],[heading,parts.join(" · ")]);
  }
  return usage;
}
