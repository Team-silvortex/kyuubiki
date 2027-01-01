import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { harnessDocument } from "../ui/hub-harness-report.js";
import { harness } from "../ui/shared/harness-tools.js";

const digest=createHash("sha256").update(JSON.stringify(Array.from({length:15},(_,i)=>
  ({name:"sample-"+i,source:"private source "+i})))).digest("hex");
const call=round=>({round,ms:10*round,status:200,tokens:{input:round,output:2}});
const render=({result,usage},language="en")=>harnessDocument(result,usage,language,["local"]);

// Synthetic receipts only. The exporter has no planner or execution callback.
function sample(first=5,priorAttempts=11) {
  const model="final",ceiling=priorAttempts+1;
  const history=[.43,.445,.442,.41,.46,.47].map((mm,index)=>{
    const trial=index+1,area=trial*.001;
    return {trial,base:0,projectId:"p",jobId:"j"+trial,modelId:"m"+trial,versionId:"v"+trial,
      workerId:"rust-agent-rpc@local",inspect:["view_top"],inspected:["view_top"],
      input:{tool:"solve_truss_3d",nodes:[
        [0,0,0,true,true,true,0,0,0],[.2,0,0,false,true,true,0,0,0],[.4,0,0,false,true,true,50,0,0],
      ],members:[[0,1,area,7e10],[1,2,area,7e10]]},
      readings:[[0,0,0],[mm/2000,0,0],[mm/1000,0,0]],metrics:{max_displacement:mm/1000,max_stress:50000}};
  });
  const previous={model:"first",count:3,usage:Array.from({length:first},(_,i)=>call(i+1)),
    goal:"Private brief. Peak displacement ≤ 0.45 mm. Run at least 6 trials. Minimize member volume.",
    change:{metric:"max_displacement",unit:"mm",limit:.45,next:.44},
    decisionRecovery:{digest,priorAttempts,ceiling,model}};
  return {result:{phase:"done",history,jobs:6,selection:1,previous},usage:[{...call(ceiling),model}]};
}

test("decision-only export preserves 1–5 and 12, not six invented calls or a partial total",()=>{
  const s=sample();
  s.result.previous.decisionRecovery.extra="private source";
  s.usage[0].body="private response";
  s.usage[0].tokens.extra="private counter";
  const before=structuredClone(s);
  for (const [language,summary,scope] of [
    ["en","first × 5 → [6 calls without details] → final × 1 · API budget used 12/12",
      "6 read back from project · 0 new solves"],
    ["zh-CN","first × 5 → [缺失明细 6 次] → final × 1 · API 总计占用 12/12 次",
      "工程回读 6 组 · 接续新算 0 组"],
  ]) {
    const json=render(s,language),report=JSON.parse(json);
    assert.doesNotMatch(json,/private/i);
    assert.equal(Object.hasOwn(report,"planner"),false);
    assert.deepEqual(report.decisionRecovery,{digest,priorAttempts:11,ceiling:12,model:"final"});
    assert.deepEqual(report.modelCalls,[1,2,3,4,5,12].map(call));
    assert.deepEqual(report.readout.notes.slice(0,2),[summary,scope]);
    assert.doesNotMatch(report.readout.notes.join(" "),/tokens|cost|费用|\d+\.\d+ s\b/i);
    assert.deepEqual(report.trials.map(t=>t.jobId),s.result.history.map(t=>t.jobId));
    assert.deepEqual(report.readout.limitChange,s.result.previous.change);
    assert.deepEqual(report.readout.facts.map(([,line])=>/Original limit|原上限/.test(line)),
      [true,true,true,false,false,false]);
  }
  assert.deepEqual(s,before);
});

