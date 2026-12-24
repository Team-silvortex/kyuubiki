import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { standLedger } from "../ui/hub-lese-stand-ledger.js";
import { standMessages } from "../ui/hub-lese-stand.js";
import { checkStandGoal, instrumentStand, standDemandLabel, standGoal } from "../ui/shared/stand-mission.js";

const goal="minimum_volume";
function fixture(grant=goal) {
  const steps=[];
  const cases=checkStandGoal(grant).loadsN.length;
  const log=standLedger(grant,step=>steps.push(step));
  const read=(stage,phase,data={},proof)=>log.accept({stage,phase,nonce:randomUUID(),...data},proof,["agent"]);
  function prepare(stage,base,areas) {
    read(stage,"ready",{base});
    assert.equal(log.stage(),stage);
    read(stage,"prepared",{base,areas});
    assert.equal(log.stage(),"read");
  }
  function commit(stage,base,areas) {
    prepare(stage,base,areas);
    if (stage==="project" || stage==="save") log.recheck();
    read(stage,"confirmed",{base,areas});
  }
  function begin() {
    commit("design",0,[16,16,16,16]);
    commit("project");
  }
  function solve(mm=0.03) {
    commit("geometry");
    commit("save");
    prepare("solve");
    assert.equal(log.canRun(),false);
    const version=log.count()+1;
    const reading={load:1+(version-1)%cases,maxMm:mm,peakMPa:7,energyJ:0.002,stressesMPa:[3,4,-7,2]};
    const {load,...metrics}=reading;
    const row={projectId:"project",modelId:"model",jobId:"job-"+version,versionId:"v"+version,
      version,workerId:"rust-agent-rpc@agent",criticalBar:2,...structuredClone(metrics)};
    return {reading,row,finish(){log.recheck();read("solve","confirmed",{reading},row);}};
  }
  return {log,read,begin,commit,solve,steps};
}

test("stand: a detached approval preserves the exact stock and ordered load envelope",()=>{
  assert.equal(standGoal(instrumentStand()),goal);
  const source=instrumentStand();
  source.loadsN=[[0.0073,0.39708000000000004,0.9177549692592244],[-5000,0,0]];
  source.stockMm2=[1,1000];
  const approved=structuredClone(source);
  const grant=standGoal(source);
  source.stockMm2.pop();
  source.loadsN.reverse();
  checkStandGoal(grant).loadsN[0][0]=0;
  assert.deepEqual(checkStandGoal(grant),approved);
  for(const invalid of [
    {widthMm:"240"},{heightMm:1001},{limitMPa:NaN},{designs:2},{modulusGPa:0},{limitMm:Infinity},
    {stockMm2:[8,8]},{stockMm2:[8,7]},{stockMm2:[1,2.5]},{stockMm2:[0,1]},{stockMm2:[1,1001]},
    {loadsN:[[0,1,-3],[0,1,-3]]},{loadsN:[[0,0,-0.9999999999999999]]},{loadsN:[[1,0,5001]]},
    {loadsN:[]},{loadsN:new Array(3)},{loadsN:[[2,0]]},{loadsN:[[1,0,0,0]]},
    {loadsN:Array.from({length:5},(_,i)=>[1,i,2])},{unapproved:true},
  ]) {
    const bad={...grant,brief:{...approved,...invalid}};
    assert.throws(()=>standLedger(bad,()=>{}),/stand:(grant|scope)/);
    assert.throws(()=>standMessages({stage:"design",brief:bad,trials:[]}),/stand:(grant|scope)/);
  }
  assert.throws(()=>checkStandGoal({...grant,extra:1}),/stand:scope/);
  assert.throws(()=>checkStandGoal({...grant,objective:"anything"}),/stand:scope/);
  assert.throws(()=>checkStandGoal(Object.assign(Object.create({brief:approved}),{objective:goal,x:1})),/stand:scope/);
});

test("stand: 1–4 cases gate the next design, evidence and governing quantity together",()=>{
  for(let count=1;count<=4;count++) {
    const b={...instrumentStand(),loadsN:Array.from({length:count},(_,i)=>[i,0,-100]),limitMm:0.02};
    const grant=standGoal(b), h=fixture(grant);
    h.begin();
    for(let i=1;i<=count;i++) h.solve(i===count?0.03:0.01).finish();
    h.read("design","ready",{base:1});
    const {observation}=JSON.parse(standMessages({stage:"design",brief:grant,trials:h.log.facts()})[1].content);
    assert.deepEqual(observation.brief,b);
    assert.deepEqual(observation.completed[0].governing,{field:"deformation",load:count,utilization:1.5});
    assert.equal(observation.completed[0].passes,false);
    for (const phase of ["prepared","confirmed"]) h.read("design",phase,{base:1,areas:[32,32,32,32]});
    for(let i=0;i<count;i++) h.solve(0.02).finish();
    h.commit("design",2,[24,24,24,24]);
    for(let i=0;i<count;i++) {
      assert.equal(h.log.complete(),false);
      assert.throws(()=>h.log.records());
      h.solve(0.021).finish();
    }
    assert.equal(h.log.count(),3*count);
    assert.equal(h.log.records().best,2);
    assert.equal(h.steps.filter(p=>p.confirmed).length,4+9*count);
  }
});

