import test from "node:test";
import assert from "node:assert/strict";
import { projectionVisits, type ProjectionWorkspace } from "../../src/lib/scripting/leselang-projection.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";

const grant = { projectId:"p", versionId:"v", jobId:"j", from:"heat_plane_quad_2d", to:"thermal_plane_quad_2d" } as const;
const commit = { commit(body: () => void) { body(); } };

function harness() {
  const selected = {projectId:"p",modelId:"m",versionId:"v"};
  const editor: ProjectionWorkspace = {
    planeModel:{}, heatPlaneModel:{}, activeMaterial:"alloy",
    projectContext:createWorkbenchProjectContext(selected),
    job:{job_id:"j",status:"completed",worker_id:"agent",progress:1,model_version_id:"v",project_id:"p"},
    result:{private:"not exposed"},
  };
  const state = {
    studyKind:grant.from as string, hasResult:true, jobStatus:"completed" as string | null, frontendRuntimeMode:"local",
    selectedProjectId:"p", selectedModelId:"m" as string | null, selectedVersionId:"v" as string | null,
  };
  const calls: string[]=[];
  let effect = async () => {
    editor.projectContext.begin();
    editor.projectContext.update({...selected,modelId:null,versionId:null});
    editor.job=null;
    editor.result=null;
    Object.assign(state,{studyKind:grant.to,hasResult:false,jobStatus:null,selectedVersionId:null,selectedModelId:null});
  };
  const visit=projectionVisits({surface:"workbench", state:()=>({...state}), async invoke(id) {
    calls.push(id);
    await effect();
    return {ok:true,studyKind:grant.to};
  }},()=>editor);
  const prepare=()=>{
    const v=visit(grant);
    v.controls.prepare_projection.click(commit);
    const value=v.controls.projection_report.read().value;
    return {v,value};
  };
  return {calls,editor,state,visit,prepare,onDispatch(fn:()=>Promise<void>){effect=fn;}};
}

test("a field projection requires the exact source, explicit target and fresh readback",async()=>{
  const {visit,prepare,calls,editor}=harness();
  for(const bad of [{to:"thermal_plane_triangle_2d"},{from:"thermal_plane_quad_2d"},{jobId:"other"},{versionId:"other"},
    {projectId:"other"},{save:true},{from:null},{to:null}]) assert.throws(()=>visit({...grant,...bad} as typeof grant),/projection:/);
  const old=prepare(), next=prepare();
  await assert.rejects(old.v.confirm(old.value),/expired/);
  await assert.rejects(next.v.confirm(old.value),/receipt/);
  await assert.rejects(next.v.confirm(next.value),/expired/);
  const {v,value}=prepare();
  assert.equal(JSON.parse(value).phase,"prepared");
  assert.doesNotMatch(value,/private|worker_id|jobId|versionId|projectId/);
  assert.deepEqual(calls,[]);
  const receipt=await v.confirm(value);
  assert.equal(JSON.parse(receipt).phase,"draft");
  assert.equal(receipt,v.controls.projection_report.read().value);
  assert.equal(v.controls.prepare_projection.read().enabled,false);
  await assert.rejects(v.confirm(value),/expired/);
  assert.deepEqual(calls,["state/projectHeatToThermo"]);
  editor.planeModel={};
  assert.throws(()=>v.controls.projection_report.read(),/expired/);
});

test("manual edits, re-opening the same version and a new authority all invalidate a prepared transfer",async()=>{
  for(const change of [
    ({state}: ReturnType<typeof harness>)=>{state.frontendRuntimeMode="direct";},
    ({editor}: ReturnType<typeof harness>)=>{editor.heatPlaneModel={};},
    ({editor}: ReturnType<typeof harness>)=>{editor.activeMaterial="other";},
    ({editor}: ReturnType<typeof harness>)=>{editor.result={};},
    ({editor}: ReturnType<typeof harness>)=>{editor.job={...editor.job!};},
    ({editor}: ReturnType<typeof harness>)=>{editor.projectContext.beginOpen("version","v").finish();},
  ]) {
    const h=harness(), {v,value}=h.prepare();
    change(h);
    await assert.rejects(v.confirm(value),/expired/);
    assert.deepEqual(h.calls,[]);
  }
});

