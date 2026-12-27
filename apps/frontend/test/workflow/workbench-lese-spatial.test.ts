import {test} from "node:test";
import assert from "node:assert/strict";
import {spatialVisit,type SpatialEditor,type SpatialGrant} from "../../src/lib/scripting/leselang-spatial.ts";
import {spatialAtoms,type SpatialAction} from "../../src/lib/scripting/leselang-spatial-actions.ts";
import {createWorkbenchProjectContext} from "../../src/lib/workbench/project-context.ts";
import type {Adapter,ActionContext} from "../../../desktop-shared/src/lese-bridge.ts";

const goal={target:"loads",view:"front"} as const;
const commit:ActionContext={signal:new AbortController().signal,commit:fn=>fn()};
const node=(i:number)=>({id:"n"+i,x:i,y:0,z:i,fix_x:i===0,fix_y:false,fix_z:false,load_x:0,load_y:0,load_z:-i});
function create(blank=false,deferCamera=false) {
  let active=true,acknowledge=true;
  const initial={yaw:-0.78,pitch:0.66,zoom:1,panX:0,panY:0};
  const editor:SpatialEditor={model:{nodes:[node(0),node(1)],
    elements:[{id:"bar",node_i:0,node_j:1,area:0.001,youngs_modulus:70e9}]},
    context:createWorkbenchProjectContext({projectId:null,modelId:null,versionId:null}),
    history:[], pristine:true, job:null, result:null,
    scene:{camera:initial,orientation:"iso",projection:"persp",selected:[],
      focusRevision:0,resetRevision:0,centered:()=>false}};
  const mounted=editor.scene;
  if (blank) editor.scene=null;
  const state={studyKind:blank?"axial_bar_1d":"truss_3d",selectionModelToken:"active",
    projectCatalogLoaded:true,projectCatalogReadFailed:false,selectedProjectId:null as string|null,
    selectedTruss3dNodeIndices:[] as number[],
    selectedNode:null as number|null,selectedElement:null,memberDraftNodeIndices:[] as number[],
    truss3dViewPreset:"iso",truss3dProjectionMode:"persp"};
  const sent:string[]=[];
  const commitCamera=(next:NonNullable<SpatialEditor["scene"]>)=>{
    if (!deferCamera) { editor.scene=next; return; }
    // React commits the request counter first, then applies the camera in an effect.
    editor.scene={...next,camera:editor.scene!.camera,centered:()=>true};
    setTimeout(()=>{editor.scene=next;},0);
  };
  const host={surface:"workbench",state:()=>({...state}),async invoke(action:string,payload:any) {
    sent.push(action);
    const scene=editor.scene!;
    const receipt={action,ok:true};
    if (action==="nav/setStudyKind") {
      assert.deepEqual(payload,{studyKind:"truss_3d"});
      state.studyKind=payload.studyKind;
      editor.scene=mounted;
      editor.history=[{}];
      editor.pristine=false;
      return {...receipt,ok:acknowledge,studyKind:state.studyKind};
    } else if (action==="viewport/reset3d") {
      state.truss3dViewPreset="iso";
      commitCamera({...scene,resetRevision:scene.resetRevision+1,camera:{...initial},orientation:"iso"});
    } else if (action==="state/inspectModelBatch") {
      return {...receipt,nodes:1,touchingMembers:0};
    } else if (action==="selection/query3d") {
      assert.equal(payload.token,"active");
      const [id]=payload.query.indices;
      assert.ok(id===0 || id===1);
      assert.deepEqual(payload.query,{kind:"indices",indices:[id]});
      state.selectedTruss3dNodeIndices=[id];
      state.selectedNode=id;
      editor.scene={...scene,selected:[id]};
      return {...receipt,selectedNodes:1};
    } else if (action==="viewport/set3dView") {
      state.truss3dViewPreset=payload.preset;
      state.truss3dProjectionMode=payload.projection;
      if (acknowledge) editor.scene={...scene,orientation:payload.preset,projection:"ortho",camera:{...initial,yaw:0,pitch:0}};
    } else if (action==="viewport/focus3d") {
      commitCamera({...scene,focusRevision:scene.focusRevision+1,
        camera:{...scene.camera,zoom:8},centered:()=>acknowledge});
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
    (h:ReturnType<typeof create>)=>{h.editor.history=[{}];},
    (h:ReturnType<typeof create>)=>{h.editor.job={};},
    (h:ReturnType<typeof create>)=>{h.editor.result={};},
    (h:ReturnType<typeof create>)=>{h.state.truss3dViewPreset="top";},
    (h:ReturnType<typeof create>)=>{h.state.truss3dProjectionMode="ortho";},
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

const atoms=Object.keys(spatialAtoms) as SpatialAction[];
async function advance(s:Session,action:SpatialAction) {
  const proposal=choose(s,action);
  assert.equal(JSON.parse(proposal.text).choice,action);
  const reply=await proposal.confirm();
  assert.throws(s.open,/readback_required/);
  assert.equal(s.observe().receipt.read().value,reply);
  const parsed=JSON.parse(reply);
  assert.equal(parsed.choice,action);
  assert.equal(parsed.phase,"confirmed");
  assert.equal(parsed.step,spatialAtoms[action].step);
  return parsed;
}

test("3D: an already centered target still waits for the focus camera before issuing its receipt",async()=>{
  const h=create(false,true);
  const session=await h.start({actions:["select_loads","view_front","focus"],maxSteps:3});
  await advance(session,"select_loads");
  await advance(session,"view_front");
  const receipt=await advance(session,"focus");
  assert.equal(receipt.zoom,8);
  assert.equal(JSON.parse(session.observe().receipt.read().value!).nonce,receipt.nonce);
  assert.equal(h.sent.filter(a=>a==="viewport/focus3d").length,1);
});

test("3D: resetting an already fitted camera does not acknowledge the request counter alone",async()=>{
  const h=create(false,true), previous=h.editor.scene!.camera;
  const session=await h.start({actions:["reset"],maxSteps:1});
  const receipt=await advance(session,"reset");
  assert.notEqual(h.editor.scene!.camera,previous);
  assert.equal(receipt.zoom,1);
  assert.deepEqual(h.sent,["viewport/reset3d"]);
});

test("3D: every registered atom is reachable from blank through actual grant cards and commits",async t=>{
  const routes:SpatialAction[][]=[[]];
  const seen=new Set<string>(), reached=new Map<SpatialAction,string>();
  // Only scene readiness, selection and projection affect availability in this fixture.
  // Revisit states, not all possible permutations of a task.
  const actionKey=(h:ReturnType<typeof create>)=>[
    h.state.studyKind,h.state.selectedNode,h.state.truss3dProjectionMode,
  ].join("/");
  async function replay(path:SpatialAction[]) {
    const h=create(true);
    const s=await h.start({actions:atoms,maxSteps:16});
    for (const action of path) await advance(s,action);
    return {h,s};
  }
  while (routes.length) {
    const path=routes.shift()!;
    const {h,s}=await replay(path);
    if (seen.has(actionKey(h))) continue;
    seen.add(actionKey(h));
    const options=Object.keys(s.open().card().options) as SpatialAction[];
    if (!path.length) assert.deepEqual(options,["open_truss_3d"]);
    assert.equal(options.includes("focus"),h.state.selectedNode!==null && h.state.truss3dProjectionMode==="ortho");
    for (const action of options) {
      const next=await replay(path);
      const receipt=await advance(next.s,action);
      assert.equal(receipt.remaining,15-path.length);
      if (action==="select_loads") assert.deepEqual(next.h.state.selectedTruss3dNodeIndices,[1]);
      if (action==="select_supports") assert.deepEqual(next.h.state.selectedTruss3dNodeIndices,[0]);
      if (action==="focus") assert.equal(receipt.centered,true);
      const route=[...path,action];
      if (!reached.has(action)) reached.set(action,route.join(" > "));
      if (!seen.has(actionKey(next.h))) routes.push(route);
      next.s.close();
    }
    s.close();
  }
  assert.deepEqual([...reached.keys()].sort(),[...atoms].sort());
  t.diagnostic("Witnesses: "+[...reached.values()].join("; "));
});

test("3D: the host fixes scope and depth; observing or proposing does not spend or renew the grant",async()=>{
  const h=create(),actions:SpatialAction[]=["view_right","select_supports","focus"];
  for (const grant of [
    {actions:[],maxSteps:1},{actions:["focus","focus"],maxSteps:2},
    {actions:["job/run"],maxSteps:1},{actions:["__proto__"],maxSteps:1},
    {actions,maxSteps:1,target:"supports"}, ...[0,-1,17,NaN,1.5,"1"].map(maxSteps=>({actions,maxSteps})),
  ]) await assert.rejects(h.start(grant as SpatialGrant),/spatial:grant/);
  const held={actions,maxSteps:3};
  const s=await h.start(held);
  actions.push("view_top","select_loads","reset");
  held.maxSteps=10;
  const first=s.open();
  assert.deepEqual(Object.keys(first.card().options).sort(),["select_supports","view_right"]);
  assert.ok(!Object.hasOwn(JSON.parse(first.controls.receipt.read().value),"loads"));
  const pending=choose(s,"select_supports");
  await assert.rejects(s.open().confirm(pending.text),/receipt/);
  await assert.rejects(pending.confirm(),/expired/);
  assert.deepEqual(h.sent,[]);
  assert.equal((await advance(s,"view_right")).remaining,2);
  const prior=s.observe();
  const text=prior.receipt.read().value;
  assert.equal(s.observe().receipt.read().value,text);
  assert.equal((await advance(s,"select_supports")).remaining,1);
  assert.throws(prior.receipt.read,/expired/);
  assert.equal((await advance(s,"focus")).remaining,0);
  assert.throws(s.open,/step_limit/);
  assert.deepEqual(h.sent,["viewport/set3dView","state/inspectModelBatch","selection/query3d","viewport/focus3d"]);
});

test("3D: opening a different study never displaces a bound, unverified or changed workspace",async()=>{
  const grant={actions:["open_truss_3d"],maxSteps:1} as const;
  for (const mutate of [
    (h:ReturnType<typeof create>)=>{h.editor.pristine=false;},
    (h:ReturnType<typeof create>)=>{h.state.projectCatalogLoaded=false;},
    (h:ReturnType<typeof create>)=>{h.state.projectCatalogReadFailed=true;},
    (h:ReturnType<typeof create>)=>{h.state.selectedProjectId="bound";},
    (h:ReturnType<typeof create>)=>{h.state.studyKind="beam_1d";},
    (h:ReturnType<typeof create>)=>{h.editor.history=[{}];},
  ]) {
    const h=create(true);
    const pending=choose(await h.start(grant),"open_truss_3d");
    mutate(h);
    await assert.rejects(pending.confirm(),/blank_required|context_changed/);
    await assert.rejects(h.start(grant),/blank_required|context_changed/);
    assert.deepEqual(h.sent,[]);
  }
  const h=create(true);
  await assert.rejects(h.start({actions:["view_front"],maxSteps:1}),/blank_required/);
  const session=await h.start(grant);
  h.ignore();
  await assert.rejects(choose(session,"open_truss_3d").confirm(),/unconfirmed/);
  assert.throws(session.open,/context_changed/);
  assert.throws(session.observe,/context_changed/);
  assert.deepEqual(h.sent,["nav/setStudyKind"]);
});

test("3D: empty and over-limit groups are not offered or silently truncated; other controls remain reachable",async()=>{
  const h=create();
  h.editor.model.nodes=Array.from({length:300},(_,i)=>node(i+1));
  const s=await h.start({actions:atoms,maxSteps:2});
  const v=s.open(), facts=JSON.parse(v.controls.receipt.read().value);
  assert.equal(facts.loadsOverLimit,true);
  assert.equal(facts.loads,undefined);
  assert.equal(facts.supports,0);
  assert.deepEqual(Object.keys(v.card().options),["view_front","view_right","view_top","view_iso","reset"]);
  await advance(s,"view_iso");
  assert.deepEqual(h.sent,["viewport/set3dView"]);
  const blocked=await h.start({actions:["select_loads","select_supports","focus"],maxSteps:2});
  assert.throws(blocked.open,/unreachable/);
});

const snapshotOnly={actions:["prepare_headless"],maxSteps:1} as const;

test("3D: explicit one-shot study handoff resolves materials without exporting the editor to Lese",async()=>{
  const h=create();
  assert.equal("takeStudy" in (await h.start({actions:["view_iso"],maxSteps:1})),false);
  const model=h.editor.model;
  Object.assign(model,{secret:"host-only",materials:[{id:"steel",name:"private",youngs_modulus:200e9}]});
  Object.assign(model.elements[0],{material_id:"steel",note:"host-only"});
  Object.assign(model.nodes[1],{style:"host-only"});
  const s=await h.start(snapshotOnly);
  const draft=choose(s,"prepare_headless");
  const reply=await draft.confirm();
  assert.throws(()=>s.takeStudy!(reply),/receipt/);
  assert.equal(s.observe().receipt.read().value,reply);
  assert.doesNotMatch(reply,/host-only|private|steel|youngs_modulus|load_z/);
  assert.equal(JSON.parse(reply).nodes,2);
  assert.equal(JSON.parse(reply).members,1);
  assert.throws(()=>s.takeStudy!(draft.text),/receipt/);
  const request=s.takeStudy!(reply);
  assert.deepEqual(request,{solve_kind:"truss_3d",payload:{nodes:[node(0),node(1)],
    elements:[{id:"bar",node_i:0,node_j:1,area:0.001,youngs_modulus:200e9}]}});
  assert.throws(()=>s.takeStudy!(reply),/context_changed/);
  model.nodes[1].load_z=-5;
  assert.equal(request.payload.nodes[1].load_z,-1);
  assert.deepEqual(h.sent,[]);
});

test("3D: handoff cannot outlive an edit, a project binding or manual takeover",async()=>{
  for (const mutate of [
    (h:ReturnType<typeof create>)=>h.take(),
    (h:ReturnType<typeof create>)=>{h.state.selectedProjectId="another";},
    (h:ReturnType<typeof create>)=>{h.editor.model.nodes[1].load_z=-5;},
    (h:ReturnType<typeof create>)=>{h.editor.model.elements[0].area=1;},
  ]) {
    const h=create(),s=await h.start(snapshotOnly);
    await advance(s,"prepare_headless");
    const reply=s.observe().receipt.read().value;
    mutate(h);
    assert.throws(()=>s.takeStudy!(reply),/context_changed/);
    assert.deepEqual(h.sent,[]);
  }
  const h=create();
  h.editor.model.project_id="attached";
  const s=await h.start(snapshotOnly);
  assert.throws(s.open,/unreachable/);
});

test("3D: invalid or unresolved inputs cannot yield a headless request",async()=>{
  for (const patch of [
    {material_id:"missing"},{node_i:1},{node_j:2},{area:-1},{youngs_modulus:NaN},
    {id:" "},{material_id:"missing-modulus"},
  ]) {
    const h=create();
    Object.assign(h.editor.model.elements[0],patch);
    if (patch.material_id==="missing-modulus") Object.assign(h.editor.model,{materials:[{id:patch.material_id}]});
    const s=await h.start(snapshotOnly);
    await assert.rejects(choose(s,"prepare_headless").confirm(),/invalid_study_input/);
    assert.throws(s.observe,/context_changed/);
    assert.deepEqual(h.sent,[]);
  }
});

test("3D: losing authority at the read-only preflight cannot dispatch a delayed selection",async()=>{
  const h=create();
  const s=await h.start({actions:["select_loads"],maxSteps:1});
  const result=choose(s,"select_loads").confirm();
  h.take();
  await assert.rejects(result,/context_changed/);
  assert.deepEqual(h.sent,["state/inspectModelBatch"]);
  assert.throws(s.observe,/context_changed/);
});
