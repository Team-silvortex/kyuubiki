import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { compareSolves, uniformBenchmark } from "./hub-truss-check.shared.mjs";
import { extractProgram, physicalCard, sha } from "./workbench-truss-author.shared.mjs";

// Independently expand staged fields. A correct calculation on the wrong
// revision is still a failed study.
export function checkProgramFields(events,doc) {
  let n = 0;
  for (const {stage,fields,ops} of events) {
    const typed = ops.filter(([name])=>name==="gui.set_text").map(([,key])=>key);
    assert.deepEqual(Object.keys(fields).sort(),typed.sort());
    if (stage==="read") { assert.deepEqual(fields,{}); continue; }
    if (stage==="select") { assert.deepEqual(fields,{winner:doc.best??0}); continue; }
    const design = doc.designs[n].design;
    if (!n && Object.hasOwn(fields,"fan_mm2")) {
      const [pivot,rim,brace,cycle,...extra] = fields.fan_mm2;
      assert.equal(extra.length,0);
      assert.deepEqual([...cycle].sort((a,b)=>a-b),design.nodes.map((_,i)=>i));
      const start = cycle.indexOf(pivot);
      assert.ok(start>=0);
      const closed = [...cycle,cycle[0]];
      const around = cycle.slice(start).concat(cycle.slice(0,start));
      const edges = cycle.map((v,i)=>[v,closed[i+1],rim]);
      const diagonals = around.slice(2,-1).map(v=>[pivot,v,brace]);
      assert.deepEqual([...edges,...diagonals],design.bars);
      assert.deepEqual(fields,{nodes_mm:design.nodes,fan_mm2:fields.fan_mm2,
        boundary:[design.pin,design.roller,design.loadNode,design.modulusGPa]});
    } else if (!n) {
      assert.deepEqual(fields,{nodes_mm:design.nodes,members:design.bars,
        boundary:[design.pin,design.roller,design.loadNode,design.modulusGPa]});
    } else if (Object.hasOwn(fields,"uniform_mm2")) {
      assert.deepEqual(Object.keys(fields),["uniform_mm2"]);
      assert.ok(!doc.designs.slice(0,n).some(t=>t.pass));
      assert.ok(Number.isFinite(fields.uniform_mm2));
      assert.deepEqual(design.bars.map(b=>b[2]),Array(design.bars.length).fill(fields.uniform_mm2));
    } else if (Object.hasOwn(fields,"edits_mm2")) {
      assert.deepEqual(Object.keys(fields),["edits_mm2"]);
      const [base,...edits] = fields.edits_mm2;
      assert.ok(Number.isInteger(base) && base>0 && base<=n);
      const prior = doc.designs[base-1].design.bars.map(b=>b[2]);
      assert.ok(edits.length && new Set(edits.map(e=>e[0])).size===edits.length);
      for (const change of edits) {
        const [bar,area] = change;
        assert.ok(change.length===2 && Number.isInteger(bar) && bar>=0 && bar<prior.length);
        prior[bar] = area;
      }
      assert.deepEqual(prior,design.bars.map(b=>b[2]));
    } else assert.deepEqual(fields,{areas_mm2:design.bars.map(b=>b[2])});
    n++;
  }
  assert.equal(n,doc.designs.length);
}

