import assert from "node:assert/strict";
import { checkTrussDraft, instrumentRack, volumeCm3 } from "../../apps/desktop-shared/ui/truss-study.js";
import { checkInput, compareSolves, uniformBenchmark } from "./hub-truss-check.shared.mjs";

// Read-only reconciliation for an isolated trial. Does not call an author, run a
// solver or trust the mission's final screen. Also usable after a UI failure.
export async function rackReceipts(api, report, previous, full = false, bind = false) {
  assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/);
  const get = async path => {
    const response = await fetch(api + "/api/v1/" + path, {
      redirect:"error", signal:AbortSignal.timeout(6000)
    });
    assert.equal(response.status,200);
    return response.json();
  };
  const { projects } = await get("projects");
  const { jobs: allJobs } = await get("jobs");
  const brief = instrumentRack(full);
  const n = brief.forcesN.length;
  const priorId=previous?.project.project_id;
  assert.equal(projects.length,previous ? 2 : 1);
  const other=projects.filter(project=>project.project_id!==priorId);
  assert.equal(other.length,1);
  const projectId=other[0].project_id;
  assert.equal(new Set(allJobs.map(j=>j.job_id)).size,allJobs.length);
  if (previous) {
    assert.equal(previous.jobs.length,n*brief.calls);
    assert.deepEqual(allJobs.filter(j=>j.project_id===priorId).map(j=>j.job_id).sort(),
      previous.jobs.map(j=>j.job_id).sort());
    const current=await get("projects/"+encodeURIComponent(priorId)+"/bundle");
    // Export time is not part of the saved project. Compare the entire rest,
    // including all models, versions, bindings, inputs and solver outputs.
    const stable=b=>({...b,exported_at:undefined});
    assert.deepEqual(stable(current),stable(previous));
  }
  const jobs = allJobs.filter(j=>j.project_id===projectId);
  assert.equal(allJobs.length,jobs.length+(previous?.jobs.length??0));
  assert.equal(jobs.length,n * brief.calls);
  const {rows,workers,modelId,lese}=await projectReadback(get,projectId,jobs,report,bind,9);
  const designs = [];
  for (let i=0; i<brief.calls; i++) {
    const cases = rows.slice(i*n,(i+1)*n);
    const input = cases[0].input;
    const design = checkTrussDraft({
      nodes:input.nodes.map(v => [v.x*1000,v.y*1000]),pin:0,roller:1,loadNode:2,
      modulusGPa:brief.modulusGPa,
      bars:input.elements.map(e => [e.node_i,e.node_j,Math.round(e.area*1e6)])
    },brief);
    const results = cases.map(({input,result,...row},k) => {
      assert.equal(row.version,i*n+k+1);
      assert.equal(row.modelId,modelId);
      for (const source of [input,result.input])
        checkInput(source,design,brief.forcesN[k],brief.additionalLoadsN[k]);
      return {...row,stressesMPa:result.elements.map(e => e.stress/1e6),
        maxMm:result.max_displacement*1000,peakMPa:result.max_stress/1e6,energyJ:result.total_strain_energy};
    });
    const maxMm = Math.max(...results.map(r => r.maxMm));
    const peakMPa = Math.max(...results.map(r => r.peakMPa));
    designs.push({number:i+1,design,results,maxMm,peakMPa,volumeCm3:volumeCm3(design),
      pass:maxMm<=brief.displacementMm && peakMPa<=brief.stressMPa});
  }
  const winner = designs.filter(d => d.pass).sort((a,b) => a.volumeCm3-b.volumeCm3)[0];
  const doc = {jobGroup:projectId,brief,designs,best:winner?.number ?? null};
  const maxError = compareSolves(doc,rows,false);
  if (report) {
    assert.equal(report.jobGroup,projectId);
    assert.deepEqual(report.brief,brief);
    assert.equal(report.best,doc.best);
    compareSolves(report,rows,false);
    for (const [i,d] of report.designs.entries()) {
      assert.deepEqual(d.design,designs[i].design);
      for (const [k,result] of d.results.entries()) {
        assert.equal(result.jobId,designs[i].results[k].jobId);
        assert.equal(result.modelId,modelId);
      }
    }
  }
  return {...doc,workers,maxError,archived:lese.scripts.length,reportVerified:Boolean(report),unchangedProject:priorId,
    uniformOnFirstTopology:uniformBenchmark(designs[0].design,brief)};
}

