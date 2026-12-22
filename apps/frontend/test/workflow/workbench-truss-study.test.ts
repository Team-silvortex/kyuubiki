import assert from "node:assert/strict";
import test from "node:test";
import { checkTrussBrief, checkTrussDraft, checkTrussProof, trussChoice, trussSummary,
  type TrussDraft } from "../../../desktop-shared/src/truss-study.ts";
import { sameTrussInput, trussInput, trussProof } from "../../src/lib/models/truss-study-proof.ts";

const brief = checkTrussBrief({spanMm:600, displacementMm:0.35, stressMPa:35,
  forcesN:[[0,-150],[40,-110]], calls:5});
const design: TrussDraft = {nodes:[[0,0],[600,0],[300,180]], pin:0, roller:1, loadNode:2,
  modulusGPa:69, bars:[[0,1,10],[0,2,10],[1,2,10]]};
const input = trussInput(design,brief.forcesN[0]);
const ids = {projectId:"project", modelId:"model", versionId:"v1", version:1, jobId:"j1"};

test("brief admits only distinct bounded nonzero loads and a fixed approval budget", () => {
  for (const patch of [{calls:9}, {calls:1.5}, {spanMm:0}, {forcesN:[[1,2],[1,2]]},
    {forcesN:[[0,0],[0,1]]}, {forcesN:[[1,2],[NaN,1]]}, {stressMPa:Infinity},
    {otherJointsMm:[[1,2]]}, {loadPointMm:[599.9,0]}, {loadPointMm:[300,180],otherJointsMm:[[300,180]]},
    {endpoint:"ignored"}]) {
    assert.throws(() => checkTrussBrief({...brief,...patch}));
  }
});

test("one-sided, collinear, duplicate, disconnected and altered constraints cannot be submitted", () => {
  assert.deepEqual(checkTrussDraft(design,brief),design);
  for (const patch of [{loadNode:0}, {roller:0}, {loadNode:3}, {modulusGPa:0}, {pin:-1},
    {nodes:[[0,0],[600,0],[300,0]]}, {nodes:[[0,0],[600,0],[0,0.1]]},
    {bars:[[0,1,5],[1,0,5],[0,2,5]]}, {bars:[[0,1,10],[0,2,0],[1,2,10]]},
    {nodes:[...design.nodes,[100,100],[100,200],[100,300]],
      bars:[...design.bars,[0,3,5],[1,3,5],[2,3,5],[0,4,5],[1,4,5],[2,4,5]]}]) {
    assert.throws(() => checkTrussDraft({...design,...patch},brief));
  }
  const anchored = checkTrussBrief({...brief,loadPointMm:[300,180],modulusGPa:69});
  assert.throws(()=>checkTrussDraft({...design,modulusGPa:70},anchored),/stiffness/);
  assert.throws(()=>checkTrussDraft({...design,nodes:[[0,0],[600,0],[310,180]]},anchored),/loadPoint/);
  assert.throws(()=>checkTrussDraft({...design,pin:1,roller:0},anchored),/origin/);
  const locked = checkTrussBrief({...anchored,otherJointsMm:[[150,120]]});
  assert.throws(()=>checkTrussDraft(design,locked),/loadPoint/);
});

test("a revision changes only area, cannot replay an earlier design or override the next force", () => {
  const trials = [{design,results:[]}];
  const next = trussChoice({areasMm2:[5,6,7]},brief,trials)!;
  assert.deepEqual(next.bars,[[0,1,5],[0,2,6],[1,2,7]]);
  assert.equal(design.bars[0][2],10);
  assert.equal(trussChoice({areasMm2:[]},brief,trials),null);
  for (const choice of [{areasMm2:[5]},{areasMm2:[10,10,10]},{areasMm2:[10,1,50001]},
    {areasMm2:[2,3,4],loadNode:1}]) assert.throws(()=>trussChoice(choice,brief,trials));
  assert.ok(!sameTrussInput(trussInput(next,brief.forcesN[1]),input));
  assert.equal(input.nodes[2].y,0.18);
  assert.equal(input.elements[0].area,1e-5);
  assert.equal(input.elements[0].youngs_modulus,69e9);
});

