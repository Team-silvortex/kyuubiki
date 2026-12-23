import test from "node:test";
import assert from "node:assert/strict";
import { caseApplyVisit } from "../../src/lib/scripting/leselang-case-apply.ts";
import { claimCaseUndo } from "../../src/lib/workbench/case-undo-guard.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { createCaseSeries } from "../../src/lib/workbench/load-case-series.ts";
import { editLoadCases, loadCases } from "../../src/lib/workbench/load-cases.ts";
import { workingLoad } from "../../src/lib/workbench/working-load.ts";

const click = { signal:new AbortController().signal, commit:<T>(action:()=>T)=>action() };
const identity = { projectId:"project", modelId:"m", versionId:"v" };
const beam = {
  nodes: [0,1].map(x=>({ id:"n"+x, x, fix_y: !x, fix_rz: !x, load_y: -2*x, moment_z: x*0.5 })),
  elements: [{id:"b",node_i:0,node_j:1,youngs_modulus:210e9,material_id:"a",
    section_modulus:1e-4, moment_of_inertia:1e-6, distributed_load_y:-1}],
  materials:[{id:"a",name:"A",youngs_modulus:69e9},{id:"b",name:"Unused",youngs_modulus:200e9}],
};

function model() { return editLoadCases("beam_1d",structuredClone(beam),{op:"sweep",name:"Test",factors:[-1,0,1]}); }
test("viewport identifies one exact working load, including signed moments and member loads",()=>{
  const base=model();
  const entries=loadCases(base);
  const describe=(m:typeof base)=>workingLoad(m,entries);
  assert.deepEqual(describe(base),{name:"Test ×1",details:"n1 · Fy -2 N · Mz 0.5 N·m · b · qy -1 N/m"});
  const reversed=editLoadCases("beam_1d",base,{op:"apply",name:"Test ×-1"});
  assert.deepEqual(describe(reversed),{name:"Test ×-1",details:"n1 · Fy 2 N · Mz -0.5 N·m · b · qy 1 N/m"});
  const zero=editLoadCases("beam_1d",base,{op:"apply",name:"Test ×0"});
  assert.deepEqual(describe(zero),{name:"Test ×0",details:"0 N"});
  assert.equal(workingLoad(base,[]),null);
  assert.equal(workingLoad(base,[...entries,{...entries[2],name:"Alias"}]),null);
  assert.equal(workingLoad(base,[{...entries[2],missing:1}]),null);
});

test("viewport never attributes manual edits or invalid unloaded rows to a prior case",()=>{
  for(const edit of [
    (m:typeof beam)=>m.nodes[0].fix_rz=false,
    (m:typeof beam)=>m.nodes[1].moment_z=0.50000001,
    (m:typeof beam)=>m.nodes[1].load_y=0,
    (m:typeof beam)=>m.elements[0].distributed_load_y=0,
    (m:typeof beam)=>m.elements[0].id="new",
    (m:typeof beam)=>m.nodes.push({id:"n2",x:2,load_y:NaN,fix_y:false,fix_rz:false,moment_z:0}),
    (m:typeof beam)=>m.elements.push({...m.elements[0],id:"b2",distributed_load_y:NaN}),
  ]) {
    const m=model();
    edit(m);
    assert.equal(workingLoad(m,loadCases(m)),null);
  }
});

