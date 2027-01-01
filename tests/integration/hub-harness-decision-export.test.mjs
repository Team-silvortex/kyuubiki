import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { harnessDocument } from "../../apps/hub-gui/ui/hub-harness-report.js";
import { checkpointPrograms, dataProgram } from "../../apps/hub-gui/ui/shared/harness-checkpoint.js";
import { observeComparison, verifyComparison, verifyOrdinaryCalls } from "./hub-harness-comparison.shared.mjs";

const claim="12345678-1234-4234-9234-123456789abc";
const digest=files=>createHash("sha256").update(JSON.stringify(files)).digest("hex");
const ledger=n=>Array.from({length:n},(_,i)=>({round:i+1,ms:10+i,status:200,
  ...(i!==1 && {tokens:{input:20+i,output:10}})}));

// In-memory records, not solver results. The expected public rows and visible
// text are independent of the renderer. No program execution or project access.
function fixture({split=5,priorAttempts=11,zh=false,amended=false,tokens=true,ordinary=false,firstModel="first"}={}) {
  const trials=Array.from({length:6},(_,i)=>{
    const trial=i+1;
    return {trial,base:0,projectId:"p",jobId:"j"+trial,modelId:"m"+trial,versionId:"v"+trial,
      workerId:"rust-agent-rpc@fixture",input:{tool:"solve_truss_3d",
        nodes:[[0,1,0,true,true,true,0,0,0],[1,0,0,true,true,true,0,0,0],[0,0,0,false,false,true,0,-trial,0]],
        members:[[0,2,1,100],[1,2,1,100]]},
      metrics:{max_displacement:trial/1000,max_stress:1e6},readings:[[0,0,0],[0,0,0],[0,-trial/1000,0]]};
  });
  const rows=trials.map(t=>({
    job:{project_id:"p",job_id:t.jobId,worker_id:t.workerId,model_version_id:t.versionId,status:"completed"},
    version:{project_id:"p",version_id:t.versionId,model_id:t.modelId,kind:"truss_3d"},
  })).reverse();
  const history=trials.map(t=>({...t,label:"private",inspect:["view_iso"],inspected:["view_iso"]}));
  const original={goal:"Peak displacement ≤ 5 mm. Run at least 6 trials.",model:firstModel,
    usage:ledger(split),history:history.slice(0,3)};
  const files=checkpointPrograms(original,{activate:"a",observe:"b"},["1","2","3"]);
  const change={metric:"max_displacement",unit:"mm",limit:5,next:4};
  files.push(dataProgram("Study-resumed.lese",{claim:"a"+claim.slice(1),after:3,...(amended && {digest:digest(files),change})}),
    {name:"Study-next-activate.lese",source:"c"},{name:"Study-next-observe.lese",source:"d"});
  for (const row of history.slice(3)) files.push({name:"Study-trial-"+row.trial+".lese",source:"opaque "+row.trial},
    dataProgram("Study-receipt-"+row.trial+".lese",row));
  assert.equal(files.length,15);
  const recovery={digest:digest(files),priorAttempts,ceiling:priorAttempts+1,model:"final-v2"};
  const call={round:priorAttempts+1,ms:29,status:201,...(tokens && {tokens:{input:80,output:12}})};
  if (!ordinary) files.push(dataProgram("Study-decision.lese",{claim,...recovery}));
  files.push({name:"Study-finish.lese",source:"opaque finish"},
    dataProgram("Study-completed.lese",{selection:1,count:6,...(!ordinary && {call})}));
  const observe=()=>{
    const scripts=files.map(({name,source},i)=>({guid:"g"+i,source,name}));
    const bindings=scripts.map(s=>({script_guid:s.guid,model_id:null}));
    return observeComparison("p",{scripts,bindings},rows);
  };

  const limit=amended?4:5, read=ordinary?3:6;
  const facts=trials.map(({trial:n})=>{
    const prior=amended && n<=3;
    const origin=!amended?"":prior?(zh?" · 沿用读数":" · Reused reading"):(zh?" · 新增试算":" · New trial");
    const bound=k=>(zh?"最大位移 ":"Peak displacement ")+n+(n<=k?" ≤ ":" > ")+k+" mm";
    return ["#"+n+" · truss_3d"+origin,[
      ...(prior?[zh?"原上限":"Original limit",bound(5)]:[]),
      zh?"最大应力 1 MPa":"Peak stress 1 MPa",bound(limit),
      zh?"杆件体积 2000000000 mm³":"Member volume 2000000000 mm³",
      zh?"已确认视图：view_iso":"Confirmed views: view_iso",
    ].join(" · ")];
  });
  const gap=priorAttempts-split, total=recovery.ceiling+"/"+recovery.ceiling;
  const budget=firstModel+" × "+split+(zh?" → [缺失明细 "+gap+" 次] → final-v2 × 1 · API 总计占用 "+total+" 次":
    " → ["+gap+" calls without details] → final-v2 × 1 · API budget used "+total);
  const notes=[ordinary?"usage line":budget,zh?"工程回读 "+read+" 组 · 接续新算 "+(6-read)+" 组":
    read+" read back from project · "+(6-read)+" new solves",
    ...(amended?[zh?"最大位移 ≤ 5 → ≤ 4 mm · 已记录的对应读数按新上限重判。":
      "Peak displacement ≤ 5 → ≤ 4 mm · Applicable readings reassessed against the new limit."]:[]),
    zh?"选择条件：仅所选工况 · 至少 6 组试算":"Selection criteria: Selected load case only · At least 6 trials",
    zh?"明细列出各次输入、节点读数、版本与任务编号。":"Details include each input, nodal readings, version and job IDs."];
  const report={jobGroup:"p",selection:1,trials,...(!ordinary && {decisionRecovery:recovery}),
    modelCalls:ordinary?ledger(10):[...ledger(split),call],
    readout:{language:zh?"zh-CN":"en",title:zh?"试算记录 · 模型选择 #1":"Trial record · model selection #1",
      selectionRules:{upper:[{metric:"max_displacement",unit:"mm",limit}],allLoads:false,minLoads:1,minTrials:6},
      ...(amended && {limitChange:change}),facts,notes}};
  return {files,rows,report,observe,history,original};
}