test("stand: rounded utilization never hides the side of the limit",()=>{
  const label=peakMPa=>standDemandLabel(instrumentStand(),[{maxMm:0.001,peakMPa}],false);
  assert.match(label(9.00001),/Stress .* >100%$/);
  assert.match(label(8.99999),/Stress .* <100%$/);
  assert.match(label(9),/Stress .* 100\.0%$/);
});

test("stand: preflight, prepared and confirmed belong to one proposal, never to an earlier visit",()=>{
  assert.throws(()=>standLedger("other",()=>{}));
  const {log,read}=fixture();
  const nonce=randomUUID();
  const areas=[16,16,16,16];
  read("design","ready",{base:0,nonce});
  const rejected={base:0,stage:"design",phase:"rejected",reason:"sections"};
  assert.equal(log.reject(JSON.stringify(rejected),{issue:"sections"}),true);
  for (const change of [{phase:"confirmed"},{stage:"save"},{base:1},{reason:"text"}])
    assert.equal(log.reject(JSON.stringify({...rejected,...change}),{issue:"sections"}),false);
  assert.throws(()=>read("design","prepared",{nonce,base:0,areas}));
  assert.throws(()=>read("design","prepared",{base:1,areas}));
  read("design","prepared",{base:0,areas});
  assert.throws(()=>read("design","confirmed",{base:0,areas:[8,8,8,8]}));
  assert.throws(()=>log.records());
  assert.equal(log.count(),0);
});

test("stand: accept a job only after checking the pool, worker, version and independent measurement",()=>{
  for (const fault of ["pool","replay","agent","head","job","reading","load","critical","model","version"]) {
    const {begin,solve,read,log}=fixture();
    begin();
    solve().finish();
    const {reading,row}=solve();
    if(fault!=="pool") log.recheck();
    if(fault==="agent") row.workerId="rust-agent-rpc@other";
    if(fault==="head") row.versionId="v1";
    if(fault==="job") row.jobId="job-1";
    if(fault==="reading") reading.energyJ+=0.1;
    if(fault==="critical") row.criticalBar=0;
    if(fault==="model") row.modelId="other";
    if(fault==="version") row.version=3;
    if(fault==="load") reading.load=3;
    if(fault==="replay") {
      log.recheck();
      read("solve","confirmed",{reading},row);
    }
    assert.throws(()=>read("solve","confirmed",{reading},row),fault);
    assert.equal(log.count(),fault==="replay"?2:1);
    assert.equal(log.complete(),false);
  }
});

test("stand: keep the passing reference after a failed revision, with no service IDs in the next card",()=>{
  const h=fixture();
  h.begin();
  for (let i=0;i<3;i++) h.solve().finish();
  h.commit("design",1,[12,12,12,12]);
  for (let i=0;i<3;i++) h.solve(i===1?0.05:0.02).finish();
  h.read("design","ready",{base:1});
  const card=standMessages({stage:"design",brief:goal,trials:h.log.facts(),feedback:{issue:"sections"}});
  const input=JSON.parse(card[1].content);
  assert.equal(input.observation.base,1);
  assert.deepEqual(input.observation.completed.map(d=>d.passes),[true,false]);
  assert.equal(input.observation.current[0].area,16);
  assert.doesNotMatch(card[1].content,/projectId|workerId|jobId|versionId|rust-agent-rpc/);
  assert.match(card.at(-1).content,/outer list/);
  assert.throws(()=>h.read("design","prepared",{base:2,areas:[12,16,16,16]}));
  const data={base:1,areas:[12,16,16,16]};
  h.read("design","prepared",data);
  h.read("design","confirmed",data);
  for (let i=0;i<3;i++) h.solve().finish();
  assert.equal(h.log.count(),9);
  assert.equal(h.log.complete(),true);
  assert.equal(h.log.records().best,3);
  assert.equal(h.steps.filter(p=>p.confirmed).length,31);
  assert.throws(()=>h.read("save","ready"));
});
