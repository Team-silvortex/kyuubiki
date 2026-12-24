import assert from "node:assert/strict";
import { projectReadback } from "./hub-lese-receipts.shared.mjs";
import { verifyStand } from "./workbench-stand-check.shared.mjs";

// Pin the expected inputs outside the application and the exported report.
export function standExample(mode="control") {
  const loadsN=[[0,0,-180],[65,-30,-150],[-45,50,-160]];
  if (mode==="tight") return {widthMm:327.5,depthMm:165,heightMm:230,modulusGPa:71,
    stockMm2:[8,12,16,24,32],loadsN:loadsN.slice(0,2),limitMm:0.005,limitMPa:7.25,designs:3};
  if (mode==="single") return {...standExample(),loadsN:[[0.6,0,-0.8]],stockMm2:[8,16]};
  assert.ok(mode==="fourth" || mode==="control");
  if (mode==="fourth") loadsN.push([90,75,-180]);
  return {widthMm:240,depthMm:180,heightMm:200,modulusGPa:69,
    stockMm2:[8,12,16,20,24,32,40],loadsN,limitMm:0.045,limitMPa:9,designs:3};
}

export async function standReceipts(api,report,bind,custom) {
  assert.match(api,/^http:\/\/127\.0\.0\.1:\d+$/);
  const get=async path=>{
    const response=await fetch(api+"/api/v1/"+path,{redirect:"error",signal:AbortSignal.timeout(6000)});
    assert.equal(response.status,200);
    return response.json();
  };
  const {projects}=await get("projects"),{jobs}=await get("jobs");
  assert.equal(projects.length,1);
  assert.equal(projects[0].project_id,report.jobGroup);
  const expected=custom??standExample(), n=expected.loadsN.length, total=3*n;
  assert.equal(jobs.length,total);
  const {rows,workers,lese}=await projectReadback(get,report.jobGroup,jobs,report,bind,9);
  const bundle=await get("projects/"+encodeURIComponent(report.jobGroup)+"/bundle");
  const {brief,designs,best}=report;
  assert.deepEqual(report.goal,custom?{objective:"minimum_volume",brief:expected}:"minimum_volume");
  assert.deepEqual(brief,expected);
  assert.deepEqual(report.progress,{phase:"done",jobs:total});
  assert.equal(designs.length,3);
  assert.equal(report.rows.length,total);
  assert.equal(report.readout.facts.length,3+total);
  assert.equal(bundle.results.length,total);
  assert.equal(bundle.model_versions.length,total);
  assert.equal(new Set(rows.map(r=>r.jobId)).size,total);
  for(const [i,{input,result,...ids}] of rows.entries()) {
    const proof=report.rows[i];
    for(const [key,value] of Object.entries(ids)) assert.equal(proof[key],value);
    assert.deepEqual(result,bundle.results.find(r=>r.job_id===proof.jobId).result);
    assert.deepEqual(input,bundle.model_versions.find(v=>v.version_id===proof.versionId).payload);
    assert.equal(report.readout.facts[3+i][0],"#"+(1+Math.floor(i/n))+" · ["+expected.loadsN[i%n].join(", ")+"] N");
    assert.ok(report.readout.facts[3+i][1].includes(ids.workerId+" / "+ids.jobId));
  }
  const trials=designs.map((d,i)=>({areas:d.areas,proofs:report.rows.slice(i*n,(i+1)*n)}));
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
