import assert from "node:assert/strict";
import {test} from "node:test";
import {fieldStudy} from "../../src/lib/scripting/leselang-field-study.ts";
import type {FieldReads} from "../../src/lib/scripting/field-study-proof";
import type {ProjectionWorkspace} from "../../src/lib/scripting/leselang-projection";
import {createWorkbenchProjectContext} from "../../src/lib/workbench/project-context.ts";

const grant={goal:"free_potential",maxJobs:3} as const;
const commit={commit(fn:()=>void){fn();}};
function setup() {
  let active=true, latest="v", lost="";
  const context=createWorkbenchProjectContext({projectId:null,modelId:null,versionId:null});
  const mesh={nodes:[true,true,false].map((fixed,i)=>({id:"n"+i,fix_potential:fixed,potential:0,charge_density:0})),
    elements:[{id:"e",permittivity:2}]};
  const workspace:ProjectionWorkspace={history:[],activeMaterial:"210",job:null,result:null,
    projectContext:context,planeModel:{},heatPlaneModel:{},starter:{pristine:true,choices:{triangle:mesh,quad:mesh}}};
  const state={studyKind:"axial_bar_1d",frontendRuntimeMode:"orchestrated_gui",projectCatalogLoaded:true,
    selectedProjectId:null as string|null,selectedModelId:null as string|null,selectedVersionId:null as string|null,
    hasResult:false,jobStatus:null as string|null};
  const calls:string[]=[];
  const job={job_id:"j",status:"completed" as const,progress:1,worker_id:"agent",model_version_id:"v",project_id:"p"};
  const result={input:mesh,max_electric_field:1};
  const ref={project_id:"p",model_id:"m",kind:"electrostatic_plane_triangle_2d"};
  const reads={
    readModel:async()=>({model:{...ref,latest_version_id:latest}}),
    readVersion:async()=>({version:{...ref,version_id:"v",version_number:1,payload:mesh}}),
    readJob:async()=>({job,result}),
  } as unknown as FieldReads;
  const host={surface:"workbench" as const,state:()=>({...state}),async invoke(id:string){
    calls.push(id);
    if (id==="nav/setStudyKind") {
      state.studyKind=ref.kind;
      workspace.planeModel=mesh;
      workspace.history=[{}];
      workspace.starter!.pristine=false;
      return {ok:true,studyKind:ref.kind};
    }
    if (id===lost) throw Error("lost reply");
    if (id==="project/create") {
      context.update({projectId:"p",modelId:null,versionId:null});
      state.selectedProjectId="p";
      return {ok:true,projectId:"p"};
    }
    if (id==="state/projectElectrostaticToHeat") {
      context.update({projectId:"p",modelId:null,versionId:null});
      Object.assign(state,{selectedModelId:null,selectedVersionId:null,studyKind:"heat_plane_triangle_2d",
        hasResult:false,jobStatus:null});
      Object.assign(workspace,{heatPlaneModel:{nodes:[{}]},history:[{}],job:null,result:null});
      return {ok:true,studyKind:state.studyKind};
    }
    if (id==="model/save") {
      context.update({projectId:"p",modelId:"m",versionId:"v"});
      Object.assign(state,{selectedModelId:"m",selectedVersionId:"v"});
      return {ok:true,modelId:"m"};
    }
    assert.equal(id,"job/run");
    Object.assign(state,{jobStatus:"completed",hasResult:true});
    Object.assign(workspace,{job,result});
    return {ok:true,jobId:"j",completion:"terminal",status:"completed"};
  }};
  const notices:(string|null)[]=[];
  const session=fieldStudy(host,()=>workspace,reads,()=>active,grant,{
    pending:value=>notices.push(value),
  });
  const prepare=(action:string)=>{
    const v=session.open();
    const controls=v.controls as unknown as Record<string,{click(ctx:typeof commit):void;read():{value:string}}>;
    controls[action].click(commit);
    const value=(controls.receipt ?? controls.projection_report).read().value;
    return ()=>v.confirm(value);
  };
  return {session,prepare,calls,workspace,context,notices,
    advance(){latest="v2";},take(){active=false;},lose(action:string){lost=action;}};
}

test("a missing receipt after dispatch stops that session, without inventing a result or replaying the write",async()=>{
  for (const [button,command,write] of [
    ["create_project","project/create","project"],["save_model","model/save","save"],["run_solver","job/run","solve"],
  ]) {
    const h=setup();
    h.lose(command);
    await h.prepare("choose_triangle")();
    if (button!=="create_project") await h.prepare("create_project")();
    if (button==="run_solver") await h.prepare("save_model")();
    const confirm=h.prepare(button);
    await assert.rejects(confirm(),/lost reply/);
    assert.deepEqual(h.session.status(),{step:write,pending:write,closed:true,completed:0});
    assert.equal(h.notices.at(-1),write);
    await assert.rejects(confirm(),/expired/);
    assert.throws(h.session.open,/context_changed/);
    assert.throws(h.session.results,/context_changed/);
    assert.equal(h.calls.filter(id=>id===command).length,1);
  }
});

test("an advanced upstream field blocks a derived draft save after the projection cleared the source selection",async()=>{
  const h=setup();
  for (const key of ["choose_triangle","create_project","save_model","run_solver","prepare_projection"])
    await h.prepare(key)();
  assert.equal(h.session.status().step,"save");
  h.advance();
  await assert.rejects(h.prepare("save_model")(),/superseded/);
  assert.deepEqual(h.notices,["project",null,"save",null,"solve",null]);
  assert.equal(h.session.status().pending,null);
  assert.equal(h.calls.filter(id=>id==="model/save").length,1);
  assert.equal(h.calls.filter(id=>id==="job/run").length,1);
});

test("only one commit, even when confirmation is delivered twice before the job is visible",async()=>{
  const h=setup();
  for (const key of ["choose_triangle","create_project","save_model"]) await h.prepare(key)();
  const prior=h.session.observe();
  const confirm=h.prepare("run_solver");
  const pending=confirm();
  await assert.rejects(confirm(),/expired/);
  assert.equal(JSON.parse(await pending).reading.peak,1);
  assert.throws(()=>prior.receipt.read(),/unconfirmed/);
  assert.equal(h.calls.filter(id=>id==="job/run").length,1);
  assert.equal(h.session.status().completed,1);
  assert.throws(h.session.results,/incomplete/);
});

test("unconfirmed solve requests cannot outlive human takeover, an open intent, or a superseded save",async()=>{
  for (const interrupt of [
    (h:ReturnType<typeof setup>)=>h.take(),
    (h:ReturnType<typeof setup>)=>h.advance(),
    (h:ReturnType<typeof setup>)=>h.context.beginOpen("version","v").finish(),
    (h:ReturnType<typeof setup>)=>{h.workspace.planeModel={manual:true};},
  ]) {
    const h=setup();
    for (const key of ["choose_triangle","create_project","save_model"]) await h.prepare(key)();
    const confirm=h.prepare("run_solver");
    interrupt(h);
    await assert.rejects(confirm(),/expired|superseded/);
    assert.deepEqual(h.notices,["project",null,"save",null]);
    assert.equal(h.session.status().pending,null);
    assert.ok(!h.calls.includes("job/run"));
  }
});