test("the extra decision consumes exactly one slot, not necessarily slot 12",()=>{
  for (const [first,prior] of [[4,8],[4,11],[5,9],[6,10],[7,11]]) {
    const s=sample(first,prior);
    delete s.result.previous.change;
    delete s.usage[0].tokens;
    s.usage[0].status=299;
    const report=JSON.parse(render(s));
    assert.deepEqual(report.modelCalls.slice(0,-1),s.result.previous.usage);
    assert.deepEqual(report.modelCalls.at(-1),{round:prior+1,status:299,ms:10*(prior+1)});
    assert.equal(report.readout.notes[0],"first × "+first+" → ["+(prior-first)+
      " calls without details] → final × 1 · API budget used "+(prior+1)+"/"+(prior+1));
    assert.equal(report.readout.limitChange,undefined);
  }
  for (const [first,prior] of [[3,11],[4,7],[5,8],[7,10],[8,11],[8,12],[5,12],[5,9.5]])
    assert.throws(()=>render(sample(first,prior)));
});

test("a sparse ledger requires a valid recovery, the approved model and one successful final call",()=>{
  for (const patch of [{digest:digest.toUpperCase()},{digest:digest.slice(1)},{digest:"z".repeat(64)},
    {digest:undefined},{priorAttempts:"11"},{ceiling:11},{ceiling:13},{model:"other"}]) {
    const s=sample();
    Object.assign(s.result.previous.decisionRecovery,patch);
    assert.throws(()=>render(s));
  }
  for (const model of ["","invalid model","https://example.invalid","sk-sample","a".repeat(32)]) {
    const s=sample();
    s.result.previous.decisionRecovery.model=s.usage[0].model=model;
    assert.throws(()=>render(s));
  }
  for (const patch of [{round:1},{round:6},{round:11},{round:13},{model:"other"},{model:undefined},
    {ms:-1},{ms:1.5},{status:199},{status:300},{status:200.1},{tokens:null},
    {tokens:{input:-1,output:2}},{tokens:{input:1,output:2**53}}]) {
    const s=sample();
    Object.assign(s.usage[0],patch);
    assert.throws(()=>render(s));
  }
  for (const edit of [
    s=>s.usage.pop(),s=>s.usage.push({...s.usage[0]}),
    s=>s.result.previous.usage[2].round=2,s=>s.result.previous.usage[1].status=500,
    s=>s.result.previous.usage[0].ms=-1,s=>s.result.previous.usage[0].tokens.input=2**53,
    s=>s.result.previous.count=6,
    s=>s.result.previous.model="invalid model",s=>s.result.previous.decisionRecovery=null,
    s=>{s.result.jobs=5;s.result.history.pop();delete s.result.previous.change;s.result.previous.goal="Five."},
  ]) {
    const s=sample();
    edit(s);
    assert.throws(()=>render(s));
  }
});

test("the decision must still pass the revised limits, objective, identity and inspection gates",()=>{
  for (const [edit,issue] of [
    [r=>r.selection=2,/limit_exceeded:2/],[r=>r.selection=4,/volume_not_minimum:4:1/],
    [r=>r.selection=7,/incomplete/],[r=>r.phase="stopped",/incomplete/],
    [r=>r.history[5].jobId="j1",/identity/],[r=>r.history[5].projectId="other",/identity/],
    [r=>r.history[4].workerId="rust-agent-rpc@elsewhere",/agent/],
    [r=>r.history[5].inspected=[],/viewport_unconfirmed/],
  ]) {
    const s=sample();
    edit(s.result);
    assert.throws(()=>render(s),issue);
  }
});

test("ordinary resumes still require a contiguous ledger within the original budget",()=>{
  assert.equal(harness.maxCalls,10);
  const s=sample();
  delete s.result.previous.decisionRecovery;
  assert.throws(()=>render(s),/incomplete/);
  s.usage=[6,7,8,9,10].map(round=>({...call(round),model:"next"}));
  const report=JSON.parse(render(s));
  assert.equal(Object.hasOwn(report,"decisionRecovery"),false);
  assert.deepEqual(report.readout.notes.slice(0,2),[
    "first × 5 → next × 5 · API × 10 · 0.55 s · ↑ 55 ↓ 20 tokens",
    "3 read back from project · 3 new solves",
  ]);
  s.usage.at(-1).round=12;
  assert.throws(()=>render(s),/missing_call/);
  s.usage.at(-1).round=10;
  s.usage.push({...call(11),model:"next"});
  assert.throws(()=>render(s),/incomplete/);
});