export async function projectReadback(get,projectId,jobs,report,bind,expected,field=false) {
  const rows = [], workers = {};
  for (const entry of jobs) {
    const {job,result} = await get("jobs/" + encodeURIComponent(entry.job_id));
    assert.equal(job.status,"completed");
    assert.equal(job.job_id,entry.job_id);
    assert.equal(job.project_id,projectId);
    const {version} = await get("model-versions/" + encodeURIComponent(job.model_version_id));
    assert.equal(version.version_id,job.model_version_id);
    assert.equal(version.project_id,projectId);
    const workerId = job.worker_id;
    workers[workerId] = (workers[workerId] ?? 0) + 1;
    rows.push({projectId,versionId:job.model_version_id,modelId:version.model_id,jobId:job.job_id,
      workerId,version:version.version_number,input:version.payload,result});
  }
  rows.sort((a,b) => a.version-b.version);
  if (field) {
    const order=report.rows.map(r=>r.jobId);
    assert.equal(new Set(order).size,jobs.length);
    assert.deepEqual(order.slice().sort(),rows.map(r=>r.jobId).sort());
    rows.sort((a,b)=>order.indexOf(a.jobId)-order.indexOf(b.jobId));
    assert.equal(new Set(rows.map(r=>r.modelId)).size,jobs.length);
  }
  const modelId = rows.at(-1).modelId;
  const folder = "projects/"+encodeURIComponent(projectId);
  const {lese} = await get(folder+"/bundle");
  const {script_set:set} = await get(folder+"/lese");
  assert.equal(set.project_id,projectId);
  assert.equal(set.revision,bind ? 1 : 0);
  assert.deepEqual(set.lese,lese);
  assert.equal(lese.scripts.length,bind ? expected : 0);
  assert.equal(lese.bindings.length,lese.scripts.length);
  if (bind) {
    const {archive,programs}=report.lese;
    assert.equal(archive.projectId,projectId);
    assert.equal(archive.modelId,modelId);
    assert.equal(archive.versionId,rows.at(-1).versionId);
    assert.equal(archive.revision,set.revision);
    assert.equal(new Set(lese.scripts.map(file=>file.guid)).size,expected);
    assert.equal(archive.scripts.length,programs.length);
    for (const [index,{round,stage,source}] of programs.entries()) {
      const name=String(round).padStart(2,"0")+"-"+stage+".lese";
      const file=lese.scripts.find(s=>s.name===name);
      assert.ok(file && file.source===source,"Saved source differs for "+name);
      const targets=lese.bindings.filter(b=>b.script_guid===file.guid).map(b=>b.model_id);
      assert.deepEqual(targets,[field||index===0 ? null : modelId]);
      assert.deepEqual(archive.scripts[index],{guid:file.guid,path:"Assets/Scripts/"+name,
        bytes:Buffer.byteLength(source),project:field||index===0,model_ids:field||index===0 ? [] : [modelId]});
    }
  } else assert.equal(report?.lese?.archive,undefined);
  if (!field) assert.ok(rows.every(r=>r.modelId===modelId));
  for (const id of new Set(rows.map(r=>r.modelId))) {
    const {versions}=await get("models/"+encodeURIComponent(id)+"/versions");
    assert.deepEqual(versions.map(v=>v.version_id).sort(),rows.filter(r=>r.modelId===id).map(r=>r.versionId).sort());
  }
  return {rows,workers,modelId,lese};
}