test("five known calls, six unknown attempts, one decision: preserve the gap without a new trial",async()=>{
  for (const zh of [false,true]) for (const amended of [false,true]) {
    const {observe,report}=fixture({zh,amended});
    const proof=JSON.parse(JSON.stringify(await observe()));
    assert.deepEqual(proof.decisionRecovery,report.decisionRecovery);
    assert.deepEqual(proof.modelCalls.map(c=>c.round),[1,2,3,4,5,12]);
    assert.equal(proof.modelCalls[1].tokens,undefined);
    assert.doesNotMatch(JSON.stringify(proof),/claim|12345678-|private|opaque|source|goal/);
    assert.equal(verifyComparison(report,[proof]),"confirmed-project");
    report.readout.notes[0]="another usage description";
    assert.throws(()=>verifyComparison(report,[proof]),/visible decision budget/);
  }
});

test("the Hub decision JSON agrees with the independent project read in both languages",async()=>{
  for (const zh of [false,true]) for (const amended of [false,true]) {
    const {observe,history,original,report}=fixture({zh,amended,tokens:!amended,firstModel:"lab/initial-v3:latest"});
    const proof=await observe();
    const {decisionRecovery,readout,modelCalls}=report;
    const previous={...original,count:3,change:readout.limitChange,decisionRecovery};
    const usage=[{...modelCalls.at(-1),model:decisionRecovery.model}];
    const exported=JSON.parse(harnessDocument({history,selection:1,jobs:6,phase:"done",previous},
      usage,readout.language,["fixture"]));
    assert.equal(verifyComparison(exported,[proof]),"confirmed-project");
    assert.deepEqual(exported.modelCalls,modelCalls);
    assert.deepEqual(exported.readout.notes,readout.notes);
  }
});

for (const zh of [false,true]) {
  test((zh?"zh":"en")+" visible budget rejects false identities, counts and invented totals",async()=>{
    const {observe,report}=fixture({zh});
    const proof=JSON.parse(JSON.stringify(await observe()));
    const line=report.readout.notes[0];
    assert.equal(verifyComparison(report,[proof]),"confirmed-project");
    for (const altered of [
      line.replace("first","another"),
      line.replace("final-v2","first"),
      line.replace("× 5","× 6"),
      line.replace("6 ","5 "),
      line.replace("× 1","× 2"),
      line.replace("12/12","6/12"),
      line.replace("12/12","12/13"),
      line+" · 1.00 s · ↑ 100 ↓ 20 tokens",
      fixture({zh:!zh}).report.readout.notes[0],
    ]) {
      assert.notEqual(altered,line);
      report.readout.notes[0]=altered;
      assert.throws(()=>verifyComparison(report,[proof]),/visible decision budget/);
    }
  });
}

