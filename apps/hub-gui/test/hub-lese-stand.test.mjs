import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { standLedger } from "../ui/hub-lese-stand-ledger.js";
import { standMessages } from "../ui/hub-lese-stand.js";

const goal="minimum_volume";
function fixture() {
  const steps=[];
  const log=standLedger(goal,step=>steps.push(step));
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
    const reading={load:1+(version-1)%3,maxMm:mm,peakMPa:7,energyJ:0.002,stressesMPa:[3,4,-7,2]};
    const {load,...metrics}=reading;
    const row={projectId:"project",modelId:"model",jobId:"job-"+version,versionId:"v"+version,
      version,workerId:"rust-agent-rpc@agent",criticalBar:2,...structuredClone(metrics)};
    return {reading,row,finish(){log.recheck();read("solve","confirmed",{reading},row);}};
  }
  return {log,read,begin,commit,solve,steps};
}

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
