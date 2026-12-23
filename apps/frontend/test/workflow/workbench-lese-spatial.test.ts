import {test} from "node:test";
import assert from "node:assert/strict";
import {spatialVisit,type SpatialEditor,type SpatialGrant} from "../../src/lib/scripting/leselang-spatial.ts";
import {createWorkbenchProjectContext} from "../../src/lib/workbench/project-context.ts";
import type {Adapter,ActionContext} from "../../../desktop-shared/src/lese-bridge.ts";

const goal={target:"loads",view:"front"} as const;
const commit:ActionContext={signal:new AbortController().signal,commit:fn=>fn()};
const node=(i:number)=>({id:"n"+i,x:i,y:0,z:i,fix_x:i===0,fix_y:false,fix_z:false,load_x:0,load_y:0,load_z:-i});
function create() {
  let active=true,acknowledge=true;
  const initial={yaw:-0.78,pitch:0.66,zoom:1,panX:0,panY:0};
  const editor:SpatialEditor={model:{nodes:[node(0),node(1)],elements:[]},
    context:createWorkbenchProjectContext({projectId:null,modelId:null,versionId:null}),
    scene:{camera:initial,orientation:"iso",projection:"persp",selected:[],
      focusRevision:0,resetRevision:0,centered:()=>false}};
  const state={studyKind:"truss_3d",selectionModelToken:"active",selectedTruss3dNodeIndices:[] as number[],
    selectedNode:null as number|null,selectedElement:null,memberDraftNodeIndices:[] as number[],
    truss3dViewPreset:"iso",truss3dProjectionMode:"persp"};
  const sent:string[]=[];
  const host={surface:"workbench",state:()=>({...state}),async invoke(action:string,payload:any) {
    sent.push(action);
    const scene=editor.scene!;
    const receipt={action,ok:true};
    if (action==="viewport/reset3d") {
      editor.scene={...scene,resetRevision:scene.resetRevision+1,camera:initial,orientation:"iso"};
    } else if (action==="state/inspectModelBatch") {
      return {...receipt,nodes:1,touchingMembers:0};
    } else if (action==="selection/query3d") {
      assert.equal(payload.token,"active");
      assert.deepEqual(payload.query,{kind:"indices",indices:[1]});
      state.selectedTruss3dNodeIndices=[1];
      state.selectedNode=1;
      editor.scene={...scene,selected:[1]};
      return {...receipt,selectedNodes:1};
    } else if (action==="viewport/set3dView") {
      state.truss3dViewPreset=payload.preset;
      state.truss3dProjectionMode=payload.projection;
      if (acknowledge) editor.scene={...scene,orientation:"front",projection:"ortho",camera:{...initial,yaw:0,pitch:0}};
    } else if (action==="viewport/focus3d") {
      editor.scene={...scene,focusRevision:scene.focusRevision+1,
        camera:{...scene.camera,zoom:8},centered:()=>acknowledge};
    }
    return receipt;
  }} as unknown as Parameters<typeof spatialVisit>[0];
  return {editor,state,sent,take(){active=false;},ignore(){acknowledge=false;},
    start:(grant:SpatialGrant=goal)=>spatialVisit(host,()=>editor,grant,()=>active)};
}
type Session=Awaited<ReturnType<ReturnType<typeof create>["start"]>>;
function choose(s:Session,name:string) {
  const v=s.open();
  const buttons:Record<string,Adapter>=v.controls;
  buttons[name].click!(commit);
  const text=buttons.receipt.read().value;
  return {text,confirm:()=>v.confirm(text)};
}