// For vertical load P on the central joint, axial forces follow from statics.
// Derive the displacement from member elongation, not from the FEM implementation.
function balanced() {
  const a = 0.300, h = 0.180, l = Math.hypot(a,h), P = 150, E = 69e9, area = 10e-6;
  const axial = [P*a/(2*h),-P*l/(2*h),-P*l/(2*h)];
  const ux = axial[0]*a/(E*area);
  const uy = (axial[1]*l*l/(E*area)-a*ux)/h;
  return {
    job:{job_id:"j1",project_id:"project",model_version_id:"v1",status:"completed" as const,
      has_result:true,progress:100,worker_id:"rust-agent-rpc@owned-live-agent"},
    result:{
      input:structuredClone(input),
      nodes:input.nodes.map(({id,x,y},index)=>({index,id,x,y,ux:[0,2*ux,ux][index],uy:index===2?uy:0})),
      elements:input.elements.map(({id,node_i,node_j},index)=>({index,id,node_i,node_j,
        axial_force:axial[index], length:index?l:2*a, stress:axial[index]/area,strain:axial[index]/(area*E)})),
      total_strain_energy:-P*uy/2,max_displacement:Math.hypot(ux,uy),max_stress:-axial[1]/area,
    },
  };
}

test("statics, stored identity and all-load envelopes are checked independently", () => {
  const row = trussProof(ids,input,balanced());
  assert.ok(Math.abs(row.maxMm-0.2404630098330631)<1e-10);
  assert.ok(Math.abs(row.energyJ-0.01756806328395328)<1e-12);
  assert.deepEqual(checkTrussProof(row,design,[]),row);
  const second = {...row,version:2,versionId:"v2",jobId:"j2"};
  assert.deepEqual(checkTrussProof(second,design,[row]),second);
  for (const patch of [{jobId:"j1"},{modelId:"other"},{projectId:"other"},{version:3},{versionId:"v1"},
    {jobId:"worker@name"},{workerId:"agent\nnode"},{workerId:"@host"},{peakMPa:0},{energyJ:NaN}]) {
    assert.throws(()=>checkTrussProof({...second,...patch},design,[row]),/proof/);
  }
  assert.equal(trussSummary(brief,{design,results:[row]}).pass,false);
  assert.equal(trussSummary(brief,{design,results:[row,second]}).pass,true);
  assert.equal(trussSummary(brief,{design,results:[row,{...second,maxMm:1}]}).pass,false);
});

test("mismatched payload, stale result, or inconsistent force/energy must stop the study", () => {
  for (const edit of [
    (e: ReturnType<typeof balanced>)=>{e.job.model_version_id="other";},
    (e: ReturnType<typeof balanced>)=>{e.job.project_id="other";},
    (e: ReturnType<typeof balanced>)=>{e.result.input.nodes[2].load_y=-149;},
    (e: ReturnType<typeof balanced>)=>{e.result.input.elements[0].area=0.0001;},
    (e: ReturnType<typeof balanced>)=>{e.result.elements[1].axial_force*=2;},
    (e: ReturnType<typeof balanced>)=>{e.result.nodes[1].ux+=0.001;},
    (e: ReturnType<typeof balanced>)=>{e.result.nodes[0].uy=0.00001;},
    (e: ReturnType<typeof balanced>)=>{e.result.total_strain_energy*=2;},
    (e: ReturnType<typeof balanced>)=>{e.result.max_stress=Infinity;},
  ]) {
    const envelope = balanced();
    edit(envelope);
    assert.throws(()=>trussProof(ids,input,envelope),/readback_mismatch/);
  }
});
