import test from "node:test";
import assert from "node:assert/strict";
import { fieldEntries } from "../../src/lib/scripting/leselang-field-entry.ts";
import type { ProjectionWorkspace } from "../../src/lib/scripting/leselang-projection";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";

const commit={commit(fn:()=>void){fn();}};
const shape=(...mask:boolean[])=>({nodes:mask.map(fix_potential=>({fix_potential,id:"hidden"}))});
function setup(ack=true) {
  const context=createWorkbenchProjectContext({projectId:null,modelId:null,versionId:null});
  const workspace:ProjectionWorkspace={history:[],activeMaterial:"unlisted",job:null,result:null,
    projectContext:context,planeModel:{},heatPlaneModel:{},starter:{pristine:true,
      choices:{triangle:shape(true,true,false),quad:shape(true,true,true,true)}}};
  const state={studyKind:"axial_bar_1d",frontendRuntimeMode:"orchestrated_gui",projectCatalogLoaded:true,
    selectedProjectId:null as string|null,selectedVersionId:null,selectedModelId:null,hasResult:false,jobStatus:null};
  const calls:string[]=[];
  const begin=fieldEntries({surface:"workbench",state:()=>({...state}),async invoke(id,payload) {
    calls.push(id);
    assert.deepEqual(Object.keys(payload!),["studyKind"]);
    if (ack) {
      state.studyKind=String(payload!.studyKind);
      workspace.history=[{}];
      workspace.planeModel={next:true};
      workspace.starter!.pristine=false;
    }
    return {ok:true,studyKind:payload!.studyKind};
  }},()=>workspace);
  return {begin,calls,workspace,state,context};
}

test("field entry: choose from the actual mask, and only select the study after a matching receipt",async()=>{
  const h=setup(), visit=h.begin("free_potential");
  const {receipt,choose_quad}=visit.controls;
  const read=()=>receipt.read().value;
  assert.doesNotMatch(read(),/hidden|unlisted/);
  assert.deepEqual(JSON.parse(read()).choices,[{shape:"triangle",fixed:2,free:1},{shape:"quad",fixed:4,free:0}]);
  choose_quad.click(commit);
  assert.equal(JSON.parse(read()).phase,"boundary_mismatch");
  await assert.rejects(visit.confirm(read()),/receipt/);
  assert.deepEqual(h.calls,[]);
  const v=h.begin("free_potential");
  v.controls.choose_triangle.click(commit);
  const value=v.controls.receipt.read().value;
  assert.throws(()=>v.controls.choose_quad.click(commit),/expired/);
  const selected=await v.confirm(value);
  assert.equal(selected,v.controls.receipt.read().value);
  assert.equal(JSON.parse(selected).phase,"selected");
  assert.equal(h.state.studyKind,"electrostatic_plane_triangle_2d");
  await assert.rejects(v.confirm(value),/expired/);
  assert.deepEqual(h.calls,["nav/setStudyKind"]);
  h.workspace.history=[];
  assert.throws(()=>v.controls.receipt.read(),/expired/);
});

test("field entry: a navigation ack without actual state change is not evidence",async()=>{
  const h=setup(false);
  const v=h.begin("prescribed_potentials");
  v.controls.choose_quad.click(commit);
  const value=v.controls.receipt.read().value;
  await assert.rejects(v.confirm(value),/reconcile/);
  await assert.rejects(v.confirm(value),/expired/);
  assert.throws(()=>v.controls.receipt.read(),/expired/);
  assert.equal(h.calls.length,1);
});

test("field entry: edits, an overlapping visit, a pending open and authority changes revoke the proposal",async()=>{
  for (const change of [
    (h:ReturnType<typeof setup>)=>h.begin("free_potential"),
    (h:ReturnType<typeof setup>)=>{h.workspace.history=[];},
    (h:ReturnType<typeof setup>)=>{h.workspace.starter!.pristine=false;},
    (h:ReturnType<typeof setup>)=>{h.workspace.planeModel={manual:true};},
    (h:ReturnType<typeof setup>)=>{h.state.frontendRuntimeMode="direct";},
    (h:ReturnType<typeof setup>)=>{h.state.selectedProjectId="other";},
    (h:ReturnType<typeof setup>)=>{h.context.beginOpen("model","other").finish();},
  ]) {
    const h=setup(), v=h.begin("free_potential");
    v.controls.choose_triangle.click(commit);
    const value=v.controls.receipt.read().value;
    change(h);
    await assert.rejects(v.confirm(value),/expired/);
    assert.deepEqual(h.calls,[]);
  }
});
