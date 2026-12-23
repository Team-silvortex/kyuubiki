import assert from "node:assert/strict";
import { projectReadback } from "./hub-lese-receipts.shared.mjs";
import { verifyStand } from "./workbench-stand-check.shared.mjs";

export async function standReceipts(api,report,bind) {
  assert.match(api,/^http:\/\/127\.0\.0\.1:\d+$/);
  const get=async path=>{
    const response=await fetch(api+"/api/v1/"+path,{redirect:"error",signal:AbortSignal.timeout(6000)});
    assert.equal(response.status,200);
    return response.json();
  };
  const {projects}=await get("projects"),{jobs}=await get("jobs");
  assert.equal(projects.length,1);
  assert.equal(projects[0].project_id,report.jobGroup);
  assert.equal(jobs.length,9);
  const {rows,workers,lese}=await projectReadback(get,report.jobGroup,jobs,report,bind,9);
  const bundle=await get("projects/"+encodeURIComponent(report.jobGroup)+"/bundle");
  const {brief,designs,best}=report;
  assert.equal(report.goal,"minimum_volume");
  assert.deepEqual(brief,{widthMm:240,depthMm:180,heightMm:200,modulusGPa:69,
    stockMm2:[8,12,16,20,24,32,40],loadsN:[[0,0,-180],[65,-30,-150],[-45,50,-160]],
    limitMm:0.045,limitMPa:9,designs:3});
  assert.equal(designs.length,3);
  assert.equal(report.rows.length,9);
  assert.equal(report.readout.facts.length,12);
  assert.equal(bundle.results.length,9);
  assert.equal(bundle.model_versions.length,9);
  assert.equal(new Set(rows.map(r=>r.jobId)).size,9);
  for(const [i,{input,result,...ids}] of rows.entries()) {
    const proof=report.rows[i];
    for(const [key,value] of Object.entries(ids)) assert.equal(proof[key],value);
    assert.deepEqual(result,bundle.results.find(r=>r.job_id===proof.jobId).result);
    assert.deepEqual(input,bundle.model_versions.find(v=>v.version_id===proof.versionId).payload);
    assert.ok(report.readout.facts[3+i][1].includes(ids.workerId+" / "+ids.jobId));
  }
  const trials=designs.map((d,i)=>({areas:d.areas,proofs:report.rows.slice(i*3,i*3+3)}));
  const checked=verifyStand({brief,complete:true,results:{brief,designs,best,trials}},bundle);
  for(const [i,s] of checked.check.entries()) {
    const incumbent=checked.check.slice(0,i).filter(p=>p.passes).sort((a,b)=>a.volumeCm3-b.volumeCm3)[0];
    assert.equal(report.bases[i],incumbent?.index??i);
    const d=designs[i];
    assert.equal(d.index,i+1);
    assert.ok(Math.abs(s.maxMm-d.maxMm)<1e-10 && Math.abs(s.peakMPa-d.peakMPa)<1e-10);
    assert.ok(report.readout.facts[i][1].includes(s.volumeCm3.toFixed(2)+" cm³"));
    for (const [j,computed] of s.cases.entries()) {
      const actual=d.cases[j];
      assert.equal(actual.load,j+1);
      for (const k of ["maxMm","peakMPa","energyJ"]) assert.ok(Math.abs(computed[k]-actual[k])<1e-10);
      for (const [k,v] of computed.stress.entries()) {
        if (v==null) assert.equal(actual.stressBySocketMPa[k],null);
        else assert.ok(Number.isFinite(actual.stressBySocketMPa[k])&&Math.abs(actual.stressBySocketMPa[k]-v)<1e-10);
      }
    }
  }
  return {jobGroup:report.jobGroup,workers,archived:lese.scripts.length,best,maxError:checked.errors,...checked};
}