function worker(factor:number) {
  return {
    nodes:beam.nodes.map(node=>({...node,load_y:node.load_y*factor,moment_z:node.moment_z*factor})),
    elements:[{id:"b",node_i:0,node_j:1,youngs_modulus:69e9,section_modulus:1e-4,
      moment_of_inertia:1e-6,distributed_load_y:-factor}],
  };
}
function trial(fault = "") {
  const projectContext = createWorkbenchProjectContext(identity);
  let current = model(), live = true, history: unknown[] = [];
  const original = current;
  let onInspect: (()=>void)|undefined;
  let series = createCaseSeries("beam_1d",current);
  series.attach();
  const calls: string[] = [];
  const host = {
    surface:"workbench" as const,
    state:()=>({selectedProjectId:"project",selectedModelId:"m",selectedVersionId:"v",activeMaterial:"custom",
      studyKind:series.kind,frontendRuntimeMode:"orchestrated_gui",loadCaseBatch:series.summary(),jobStatus:null,hasResult:false}),
    async invoke(action:string, p:Record<string,unknown>) {
      calls.push(action);
      series.assertScope(p);
      if (action==="history/undo") {
        if(fault==="interleave") live=false;
        if(fault==="alien") history=[...history,"human"];
        claimCaseUndo(series,p.caseUndoId);
        assert.throws(()=>claimCaseUndo(series,p.caseUndoId),/expired/);
        projectContext.begin();
        history=history.slice(0,-1);
        current=fault==="mismatch" ? model() : original;
        series=createCaseSeries("beam_1d",current);
        series.attach();
        if(fault==="dropped") throw Error("network");
        return {ok:true};
      }
      if(action==="state/listLoadCases" && calls.includes("history/undo")) onInspect?.();
      if (action === "state/listLoadCases") return {
        progress:series.getSnapshot(),cases:series.entries.map(e=>({name:e.name,missing:0,count:e.conditions.length,
          loadedMembers:fault === "omit" ? 0:e.member_loads?.length})),
      };
      assert.equal(action,"state/applyLoadCase");
      assert.deepEqual(p,{name:p.name,contextId:series.summary().contextId,runId:null});
      const next = editLoadCases("beam_1d",current,{op:"apply",name:String(p.name)});
      if (current === next) return {changed:false};
      current=next;
      series=createCaseSeries("beam_1d",current);
      series.attach();
      history=[...history,{snapshot:{savedModelContext:identity,studyKind:series.kind,activeMaterial:"custom",
        beamModel:fault==="foreign" ? model() : original}}];
      if (fault === "lost") throw Error("lost");
      if (fault === "drift") current.nodes[1].moment_z+=1;
      if (fault === "manual") live=false;
      return {changed:fault !== "wrong"};
    },
  };
  const grant = { ...identity, contextId:series.summary().contextId,names:["Test ×0","Test ×-1","Test ×1"] };
  const editor = ()=>({series,history,projectContext});
  const open = () => caseApplyVisit(host,editor,grant,()=>live);
  return {open,calls,grant,editor,manual(){live=false;},current:()=>current,original,
    reviseHistory() { history=[...history,"operator"]; },
    watch(check:()=>void){onInspect=check;}};
}

function propose(v:ReturnType<typeof caseApplyVisit>,key="load_2") {
  v.controls[key].click!(click);
  return v.controls.receipt.read().value;
}

test("Staging exposes no project names, resolves the assigned material and verifies the complete changed input",async()=>{
  const f=trial(),v=f.open();
  assert.deepEqual(Object.keys(v.controls).sort(),["load_1","load_2","load_3","receipt"]);
  const raw=propose(v);
  assert.doesNotMatch(raw,/Test|project|version/);
  assert.equal(v.controls.load_1.read().enabled,false);
  assert.throws(()=>propose(v),/consumed/);
  assert.throws(()=>v.observe(),/unconfirmed/);
  await assert.rejects(v.confirm("other",worker(-1)),/receipt/);
  for(const part of ["force","support","section","material","member","torque"]) {
    const input=worker(-1);
    if(part==="force") input.nodes[1].load_y=3;
    if(part==="support") input.nodes[0].fix_y=false;
    if(part==="section") input.elements[0].section_modulus=2e-4;
    if(part==="material") input.elements[0].youngs_modulus=210e9;
    if(part==="member") input.elements[0].distributed_load_y=0;
    if(part==="torque") input.nodes[1].moment_z=0;
    await assert.rejects(v.confirm(raw,input),/job_input/);
  }
  assert.deepEqual(f.calls,[]);
  f.current().materials[1].youngs_modulus=11e9;
  const ok=await v.confirm(raw,worker(-1));
  assert.equal(JSON.parse(ok).choice,"load_2");
  assert.equal(f.current().elements[0].distributed_load_y,1);
  assert.equal(f.current().elements[0].material_id,"a");
  assert.equal(f.current().nodes[1].moment_z,-0.5);
  assert.deepEqual(f.calls,["state/applyLoadCase","state/listLoadCases"]);
  const read=v.observe().receipt;
  assert.equal(read.read().value,ok);
  await assert.rejects(v.confirm(raw,worker(-1)),/closed/);
  f.editor().projectContext.begin();
  assert.throws(()=>read.read(),/expired/);
});

test("Working input already active is a no-op; a zero-load choice clears loads but retains restraints",async()=>{
  for(const [name,factor] of [["load_3",1],["load_1",0]] as const) {
    const f=trial(),v=f.open();
    const r=await v.confirm(propose(v,name),worker(factor));
    assert.equal(JSON.parse(r).phase,factor===1?"unchanged":"applied");
    assert.equal(f.editor().history.length,factor===1?0:1);
    assert.equal(f.current().nodes[0].fix_rz,true);
    assert.equal(f.current().nodes[1].load_y,-2*factor||0);
    assert.equal(f.current().elements[0].distributed_load_y,-factor||0);
  }
});

