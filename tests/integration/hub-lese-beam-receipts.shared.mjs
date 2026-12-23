import assert from "node:assert/strict";
import { projectReadback } from "./hub-lese-receipts.shared.mjs";

function reference(h,force) {
  const L=0.2, E=69e9, d=h/1000;
  const I=0.012*d**3/12, W=2*I/d;
  const y=x=>force*x*x*(3*L-x)/(6*E*I);
  const angle=x=>force*x*(2*L-x)/(2*E*I);
  const peakStressMPa=Math.abs(force)*L/W/1e6;
  const tipMm=y(L)*1000;
  return {tipMm,peakStressMPa,strainEnergyJ:force*y(L)/2,I,W,y,angle};
}
function near(actual,expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(expected-actual)<=1e-8*Math.abs(expected)+1e-20,
    "Observation differs from the analytical beam: "+actual+" vs "+expected);
}

export function checkBeamRows(report,rows) {
  const {forceN}=report.input;
  assert.deepEqual(report.input,{forceN,spanMm:200,widthMm:12,modulusGPa:69,clamp:"left"});
  assert.ok([-2,-3,-5].includes(forceN));
  assert.deepEqual(report.limits,{tipMm:1,stressMPa:15});
  assert.equal(report.versions.length,2);
  const best=Array.from({length:30},(_,i)=>(41+i)/10).find(h=>{
    const r=reference(h,forceN);
    return Math.abs(r.tipMm)<=1 && r.peakStressMPa<=15;
  });
  const maxError={tipMm:0,peakStressMPa:0,strainEnergyJ:0};
  const versions=rows.map(({input,result,...ids},i)=>{
    const h=i ? best : 4;
    const row=report.versions[i];
    assert.equal(ids.version,i+1);
    assert.equal(ids.modelId,rows[0].modelId);
    assert.equal(row.depthMm,h);
    for (const [k,id] of Object.entries(ids)) assert.equal(row[k],id);
    const ref=reference(h,forceN);
    for (const source of [input,result.input]) {
      assert.equal(source.nodes.length,3);
      assert.equal(source.elements.length,2);
      source.nodes.forEach((v,j)=>{
        assert.equal(v.id,["left","mid","right"][j]);
        near(v.x,j/10);
        assert.equal(v.load_y,j===2 ? forceN : 0);
        assert.equal(v.fix_y,j===0);
        assert.equal(v.fix_rz,j===0);
        assert.equal(v.moment_z,0);
      });
      source.elements.forEach((e,j)=>{
        assert.equal(e.node_i,j);
        assert.equal(e.node_j,j+1);
        assert.equal(e.distributed_load_y,0);
        assert.equal(e.youngs_modulus,69e9);
        near(e.moment_of_inertia,ref.I);
        near(e.section_modulus,ref.W);
      });
    }
    assert.equal(result.nodes.length,3);
    result.nodes.forEach((v,j)=>{
      assert.equal(v.id,input.nodes[j].id);
      near(v.uy,ref.y(j/10));
      near(v.rz,ref.angle(j/10));
    });
    const measured={tipMm:result.nodes[2].uy*1000,peakStressMPa:result.max_stress/1e6,
      strainEnergyJ:result.total_strain_energy};
    for (const [field,value] of Object.entries(measured)) {
      near(value,row[field]);
      near(value,ref[field]);
      maxError[field]=Math.max(maxError[field],Math.abs(value-ref[field]));
    }
    return {...ids,depthMm:h,...measured};
  });
  return {best,maxError,versions};
}

export async function beamReceipts(api,report,bind) {
  assert.match(api,/^http:\/\/127\.0\.0\.1:\d+$/);
  const get=async path=>{
    const response=await fetch(api+"/api/v1/"+path,{redirect:"error",signal:AbortSignal.timeout(6000)});
    assert.equal(response.status,200);
    return response.json();
  };
  const {projects}=await get("projects"),{jobs}=await get("jobs");
  assert.equal(projects.length,1);
  assert.equal(projects[0].project_id,report.jobGroup);
  assert.equal(jobs.length,2);
  assert.notEqual(jobs[0].job_id,jobs[1].job_id);
  assert.notEqual(jobs[0].model_version_id,jobs[1].model_version_id);
  const {rows,workers,lese}=await projectReadback(get,report.jobGroup,jobs,report,bind,10);
  return {jobGroup:report.jobGroup,workers,archived:lese.scripts.length,...checkBeamRows(report,rows)};
}
