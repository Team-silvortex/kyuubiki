import { test } from "node:test";
import assert from "node:assert/strict";
import { standStudy,type StandEditor } from "../../src/lib/scripting/leselang-stand.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { standInput } from "../../src/lib/models/stand-study.ts";
import { trussProof } from "../../src/lib/models/truss-study-proof.ts";
import { checkLegs,reviseLegs,checkStandBrief,instrumentStand,type StandTrial } from "../../../desktop-shared/src/stand-mission.ts";
import type { ActionContext } from "../../../desktop-shared/src/lese-bridge.ts";

const commit:ActionContext={signal:new AbortController().signal,commit:f=>f()};
const brief=instrumentStand();

test("stand: the host fixes the problem, rejects excess work and invalid inventory",()=>{
  const b=checkStandBrief(brief);
  for(const changes of [
    {loadsN:[]},{loadsN:[[0,0,0]]},{loadsN:[[1,0,1],[1,0,1]]},{loadsN:[[1,NaN,2]]},
    {stockMm2:[0,1]},{stockMm2:[5,5]},{stockMm2:[10,8]},{stockMm2:Array(3)},
    {designs:500},{modulusGPa:0},{heightMm:Infinity},{approve:true},{limitMm:-1},
  ]) assert.throws(()=>checkStandBrief({...b,...changes} as typeof brief),/grant/);
  b.loadsN[0][2]=0;
  assert.equal(brief.loadsN[0][2],-180);
});

test("stand: a decision is a distinct, available, stable socket assignment, not arbitrary geometry",()=>{
  const prior:StandTrial[]=[{areas:[8,12,16,20],proofs:brief.loadsN.map((_,i)=>({
    projectId:"p",modelId:"m",jobId:"j"+i,workerId:"test",version:i+1,versionId:"v"+i,
    maxMm:0.01,peakMPa:3,stressesMPa:[1,2,3,2],criticalBar:2,energyJ:0.001,
  }))}];
  assert.match((checkLegs('"[8,12,16,0]"',brief,[]) as {issue:string}).issue,/Double-encoded/);
  assert.match((reviseLegs('"[[1,8]]"',brief,prior) as {issue:string}).issue,/Double-encoded/);
  for(const text of ["[8,0,0,8]","[10,12,16,8]","[08,12,16,8]","[]","[8,12,16,20]","[8,12,16,4e1]"])
    assert.ok("issue" in checkLegs(text,brief,prior));
  for(const text of ["[8,12,16,20]","[[1,12]]","[[1,0],[0,0]]","[[1,0],[1,20]]","[[5,8]]",'[[2,"8"]]'])
    assert.ok("issue" in reviseLegs(text,brief,prior));
  assert.deepEqual(reviseLegs("[[2,0],[1,16]]",brief,prior),{areas:[8,16,0,20]});
  assert.match((reviseLegs("[2,12]",brief,prior) as {issue:string}).issue,/double brackets/);
  assert.deepEqual(reviseLegs("[[2,12]]",brief,prior),{areas:[8,12,12,20]});
  const failed:StandTrial={areas:[8,12,0,20],proofs:prior[0].proofs.map(p=>({...p,maxMm:0.5,stressesMPa:[1,2,3]}))};
  assert.deepEqual(reviseLegs("[[1,16]]",brief,[...prior,failed]),{areas:[8,16,16,20]});
  const input=standInput(brief,[8,16,0,20],1);
  assert.deepEqual(input.nodes.map(n=>n.id),["T","P0","P1","P3"]);
  assert.deepEqual(input.nodes.map(n=>n.load_y),[-30,0,0,0]);
  assert.equal(input.elements[2].node_i,3);
  assert.deepEqual(prior[0].areas,[8,12,16,20]);
});

function setup() {
  const context=createWorkbenchProjectContext({projectId:null,modelId:null,versionId:null});
  const e:StandEditor={context,pristine:true,model:{nodes:[],elements:[]},job:null,result:null,history:[]};
  let kind="axial_bar_1d",active=true,rev="v",bad=false,takeOnSave=false;
  const actions:string[]=[];
  const host={
    surface:"workbench" as const,
    state() {
      const s=context.current();
      return {studyKind:kind,selectedProjectId:s.projectId,selectedModelId:s.modelId,selectedVersionId:s.versionId,
        memberDraftNodeIndices:[],projectCatalogLoaded:true,frontendRuntimeMode:"orchestrated_gui"};
    },
    async invoke(action:string,payload:unknown) {
      actions.push(action);
      if(action==="project/create") {
        context.update({projectId:"p",modelId:null,versionId:null});
        return {ok:true,projectId:"p"};
      }
      if(action==="state/replaceTruss3dModel") {
        kind="truss_3d";
        e.history=[1];
        e.model=payload as StandEditor["model"];
      }
      if(action==="model/save") {
        context.update({projectId:"p",modelId:"m",versionId:"v"});
        if(takeOnSave) active=false;
        return {ok:true,modelId:"m"};
      }
      if(action==="job/run") throw Error("receipt_lost");
      return {ok:true};
    },
  };
  const reads={
    async readModel() {return {model:{project_id:"p",model_id:"m",kind,latest_version_id:rev}};},
    async readVersion(){
      const payload=structuredClone(e.model);
      if (bad) payload.nodes[0].load_z++;
      return {version:{project_id:"p",model_id:"m",version_id:"v",version_number:1,kind,payload}};
    },
  } as unknown as Parameters<typeof standStudy>[2];
  const s=standStudy(host,eGetter,reads,()=>active,brief);
  function eGetter(){return e;}
  function propose(name:string,areas?:string) {
    const visit=s.open();
    if (areas) visit.controls.sections_mm2.setText!(areas,commit);
    visit.controls[name].click!(commit);
    const value=visit.controls.receipt.read().value;
    return {value,confirm:()=>visit.confirm(value)};
  }
  async function prepare() {
    await propose("propose_stand","[8,12,16,20]").confirm();
    await propose("create_project").confirm();
    await propose("assemble_stand").confirm();
  }
  return {s,e,actions,propose,prepare,take:()=>{active=false;},move:()=>{rev="v2";},
    drift:()=>{bad=true;},interrupt:()=>{takeOnSave=true;}};
}