async function staged(fault="") {
  const f=trial(fault), v=f.open();
  const proof=await v.confirm(propose(v),worker(-1));
  assert.throws(()=>v.grantRestore(proof),/restore/);
  assert.equal(v.observe().receipt.read().value,proof);
  assert.throws(()=>v.grantRestore("other"),/restore/);
  return {f,v,proof};
}

test("A separate restore grant consumes only the just-observed case change; there is no generic history control",async()=>{
  const {f,v,proof}=await staged();
  const u=v.grantRestore(proof);
  assert.throws(()=>v.grantRestore(proof),/restore/);
  assert.deepEqual(Object.keys(u.controls).sort(),["receipt","restore_load"]);
  u.controls.restore_load.click!(click);
  const raw=u.controls.receipt.read().value;
  await assert.rejects(u.confirm(proof),/receipt/);
  let checked=false;
  f.watch(()=>{ checked=true; assert.throws(()=>u.observe(),/unconfirmed/); });
  const restored=await u.confirm(raw);
  assert.ok(checked);
  assert.equal(JSON.parse(restored).phase,"restored");
  assert.equal(u.observe().receipt.read().value,restored);
  assert.equal(f.current(),f.original);
  assert.throws(()=>v.observe(),/expired/);
  await assert.rejects(u.confirm(raw),/receipt/);
  assert.deepEqual(f.calls,["state/applyLoadCase","state/listLoadCases","history/undo","state/listLoadCases"]);
  f.manual();
  assert.throws(()=>u.observe(),/expired/);
});

test("A newer edit consumes the old proposal without an undo or an ambiguous outcome",async()=>{
  const {f,v,proof}=await staged("");
  const u=v.grantRestore(proof);
  u.controls.restore_load.click!(click);
  const raw=u.controls.receipt.read().value;
  f.reviseHistory();
  await assert.rejects(u.confirm(raw),/case_undo:edit_changed/);
  await assert.rejects(u.confirm(raw),/case_undo:receipt/);
  assert.ok(!f.calls.includes("history/undo"));
  assert.equal(f.editor().history.at(-1),"operator");
  assert.throws(()=>u.observe(),/unconfirmed/);
});

test("Restore refuses a stale history, no-op, or takeover even during async dispatch",async()=>{
  const {v,proof}=await staged("foreign");
  assert.throws(()=>v.grantRestore(proof),/checkpoint/);
  const f=trial(), unchanged=f.open();
  const already=await unchanged.confirm(propose(unchanged,"load_3"),worker(1));
  unchanged.observe().receipt.read();
  assert.throws(()=>unchanged.grantRestore(already),/restore/);
  for(const fault of ["interleave","alien","dropped","mismatch"]) {
    const {f,v,proof}=await staged(fault);
    const u=v.grantRestore(proof);
    u.controls.restore_load.click!(click);
    const raw=u.controls.receipt.read().value;
    const interrupted=fault==="interleave" || fault==="alien";
    const reason=fault==="alien" ? /case_undo:edit_changed/ :
      interrupted ? /case_undo:expired/ : /case_undo:unconfirmed_check_editor/;
    await assert.rejects(u.confirm(raw),reason);
    if(interrupted) assert.equal(f.current().nodes[1].load_y,2);
    assert.throws(()=>u.observe(),/unconfirmed/);
    await assert.rejects(u.confirm(raw),/receipt/);
    assert.equal(f.calls.filter(c=>c==="history/undo").length,1);
  }
});

test("An unknown case, stale editor, takeover or mismatched material link is refused before staging",async()=>{
  const f=trial(),v=f.open(),raw=propose(v);
  f.grant.names.push("Test ×0");
  assert.throws(f.open,/grant/);
  f.grant.names=["other"];
  assert.throws(f.open,/unknown_case/);
  f.current().materials[0].youngs_modulus=80e9;
  await assert.rejects(v.confirm(raw,worker(-1)),/job_input/);
  f.manual();
  await assert.rejects(v.confirm(raw,worker(-1)),/expired/);
  assert.deepEqual(f.calls,[]);
});

test("Lost acknowledgment, manual takeover, incomplete case list and changed moment all require inspection",async()=>{
  for(const fault of ["lost","manual","wrong","omit","drift"]) {
    const f=trial(fault),v=f.open(),raw=propose(v);
    await assert.rejects(v.confirm(raw,worker(-1)),/unconfirmed_check_editor/);
    await assert.rejects(v.confirm(raw,worker(-1)),/closed/);
    assert.throws(()=>v.observe(),/unconfirmed/);
    assert.equal(f.calls.filter(c=>c==="state/applyLoadCase").length,1);
  }
});