test("a decision needs a public first model in the checkpoint and saved observation",async()=>{
  await assert.rejects(fixture({firstModel:"not a public name"}).observe(),/first model/);
  const {report,observe}=fixture();
  const proof=await observe();
  assert.equal(proof.firstModel,"first");
  delete proof.firstModel;
  assert.throws(()=>verifyComparison(report,[proof]),/first model/);
  proof.firstModel="not a public name";
  report.readout.notes[0]=report.readout.notes[0].replace("first",proof.firstModel);
  assert.throws(()=>verifyComparison(report,[proof]),/first model/);
});

test("a decision cannot claim a single planner, even a matching or null one",async()=>{
  const {report,observe}=fixture();
  const proof=await observe();
  for (const planner of ["first","final-v2","another",null]) {
    assert.throws(()=>verifyComparison({...report,planner},[proof]),/planner/);
  }
});

test("minimum and maximum possible splits allow missing final counters, not invented zeros",async()=>{
  for (const [split,priorAttempts] of [[4,8],[7,11]]) {
    const {observe,report}=fixture({split,priorAttempts,tokens:false});
    const proof=await observe();
    assert.equal(verifyComparison(report,[proof]),"confirmed-project");
    report.modelCalls.at(-1).tokens={input:0,output:0};
    assert.throws(()=>verifyComparison(report,[proof]),/known calls/);
  }
});

function edit(file,mutate) {
  const value=JSON.parse(JSON.parse(file.source.slice("fn main() = ".length)));
  mutate(value);
  file.source=dataProgram(file.name,value).source;
}

for (const [label,options] of Object.entries({
  "fewer than four initial calls":{split:3},
  "only three intervening attempts":{priorAttempts:8},
  "no remaining budget after eight initial and four intervening attempts":{split:8},
  "a thirteenth attempt":{priorAttempts:12},
  "a fractional allowance":{priorAttempts:10.5},
})) test("reject "+label+" even if the export agrees",async()=>{
  await assert.rejects(fixture(options).observe());
});

for (const [label,mutate] of Object.entries({
  "missing claim":r=>delete r.claim,
  "uppercase claim":r=>r.claim=claim.toUpperCase(),
  "wrong UUID version":r=>r.claim=claim.replace("-4234","-5234"),
  "wrong UUID variant":r=>r.claim=claim.replace("-9234","-7234"),
  "extra field":r=>r.selection=1,
  "uppercase digest":r=>r.digest=r.digest.toUpperCase(),
  "stale digest":r=>r.digest="0".repeat(64),
  "non-public model":r=>r.model="not a public name",
  "absent model":r=>delete r.model,
  "unaccounted allowance":r=>r.priorAttempts=10,
  "string prior count":r=>r.priorAttempts="11",
  "reused round":r=>r.ceiling=11,
})) test("project reservation rejects "+label,async()=>{
  const {files,observe}=fixture();
  edit(files[15],mutate);
  await assert.rejects(observe(),assert.AssertionError);
});

for (const [label,mutate] of Object.entries({
  "missing receipt":c=>delete c.call,
  "additional field":c=>c.claim=claim,
  "selection out of range":c=>c.selection=7,
  "different trial count":c=>c.count=5,
  "renumbered decision":c=>c.call.round=6,
  "unsuccessful decision":c=>c.call.status=300,
  "fractional status":c=>c.call.status=200.5,
  "negative elapsed time":c=>c.call.ms=-1,
  "unsafe elapsed time":c=>c.call.ms=Number.MAX_SAFE_INTEGER+1,
  "partial counters":c=>delete c.call.tokens.output,
  "negative token count":c=>c.call.tokens.input=-1,
  "extra counter":c=>c.call.tokens.total=92,
  "unapproved call field":c=>c.call.model="other",
})) test("project conclusion rejects "+label,async()=>{
  const {files,observe}=fixture();
  edit(files.at(-1),mutate);
  await assert.rejects(observe(),assert.AssertionError);
});

test("the exact fifteen program bytes, order, finish and six independent jobs are required",async()=>{
  for (const change of [
    files=>files[1].source+=" ",
    files=>files[13].source+=" ",
    files=>edit(files[14],r=>r.readings[2][1]=0),
    files=>edit(files[15],r=>r.digest=digest(files.slice(0,6))),
    files=>files.splice(15,1),
    files=>files.splice(16,1),
    files=>files.splice(16,0,files[15]),
    files=>files[16].source=" ",
    files=>files[16].name="Study-trial-7.lese",
    files=>files[15].source+=" + other()",
    files=>files[17].source+="\n",
    files=>files[15].source=files[15].source.replace("{",'{\\"ceiling\\":99,'),
    (_,rows)=>rows.pop(),
    (_,rows)=>rows[0].job.project_id="another",
  ]) {
    const {files,rows,observe}=fixture();
    change(files,rows);
    await assert.rejects(observe());
  }
});