test("the grant is consumed before a dispatch, including missing, late or inconsistent outcomes",async()=>{
  for (const failure of ["throw","missing","late"]) {
    const h=harness(), {v,value}=h.prepare();
    h.onDispatch(async()=>{
      assert.throws(()=>h.visit(grant),/unavailable/);
      if (failure==="throw") throw Error("lost");
      if (failure==="late") v.close();
    });
    const pending=v.confirm(value);
    await assert.rejects(v.confirm(value),/expired/);
    await assert.rejects(pending,/lost|reconcile_draft/);
    assert.throws(()=>v.controls.projection_report.read(),/expired/);
    assert.equal(h.calls.length,1);
  }
});

const responsive={...grant,objective:"free_temperature_response"} as const;
function withBoundary(free:boolean) {
  const h=harness();
  const nodes=Array.from({length:4},(_,i)=>({
    id:"n"+i,x:i%2,y:Math.floor(i/2),temperature:20,heat_load:2,fix_temperature:!free || i!==2,
  }));
  const working=structuredClone(nodes);
  h.editor.heatPlaneModel={nodes:working};
  h.editor.result={input:{nodes}};
  return {...h,nodes,working};
}

test("response study: imposed-only fields can be held but never promoted; no new model, save or job",async()=>{
  const h=withBoundary(false);
  const v=h.visit(responsive), c=v.controls;
  const read=()=>JSON.parse(c.projection_report.read().value);
  assert.deepEqual(read().boundary,{fixed:4,free:0});
  assert.equal(c.prepare_projection.read().enabled,false);
  assert.throws(()=>c.prepare_projection.click(commit),/all_temperatures_imposed/);
  assert.equal(read().phase,"ready");
  c.hold_projection!.click(commit);
  assert.equal(read().phase,"hold_requested");
  const proof=c.projection_report.read().value;
  const final=await v.confirm(proof);
  assert.equal(read().phase,"held");
  assert.equal(final,c.projection_report.read().value);
  assert.equal(h.state.selectedVersionId,"v");
  await assert.rejects(v.confirm(proof),/expired/);
  assert.deepEqual(h.calls,[]);
  h.editor.job=null;
  assert.throws(read,/expired/);
});

test("the response criterion is opt-in, non-authorizing and bound to the solved field",async()=>{
  const h=withBoundary(true);
  const v=h.visit(responsive);
  const before=v.controls.projection_report.read().value;
  assert.deepEqual(JSON.parse(before).boundary,{fixed:3,free:1});
  assert.doesNotMatch(before,/heat_load|n2|worker_id|projectId/);
  v.controls.prepare_projection.click(commit);
  assert.throws(()=>v.controls.hold_projection!.click(commit),/expired/);
  const result=await v.confirm(v.controls.projection_report.read().value);
  assert.equal(JSON.parse(result).phase,"draft");
  assert.deepEqual(h.calls,["state/projectHeatToThermo"]);
  const allFixed=withBoundary(false);
  const legacy=allFixed.visit(grant);
  assert.ok(legacy.controls.prepare_projection.read().enabled);
  assert.equal(legacy.controls.hold_projection,undefined);
  assert.equal(JSON.parse(legacy.controls.projection_report.read().value).boundary,undefined);
});

test("a missing or edited thermal mask cannot stand in for the saved solve",async()=>{
  const h=withBoundary(true);
  assert.throws(()=>h.visit({...responsive,from:"electrostatic_plane_quad_2d",to:"heat_plane_quad_2d"}),/invalid_grant/);
  assert.throws(()=>h.visit({...responsive,objective:undefined}),/invalid_grant/);
  const v=h.visit(responsive);
  v.controls.prepare_projection.click(commit);
  const text=v.controls.projection_report.read().value;
  h.working[2].fix_temperature=true;
  await assert.rejects(v.confirm(text),/boundary_unverified/);
  assert.throws(()=>h.visit(responsive),/boundary_unverified/);
  h.working[2].fix_temperature=false;
  h.nodes[0].heat_load=NaN;
  assert.throws(()=>h.visit(responsive),/boundary_unverified/);
  assert.deepEqual(h.calls,[]);
});