test("3D: inspect then propose, no ambient changes, no broad edit grant",async()=>{
  const h=create();
  await assert.rejects(h.start({...goal,delete:true} as SpatialGrant),/grant/);
  const s=await h.start();
  const wrong=choose(s,"select_supports");
  assert.equal(JSON.parse(wrong.text).phase,"mismatch");
  await assert.rejects(wrong.confirm(),/receipt/);
  const proposal=choose(s,"select_loads");
  assert.deepEqual(h.sent,["state/inspectModelBatch"]);
  const reply=await proposal.confirm();
  assert.equal(s.observe().receipt.read().value,reply);
  await assert.rejects(proposal.confirm(),/expired/);
  await choose(s,"view_front").confirm();
  assert.equal(JSON.parse(await choose(s,"focus").confirm()).centered,true);
  assert.throws(s.open,/closed/);
  assert.deepEqual(h.sent,["state/inspectModelBatch","selection/query3d","viewport/set3dView","viewport/focus3d"]);
});

test("3D: changed binding, geometry, selection, view, user intervention and draft edits revoke pending proposals",async()=>{
  for (const interrupt of [
    (h:ReturnType<typeof create>)=>h.take(),
    (h:ReturnType<typeof create>)=>{h.editor.context.beginOpen("model","p").finish();},
    (h:ReturnType<typeof create>)=>{h.state.selectedNode=2;},
    (h:ReturnType<typeof create>)=>{h.state.memberDraftNodeIndices=[0];},
    (h:ReturnType<typeof create>)=>{h.editor.model={...h.editor.model};},
    (h:ReturnType<typeof create>)=>{h.editor.scene!.camera={...h.editor.scene!.camera,zoom:4};},
    (h:ReturnType<typeof create>)=>{h.editor.scene=null;},
  ]) {
    const h=create(), s=await h.start(), proposal=choose(s,"select_loads");
    interrupt(h);
    await assert.rejects(proposal.confirm(),/context_changed/);
    assert.deepEqual(h.sent,["state/inspectModelBatch"]);
  }
});

test("3D: neither a toolbar change nor a focus counter proves a camera commit, no automatic retry",async()=>{
  for (const step of ["view_front","focus"]) {
    const h=create(), s=await h.start();
    await choose(s,"select_loads").confirm();
    if (step==="focus") await choose(s,"view_front").confirm();
    h.ignore();
    const pending=choose(s,step);
    await assert.rejects(pending.confirm(),/unconfirmed/);
    await assert.rejects(pending.confirm(),/expired/);
    assert.throws(s.observe,/context_changed/);
    assert.equal(h.sent.filter(x=>x===h.sent.at(-1)).length,1);
  }
});

test("3D: exclude draft edits and refuse empty or oversized authored selections",async()=>{
  const h=create();
  h.editor.model.nodes=[node(0)];
  await assert.rejects(h.start(),/empty/);
  h.editor.model.nodes=Array.from({length:258},(_,i)=>node(i));
  await assert.rejects(h.start(),/selection_limit/);
  h.state.memberDraftNodeIndices=[0];
  await assert.rejects(h.start({target:"overview"}),/context_changed/);
  assert.equal(h.sent.length,0);
});

test("3D: cards only expose the current proposal; a rejected plane describes the mismatch without moving the camera",async()=>{
  const h=create(), session=await h.start();
  const group=session.open();
  assert.equal(group.card().mission,"Inspect nodes with an applied load in the XZ view.");
  assert.deepEqual(Object.keys(group.card().options),["select_loads","select_supports"]);
  await choose(session,"select_loads").confirm();
  assert.throws(group.card,/expired/);
  const visit=session.open();
  assert.deepEqual(visit.card().options,{view_front:"XZ",view_right:"YZ",view_top:"XY",view_iso:"isometric"});
  visit.card().options.view_iso="XZ";
  visit.controls.view_iso.click!(commit);
  const result=visit.controls.receipt.read().value;
  assert.match(JSON.parse(result).feedback,/Proposed: isometric\. Requested: XZ\./);
  await assert.rejects(visit.confirm(result),/receipt/);
  assert.equal(h.sent.length,2);
  await choose(session,"view_front").confirm();
  assert.deepEqual(Object.keys(session.open().card().options),["focus"]);
  assert.equal(h.sent.filter(n=>n==="viewport/set3dView").length,1);
});
