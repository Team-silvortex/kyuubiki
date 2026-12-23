import { test } from "node:test";
import assert from "node:assert/strict";
import { packReviewFrame, reviewTarget, reviewFrame } from "../../src/lib/models/study-review.ts";
import { standInput } from "../../src/lib/models/stand-study.ts";
import { instrumentStand } from "../../../desktop-shared/src/stand-mission.ts";

const scope={designs:2,loads:3,limitMm:0.05,limitMPa:10};
const rows=[[0.01,7],[0.02,7],[0.03,4],[0.044,2],[0.02,8],[0.044,3]].map(([maxMm,peakMPa],i)=>({
  projectId:"p",modelId:"m",versionId:"v"+i,jobId:"j"+i,version:i+1,workerId:"test",
  maxMm,peakMPa,stressesMPa:[peakMPa,1,2],criticalBar:0,energyJ:0.001,
}));

test("study review: choose a real case by utilization, not numerical magnitude or the last job",()=>{
  const a=reviewTarget(scope,rows,{design:1}),b=reviewTarget(scope,rows,{design:2});
  assert.deepEqual(a,{index:0,design:1,load:1,field:"stress",utilization:0.7});
  assert.equal(b.index,3);
  assert.equal(b.field,"deformation");
  assert.equal(reviewTarget(scope,rows,{design:2,field:"stress"}).index,4);
  assert.equal(reviewTarget(scope,rows,{design:1,field:"deformation"}).index,2);
  assert.equal(reviewTarget(scope,rows,{design:2,load:3,field:"stress"}).index,5);
  assert.equal(reviewTarget(scope,rows,{design:2,load:3,field:"stress"}).utilization,0.3);
});

test("study review: reject a partial sweep, invalid limits, measurements and indices",()=>{
  for (const target of [{design:0},{design:3},{design:1.5},{design:1,load:4},{design:1,load:0}])
    assert.throws(()=>reviewTarget(scope,rows,target),/review_scope/);
  assert.throws(()=>reviewTarget(scope,rows.slice(0,-1),{design:1}),/review_scope/);
  assert.throws(()=>reviewTarget({...scope,limitMm:0},rows,{design:1}),/review_scope/);
  assert.throws(()=>reviewTarget(scope,[{...rows[0],peakMPa:NaN},...rows.slice(1)],
    {design:1,field:"deformation"}),/review_measurement/);
});

test("study review: fields stay with the exact geometry, even when a later draft adds a leg",()=>{
  const input=standInput(instrumentStand(),[8,16,0,20],0);
  const proof=rows[0];
  const result={
    nodes:input.nodes.map((node,index)=>({...node,index,ux:0,uy:0,uz:index===0?proof.maxMm/1000:0})),
    elements:input.elements.map((e,index)=>({...e,index,stress:proof.stressesMPa[index]*1e6,strain:0,axial_force:0})),
    max_displacement:proof.maxMm/1000,max_stress:proof.peakMPa*1e6,
  };
  const source={kind:"truss_3d" as const,model:input};
  const frame=packReviewFrame(source,proof,result);
  assert.ok(frame);
  assert.equal(reviewFrame(proof,frame),frame);
  for (const name of ["projectId","modelId","versionId","jobId"])
    assert.equal(reviewFrame({...proof,[name]:"stale"},frame),null);
  assert.equal(reviewFrame(proof,undefined),null);
  assert.equal(packReviewFrame(source,proof,{...result,nodes:result.nodes.slice(1)}),null);
  result.elements[0].stress=0;
  input.elements.push(input.elements[0]);
  assert.equal(frame.model.elements.length,3);
  assert.equal(frame.fields.stress[0],7e6);
  assert.equal(frame.fields.displacement[2],1e-5);
});
