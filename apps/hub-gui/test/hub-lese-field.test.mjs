import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {fieldLedger} from "../ui/hub-lese-field-ledger.js";
import {fieldAuthorMessages} from "../ui/hub-lese-field-card.js";

function trial(held=false) {
  const goal=held ? "prescribed_potentials" : "free_potential";
  const shape=held ? "quad" : "triangle";
  const kind=i=>["electrostatic","heat","thermal"][i]+"_plane_"+shape+"_2d";
  const choices=[{shape:"triangle",fixed:2,free:1},{shape:"quad",fixed:4,free:0}];
  const progress=[];
  const ledger=fieldLedger(goal,p=>progress.push(p));
  const next=(data,row)=>ledger.accept({nonce:randomUUID(),...data},row,["worker"]);
  function entry() {
    next({phase:"options",choices});
    next({phase:"prepared",selected:shape,choices});
    next({phase:"selected",selected:shape,choices});
  }
  function write(step,i) {
    const attrs={step,studyKind:kind(i)};
    next({...attrs,phase:"ready"});
    next({...attrs,phase:"prepared"});
    const reading={metric:["max_electric_field","max_temperature","max_stress"][i],peak:i+2};
    const row={projectId:"demo",modelId:"m"+i,versionId:"v"+i,jobId:"j"+i,kind:kind(i),
      workerId:"rust-agent-rpc@worker",reading};
    const proof={...attrs,phase:"confirmed",...(step==="solve" && {reading})};
    return {proof,row,commit() {
      ledger.recheck();
      next(proof,step==="solve" ? row : undefined);
    }};
  }
  function transfer(i) {
    const attrs={from:kind(i),to:kind(i+1),...(i===1 && {objective:"free_temperature_response",
      boundary:held ? {fixed:4,free:0} : {fixed:2,free:1}})};
    const stop=i===1 && held;
    next({...attrs,phase:"ready"});
    return {attrs,commit(){
      next({...attrs,phase:stop?"hold_requested":"prepared"});
      next({...attrs,phase:stop?"held":"draft"});
    }};
  }
  function begin() {
    entry();
    write("project",0).commit();
    write("save",0).commit();
  }
  return {goal,ledger,choices,progress,next,begin,write,transfer};
}

test("a stale observation cannot be reused or add hidden instructions to a capability card",()=>{
  const h=trial();
  const nonce=randomUUID();
  const choices=h.choices.map(c=>({...c,source:"private details"}));
  h.next({phase:"options",choices,nonce});
  assert.throws(()=>h.next({phase:"prepared",selected:"triangle",choices,nonce}));
  const card=fieldAuthorMessages({stage:"entry",brief:h.goal,trials:h.ledger.facts()});
  assert.deepEqual(JSON.parse(card.at(-1).content).choices,h.choices);
  assert.ok(!JSON.stringify(card).includes("private details"));
  assert.ok(!JSON.stringify(card).includes(nonce));
  assert.equal(h.ledger.count(),0);
});

test("a solve needs a fresh route check, a matching scalar and the approved worker before it can count",()=>{
  for (const fault of ["unchecked","worker","metric","value"]) {
    const h=trial();
    h.begin();
    const {row,proof}=h.write("solve",0);
    assert.ok(!h.ledger.canRun());
    if (fault!=="unchecked") h.ledger.recheck();
    if (fault==="worker") row.workerId="rust-agent-rpc@retired";
    if (fault==="metric") row.reading={metric:"max_stress",peak:2};
    if (fault==="value") row.reading={metric:"max_electric_field",peak:3};
    assert.throws(()=>h.next(proof,row));
    assert.equal(h.ledger.count(),0);
    assert.equal(h.progress.at(-1).confirmed,false);
  }
});

test("a pause may require a second read-only route check but never a duplicate receipt",()=>{
  const h=trial();
  h.begin();
  const {row,proof}=h.write("solve",0);
  h.ledger.recheck();
  h.ledger.recheck();
  h.next(proof,row);
  assert.throws(()=>h.next(proof,row));
  assert.throws(()=>h.ledger.recheck());
  assert.equal(h.ledger.count(),1);
});

for (const held of [false,true]) {
  test("reconcile project and transfer decisions, held = "+held,()=>{
    const h=trial(held);
    h.begin();
    h.write("solve",0).commit();
    h.transfer(0).commit();
    h.write("save",1).commit();
    h.write("solve",1).commit();
    const tx=h.transfer(1);
    const card=fieldAuthorMessages({stage:"heat_transfer",brief:h.goal,trials:h.ledger.facts()});
    const input=JSON.parse(card.at(-1).content);
    assert.deepEqual(input.measured,{metric:"max_temperature",peak:3});
    assert.deepEqual(input.boundary,tx.attrs.boundary);
    assert.deepEqual(input.buttons,held?["hold_projection"]:["prepare_projection","hold_projection"]);
    assert.throws(()=>h.next({...tx.attrs,phase:held?"prepared":"hold_requested"}));
    assert.throws(()=>h.next({...tx.attrs,phase:held?"hold_requested":"prepared",boundary:{free:2,fixed:2}}));
    tx.commit();
    assert.equal(h.ledger.complete(),held);
    if (!held) {
      h.write("save",2).commit();
      h.write("solve",2).commit();
    }
    assert.ok(h.ledger.complete());
    assert.equal(h.ledger.count(),held ? 2 : 3);
    assert.equal(h.progress.filter(p=>p.confirmed).length,held ? 8 : 10);
    assert.throws(()=>h.write("save",2));
  });
}