// Reload from disk, without the worker, browser state or model. Match each
// executed program with the actual API message and with the exported asset.
export async function checkEvidence(out) {
  const read = async key=>JSON.parse(await readFile(path.join(out,key+".json"),"utf8"));
  const doc = await read("report"), solves = await read("solves");
  const {events,usage,elapsedMs} = await read("events");
  const transfer = await read("study-transfer"), mission = await read("mission");
  assert.deepEqual(mission.profile,doc.profile);
  assert.deepEqual(mission.version,doc.worker);
  assert.deepEqual(mission.cards.brief,doc.brief);
  assert.deepEqual(usage,doc.modelCalls);
  const {brief,designs} = doc;
  const jobs = designs.length*brief.forcesN.length;
  assert.equal(events.at(-1).event,"complete");
  assert.equal(events.find(e=>e.event==="blank").projects,0);
  assert.equal(designs.length,brief.calls);
  assert.equal(transfer.reviewed,jobs);
  assert.equal(transfer.restart.matchedJobs,jobs);
  assert.equal(transfer.readOnlyWrites+transfer.newJobs+transfer.restart.projectWrites+transfer.restart.newJobs,0);
  assert.equal(transfer.bundle,sha(await readFile(path.join(out,"Study.kyuubiki"))));
  const maxError = compareSolves(doc,solves,false);
  const baseline = designs[0].design;
  const topology = d=>({...d,bars:d.bars.map(([i,j])=>[i,j])});
  const uniform = uniformBenchmark(baseline,brief);
  const independent = events.find(e=>e.event==="independent");
  assert.deepEqual(independent.maxError,maxError);
  assert.equal(events.filter(e=>e.event==="write").length,2*jobs+1);
  const measured = events.filter(e=>e.event==="measured");
  assert.equal(measured.length,designs.length);
  for (const [i,trial] of designs.entries()) {
    const {design,results,pass,maxMm,peakMPa,volumeCm3} = trial;
    assert.deepEqual(topology(design),topology(baseline));
    const row = physicalCard({round:i+1,pass,maxMm,peakMPa,volumeCm3,areasMm2:design.bars.map(b=>b[2]),
      memberPeakMPa:design.bars.map((_,j)=>Math.max(...results.map(r=>Math.abs(r.stressesMPa[j])))),
      cases:results.map((r,j)=>({...r,forceN:brief.forcesN[j]}))},brief);
    assert.deepEqual(row,doc.readback[i]);
    const {event,ms,...observed} = measured[i];
    assert.deepEqual(row,observed);
  }
  const calls = new Map();
  for (const [i,u] of usage.entries()) {
    const raw = await read("call-"+String(i+1).padStart(2,"0"));
    const {messages,source,...stats} = raw;
    assert.deepEqual(stats,u);
    assert.equal(u.call,i+1);
    assert.equal(u.http,200);
    assert.equal(sha(source),u.sha256);
    const card = JSON.parse(messages[1].content);
    assert.equal(card.stage,u.stage);
    assert.equal(card.displacementMm,brief.displacementMm);
    assert.equal(card.stressMPa,brief.stressMPa);
    if (card.stage==="build") {
      assert.deepEqual(card.forcesN,brief.forcesN);
      assert.deepEqual(card.nodes_mm,baseline.nodes);
      assert.deepEqual(card.boundary,[baseline.pin,baseline.roller,baseline.loadNode,baseline.modulusGPa]);
    }
    if (card.stage==="revise" || card.stage==="select") {
      assert.ok(card.prior.length);
      assert.equal(card.prior.length,measured.filter(e=>e.ms<events.find(x=>x.call===u.call).ms).length);
      const previous = doc.readback.slice(0,card.prior.length);
      assert.deepEqual(card.prior,previous.map(({round,pass,volumeCm3,areasMm2,maxMm,peakMPa})=>
        card.stage==="select" ? {round,pass,volumeCm3} : {round,pass,volumeCm3,areasMm2,maxMm,peakMPa}));
      if (card.stage==="revise") assert.deepEqual(card.verified,previous.at(-1));
    }
    if (["build","revise"].includes(card.stage)) assert.deepEqual(card.sectionStockMm2,brief.sectionStockMm2);
    calls.set(i+1,source);
  }
  const executed = events.filter(e=>e.event==="program");
  assert.deepEqual(executed.map(e=>e.stage),[...designs.flatMap((_,i)=>[i?"revise":"build","read"]),"select"]);
  checkProgramFields(executed,doc);
  if (executed[0].fields.fan_mm2)
    assert.deepEqual(executed[0].fields.fan_mm2[3],mission.cards.perimeterOrder);
  const accepted = executed.filter(e=>!e.reuse);
  assert.equal(doc.programs.length,accepted.length);
  assert.equal(transfer.scripts.length,accepted.length);
  for (const e of executed.filter(e=>e.reuse)) {
    assert.equal(e.stage,"read");
    assert.equal(e.sha256,accepted.find(x=>x.stage==="read").sha256);
  }
  const rejected = events.filter(e=>e.event==="rejected");
  assert.deepEqual([...accepted,...rejected].map(e=>e.call).sort((a,b)=>a-b),[...calls.keys()]);
  const scripts = accepted.map((entry,i)=>{
    const {name,sha256} = doc.programs[i];
    const source = extractProgram(calls.get(entry.call));
    assert.equal(sha(source),entry.sha256);
    assert.equal(sha256,entry.sha256);
    const file = transfer.scripts.find(s=>s.path==="Assets/Scripts/"+name);
    assert.equal(file.bytes,Buffer.byteLength(source));
    assert.deepEqual(file.model_ids,[designs[0].results[0].modelId]);
    return {name,source,call:entry.call,sha256};
  });
  const tokens = key=>usage.reduce((s,u)=>s+u.tokens[key],0);
  return {doc,scripts,rejected,elapsedMs,maxError,uniform,agents:independent.agents,jobs,bundle:transfer.bundle,
    input:tokens("input"),output:tokens("output"),modelMs:usage.reduce((s,u)=>s+u.ms,0)};
}
