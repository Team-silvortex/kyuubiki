import assert from "node:assert/strict";
import test from "node:test";
import type { JobState } from "../../src/lib/api/fem-shared";
import { solveStatus } from "../../src/app/research/harness/status.ts";

const ref={projectId:"p",modelId:"m",versionId:"v"};
const job:JobState={project_id:"p",model_version_id:"v",job_id:"j",worker_id:null,status:"partitioning",progress:0.25};

test("Only the current saved revision can own the solve indicator",()=>{
  assert.equal(solveStatus(ref,undefined,true),undefined);
  for (const key of ["projectId","modelId","versionId"]) {
    assert.equal(solveStatus(ref,{...ref,job,[key]:"previous"},true),undefined);
  }
  for (const patch of [{project_id:"other"},{model_version_id:"previous"},{job_id:""},{project_id:undefined}]) {
    assert.equal(solveStatus(ref,{...ref,job:{...job,...patch}},false),undefined);
  }
  assert.deepEqual(solveStatus(ref,{...ref,job},true),{stage:"partitioning",label:"分区中",percent:25});
});

test("A terminal job is not a verified design; unavailable progress never means zero",()=>{
  const status=(patch:Partial<JobState>)=>solveStatus(ref,{...ref,job:{...job,...patch}},false);
  assert.equal(status({status:"queued",progress:0})?.percent,0);
  assert.equal(status({status:"solving",progress:0.999})?.percent,99);
  for(const progress of [NaN,Infinity,-1,1,2]) assert.equal(status({progress})?.percent,null);
  assert.deepEqual(status({status:"completed",progress:1}),{stage:"completed",label:"Checking solve receipt",percent:null});
  for(const stage of ["failed","cancelled"] as const) assert.equal(status({status:stage})?.percent,null);
});