test("a submitted report, reservation or finish without an observed completion is insufficient",async()=>{
  const {files,observe,report}=fixture();
  assert.throws(()=>verifyOrdinaryCalls(report),/independent decision/);
  const ordinary=await fixture({ordinary:true}).observe();
  for (const observations of [undefined,[],[ordinary],[{projectId:"p",status:"not-archived"}]]) {
    assert.throws(()=>verifyComparison(report,observations));
  }
  for (const length of [17,16,15]) {
    files.length=length;
    const pending=await observe();
    assert.deepEqual(pending,{projectId:"p",status:"incomplete"});
    assert.throws(()=>verifyComparison(report,[pending]),/no confirmed conclusion/);
  }
});

for (const [label,mutate] of Object.entries({
  "missing recovery":r=>delete r.decisionRecovery,
  "published claim":r=>r.decisionRecovery.claim=claim,
  "a different digest":r=>r.decisionRecovery.digest="a".repeat(64),
  "a different model":r=>r.decisionRecovery.model="other",
  "a different but internally consistent budget":r=>{
    r.decisionRecovery.priorAttempts=10;
    r.decisionRecovery.ceiling=r.modelCalls.at(-1).round=11;
  },
  "rewritten original usage":r=>r.modelCalls[0].ms++,
  "invented intervening calls":r=>r.modelCalls.splice(5,0,...ledger(11).slice(5)),
  "one plausible extra original call":r=>r.modelCalls.splice(5,0,ledger(6)[5]),
  "missing original call":r=>r.modelCalls.splice(4,1),
  "reordered original calls":r=>r.modelCalls.reverse(),
  "renumbered last call":r=>r.modelCalls.at(-1).round=6,
  "different successful status":r=>r.modelCalls.at(-1).status=200,
  "altered final tokens":r=>r.modelCalls.at(-1).tokens.output++,
  "omitted final counters":r=>delete r.modelCalls.at(-1).tokens,
  "an ordinary ledger and no marker":r=>{
    delete r.decisionRecovery;
    r.modelCalls=ledger(10);
    r.readout.notes[1]="3 read back from project · 3 new solves";
  },
  "different valid selection":r=>r.selection=2,
  "changed trial input":r=>r.trials[5].input.nodes[2][7]=-7,
  "changed retained reading":r=>r.trials[1].readings[2][1]=0,
  "changed row order":r=>r.trials.reverse(),
  "different confirmed view":r=>r.readout.facts[4][1]=r.readout.facts[4][1].replace("view_iso","view_top"),
  "changed trial origin":r=>r.readout.facts[3][0]="#4 · truss_3d · Reused reading",
  "changed comparison rules":r=>r.readout.selectionRules.minTrials=3,
  "missing amendment":r=>delete r.readout.limitChange,
  "new solves claimed":r=>r.readout.notes[1]="3 read back from project · 3 new solves",
  "omitted visible scope":r=>r.readout.notes.splice(3,1),
})) test("independent observation rejects "+label,async()=>{
  const {observe,report}=fixture({amended:true});
  const observed=await observe();
  assert.equal(verifyComparison(report,[observed]),"confirmed-project");
  mutate(report);
  assert.throws(()=>verifyComparison(report,[observed]),assert.AssertionError);
});

test("an invalid stored ledger cannot be validated by an identical export",async()=>{
  const {observe,report}=fixture();
  const proof=await observe();
  proof.modelCalls[2].round=report.modelCalls[2].round=4;
  assert.throws(()=>verifyComparison(report,[proof]),assert.AssertionError);
});

test("ordinary archived and submitted-only reports still require contiguous calls, at most ten",async()=>{
  const {observe,report}=fixture({ordinary:true});
  const proof=await observe();
  assert.equal(verifyComparison(report,[proof]),"confirmed-project");
  assert.equal(verifyComparison(report,undefined),"not-observed");
  verifyOrdinaryCalls(report);
  for (const mutate of [
    r=>r.modelCalls=ledger(6),
    r=>r.modelCalls=ledger(11),
    r=>r.modelCalls[6].round=12,
    r=>r.modelCalls[4].status=429,
    r=>r.decisionRecovery=fixture().report.decisionRecovery,
  ]) {
    const copy=structuredClone(report);
    mutate(copy);
    assert.throws(()=>verifyOrdinaryCalls(copy),assert.AssertionError);
    assert.throws(()=>verifyComparison(copy,[proof]),assert.AssertionError);
  }
  report.readout.notes[1]="6 read back from project · 0 new solves";
  assert.throws(()=>verifyComparison(report,[proof]),/visible comparison/);
});
