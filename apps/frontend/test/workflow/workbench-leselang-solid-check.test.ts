import assert from "node:assert/strict";
import test from "node:test";
import { createSolidCheckControls, type SolidCheckGrant } from "../../src/lib/scripting/leselang-solid-check.ts";

const grant={side:"x_max",support:"clamp_x_min",force:[1,0,0]} satisfies SolidCheckGrant;
const commit={commit:(mutate:()=>void)=>mutate()};
function fixture() {
  let scope="initial";
  const calls:string[]=[];
  const host={surface:"workbench" as const,state:()=>({solidFaceScope:scope}),async invoke(id:string) {
    calls.push(id);
    if (id==="model/inspectSolidFace") return {solid:{scope,side:grant.side,support:grant.support,
      total_force_n:grant.force,faceToken:"token"}};
    throw new Error("unavailable");
  }};
  return {host,calls,invalidate:()=>{scope="other";}};
}

test("invalid solid grants and changed project scopes never dispatch a solve",async()=>{
  const {host,calls,invalidate}=fixture();
  for (const bad of [{...grant,force:[0,0,0] as [number,number,number]}, {...grant,side:"x_min" as const}])
    await assert.rejects(createSolidCheckControls(host,bad),/nonzero face load/);
  assert.deepEqual(calls,[]);
  const c=await createSolidCheckControls(host,grant);
  assert.ok(c.study_support && c.study_load);
  assert.equal(c.study_start.read().enabled,false);
  await assert.rejects(c.study_start.click(commit),/stale/);
  await c.study_support.click(commit);
  invalidate();
  assert.equal(c.study_load.read().enabled,false);
  await assert.rejects(c.study_load.click(commit),/stale/);
  assert.throws(()=>c.study_report.read(),/stale/);
  assert.deepEqual(calls,["model/inspectSolidFace"]);
});

test("a failed admission is terminal for its grant, including repeated clicks",async()=>{
  const {host,calls}=fixture();
  const c=await createSolidCheckControls(host,grant);
  assert.ok(c.study_support && c.study_load);
  await c.study_support.click(commit);await c.study_load.click(commit);
  await assert.rejects(c.study_start.click(commit),/unavailable/);
  await assert.rejects(c.study_start.click(commit),/stale/);
  const {runId,status,error,rows}=JSON.parse(c.study_report.read().value);
  assert.equal(runId,undefined);assert.equal(status,"failed");assert.match(error,/unavailable/);assert.equal(rows,undefined);
  assert.deepEqual(calls,["model/inspectSolidFace","model/startSolidStudy"]);
});

test("directional grant has no project edit controls and can submit at most once",async()=>{
  const {host,calls}=fixture();
  const c=await createSolidCheckControls(host,{study:"cantilever_axes"});
  assert.deepEqual(Object.keys(c).sort(),["study_report","study_start"]);
  await assert.rejects(c.study_start.click(commit),/unavailable/);
  assert.equal(c.study_start.read().enabled,false);
  await assert.rejects(c.study_start.click(commit),/stale/);
  assert.deepEqual(calls,["model/inspectSolidFace","model/startSolidStudy"]);
});

test("explicit resume is Tet10-only and forwards the failed ID just once",async()=>{
  const {host}=fixture();
  await assert.rejects(createSolidCheckControls(host,{...grant,resumeFrom:"previous"}),/Tet10/);
  const admissions:unknown[]=[];
  const resumeHost={...host,async invoke(action:string,payload:unknown){
    if(action!=="model/startSolidStudy") return host.invoke(action);
    admissions.push(payload);return {study:{runId:"next",status:"submitted"}};
  }};
  const c=await createSolidCheckControls(resumeHost,{...grant,elementOrder:"P2",resumeFrom:"previous"});
  await c.study_support!.click(commit);await c.study_load!.click(commit);await c.study_start.click(commit);
  await assert.rejects(c.study_start.click(commit),/stale/);
  assert.deepEqual(admissions,[{side:"x_max",faceToken:"token",elementOrder:"P2",resumeFrom:"previous"}]);
});