test("stand: no proposal alone edits anything; an old draft cannot authorize a new visit",async()=>{
  const h=setup();
  const a=h.propose("propose_stand","[8,12,16,20]");
  const b=h.propose("propose_stand","[8,12,16,20]");
  await assert.rejects(a.confirm(),/expired/);
  await b.confirm();
  assert.deepEqual(h.actions,[]);
  const c=h.propose("create_project");
  h.take();
  await assert.rejects(c.confirm(),/context_changed/);
  assert.deepEqual(h.actions,[]);
});

test("stand: an in-place edit cannot also mutate the reference mesh of a pending action",async()=>{
  for (const stage of ["save","solve"]) {
    const h=setup();
    await h.prepare();
    if (stage==="solve") await h.propose("save_model").confirm();
    const action=h.propose(stage==="solve"?"run_solver":"save_model");
    const prior=h.actions.slice();
    h.e.model.nodes[0].load_z=-400;
    await assert.rejects(action.confirm(),/context_changed/);
    assert.deepEqual(h.actions,prior);
    assert.equal(h.e.model.nodes[0].load_z,-400);
  }
});

test("stand: no job on save drift, version race or loss of binding",async()=>{
  for (const issue of ["drift","move","interrupt"] as const) {
    const h=setup();
    await h.prepare();
    if (issue==="interrupt") h.interrupt();
    const save=h.propose("save_model");
    if (issue==="interrupt") await assert.rejects(save.confirm(),/context_changed/);
    else {
      await save.confirm();
      h[issue]();
      await assert.rejects(h.propose("run_solver").confirm(),/save_mismatch|superseded/);
    }
    assert.equal(h.s.status().pending,issue==="interrupt"?"save":null);
    assert.equal(h.actions.includes("job/run"),false);
    assert.equal(h.s.status().closed,true);
  }
});

test("stand: orphaned solve stays pending for reconciliation and never self-resubmits",async()=>{
  const h=setup();
  await h.prepare();
  await h.propose("save_model").confirm();
  const run=h.propose("run_solver");
  await assert.rejects(run.confirm(),/receipt_lost/);
  assert.equal(h.s.status().pending,"solve");
  assert.equal(h.s.status().completed,0);
  assert.throws(h.s.open,/context_changed/);
  await assert.rejects(run.confirm(),/context_changed/);
  assert.equal(h.actions.filter(a=>a==="job/run").length,1);
});

test("stand: a forged Z coordinate, displacement, restraint or force is not a verified response",()=>{
  const input=standInput(brief,[16,16,16,16],0);
  const force=-180/(4*0.8);
  const stress=force/16e-6;
  const strain=stress/69e9;
  const dz=strain*0.25/0.8;
  const result={
    input:structuredClone(input),max_displacement:-dz,max_stress:-stress,total_strain_energy:-90*dz,
    nodes:input.nodes.map(({id,x,y,z},index)=>({id,x,y,z,index,ux:0,uy:0,uz:index===0?dz:0})),
    elements:input.elements.map(({id,node_i,node_j},index)=>({id,node_i,node_j,index,length:0.25,stress,strain,axial_force:force})),
  };
  const ids={projectId:"p",modelId:"m",versionId:"v",jobId:"j",version:1};
  const job={project_id:"p",model_version_id:"v",job_id:"j",worker_id:"w",status:"completed" as const,progress:1};
  assert.equal(trussProof(ids,input,{job,result}).peakMPa,3.515625);
  for (const modify of [
    (v:typeof result)=>{v.nodes[1].uz=1e-6;},
    (v:typeof result)=>{v.nodes[0].z=0;},
    (v:typeof result)=>{v.input.nodes[0].fix_z=true;},
    (v:typeof result)=>{v.input.nodes[0].load_z=-181;},
    (v:typeof result)=>{v.nodes[0].uz=-dz;},
    (v:typeof result)=>{v.nodes[0].uz=NaN;},
  ]) {
    const v=structuredClone(result);
    modify(v);
    assert.throws(()=>trussProof(ids,input,{job,result:v}),/readback_mismatch/);
  }
});
