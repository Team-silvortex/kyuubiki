import assert from "node:assert/strict";
import test from "node:test";
import { brief, extractProgram, localAuthor, messagesFor, physicalCard, rejection, scaledBrief } from "./workbench-truss-author.shared.mjs";
import { uniformBenchmark } from "./hub-truss-check.shared.mjs";
import { checkProgramFields } from "./workbench-truss-evidence.shared.mjs";

test("load changes reach the model and readback without changing the rules or prior run",()=>{
  const spec = scaledBrief(2.5);
  assert.deepEqual(spec.forcesN,[[0,-450],[225,-275],[-162.5,-350],[112.5,-425]]);
  assert.deepEqual({...spec,forcesN:brief.forcesN},brief);
  assert.deepEqual(scaledBrief(1),brief);
  const request = {stage:"build",available:{},history:[]};
  const original = messagesFor(request);
  const heavy = messagesFor(request,spec);
  original[1].content = JSON.stringify({...JSON.parse(original[1].content),forcesN:spec.forcesN});
  assert.deepEqual(heavy,original);
  const row = {round:1,pass:false,peakMPa:4,maxMm:0.4,areasMm2:[80],memberPeakMPa:[4],volumeCm3:8,
    cases:spec.forcesN.map(forceN=>({forceN,maxMm:0.4,peakMPa:4,energyJ:0.01,criticalBar:0}))};
  assert.equal(physicalCard(row,spec).pass,false);
  assert.throws(()=>physicalCard(row,brief));
  for (const factor of [-2,0,0.01,11,NaN,Infinity,"2"]) assert.throws(()=>scaledBrief(factor));
});

test("reconstruct the executed fields against the declared base, not the last attempt",()=>{
  const record = (stage,fields)=>({stage,fields,ops:Object.keys(fields).map(k=>["gui.set_text",k])});
  const nodes = [[0,0],[2,0],[1,1]];
  const make = (a,b,c)=>({design:{nodes,bars:[[0,1,a],[0,2,b],[1,2,c]],pin:0,roller:1,loadNode:2,modulusGPa:69}});
  const doc = {best:3,designs:[make(10,10,10),make(4,6,8),make(10,4,10)]};
  const programs = [
    record("build",{members:doc.designs[0].design.bars,nodes_mm:nodes,boundary:[0,1,2,69]}),
    record("revise",{areas_mm2:[4,6,8]}),
    record("revise",{edits_mm2:[1,[1,4]]}),
    record("select",{winner:3}),
  ];
  checkProgramFields(programs,doc);
  for (const edits_mm2 of [[2,[1,4]],[1,[1,6],[1,4]],[1,[1,4],[3,8]],[3,[1,4]]]) {
    programs[2] = record("revise",{edits_mm2});
    assert.throws(()=>checkProgramFields(programs,doc));
  }
});

test("an unstable design unlocks geometry diagnostics but never a design or a chosen section",()=>{
  const card = repair=>JSON.parse(messagesFor({stage:"build",available:{},history:[],repair})[1].content);
  const initial = card();
  assert.equal(initial.perimeter.length,7);
  assert.equal(initial.groups,undefined);
  const fixed = card({reason:"mechanism",source:"incorrect"});
  assert.deepEqual(fixed.sectionStockMm2,brief.sectionStockMm2);
  assert.deepEqual(card({reason:"boundary",source:"broken",priorIssues:["mechanism"]}).groups,fixed.groups);
  assert.equal(fixed.members,undefined);
  assert.deepEqual(fixed.perimeter,initial.perimeter);
  assert.equal(fixed.groups.length,7);
  for (const [vertex,group] of fixed.groups.entries()) {
    assert.equal(new Set(group.map(p=>p[1])).size,4);
    for (const [v,n] of group) {
      assert.equal(v,vertex);
      assert.notEqual(n,v);
      assert.ok(!fixed.perimeter.some(side=>side.includes(v) && side.includes(n)));
      assert.ok(fixed.groups[n].some(p=>p[1]===v));
    }
  }
});

test("crossing feedback identifies the conflicting bars, not full receipts or a selected replacement",()=>{
  const ask = crossing=>messagesFor({stage:"build",available:{},history:[],
    repair:{reason:"crossing_members",crossing,source:"private-source",nonce:"private-grant"}});
  const first = ask([[0,4],[5,3]]);
  const other = ask([[0,4],[1,3]]);
  assert.notDeepEqual(first,other);
  assert.match(first.at(-1).content,/0-4 and 5-3 intersect/);
  const card = JSON.parse(first[1].content);
  assert.deepEqual(card.crossing,[[0,4],[5,3]]);
  assert.equal(card.members,undefined);
  assert.ok(!JSON.stringify(first).includes("private"));
  for (const invalid of [[[0,1],[0,2]],[[1,2],[3,99]],[[1,2],["3",4]],[[1,2]],"private"])
    assert.throws(()=>ask(invalid));
});

test("the fan operation accepts a chosen pivot and two sizes, not a precomputed layout",()=>{
  const available = {nodes_mm:"set_text",boundary:"set_text",fan_mm2:"set_text"};
  const repair = {reason:"crossing_members",crossing:[[0,4],[5,3]],source:"private"};
  const messages = messagesFor({stage:"build",available,history:[],repair});
  const card = JSON.parse(messages[1].content);
  assert.deepEqual(card.perimeterOrder,[0,3,4,2,5,6,1]);
  assert.deepEqual(card.crossing,repair.crossing);
  for (const k of ["pivot","members","groups","rimArea","braceArea"]) assert.equal(card[k],undefined);
  assert.ok(!JSON.stringify(messages).includes("private"));
  assert.match(messages.at(-1).content,/fan_mm2/);
  const nodes = [[0,0],[2,0],[1,2],[2,1],[0,1]];
  const design = {pin:0,roller:1,loadNode:2,modulusGPa:69,nodes,
    bars:[[0,4,10],[4,2,10],[2,3,10],[3,1,10],[1,0,10],[3,0,8],[3,4,8]]};
  const run = fan_mm2=>checkProgramFields([{stage:"build",
    fields:{nodes_mm:nodes,boundary:[0,1,2,69],fan_mm2},
    ops:Object.keys(available).map(k=>["gui.set_text",k])}],{designs:[{design}]});
  run([3,10,8,[0,4,2,3,1]]);
  assert.throws(()=>run([1,10,8,[0,4,2,3,1]]));
  assert.throws(()=>run([3,10,12,[0,4,2,3,1]]));
  assert.throws(()=>run([3,10,8,[0,4,3,2,1]]));
});

test("an unchanged deterministic request is stopped before the API, but a new conflict is actionable",async t=>{
  let requests = 0;
  t.mock.method(globalThis,"fetch",async url=>{
    if (new URL(url).pathname==="/api/tags") return Response.json({
      models:[{name:"test-model",digest:"a".repeat(64),details:{parameter_size:"fixture",quantization_level:"test"}}],
    });
    requests++;
    return Response.json({done:true,message:{role:"assistant",content:'fn main() = "test"'},
      prompt_eval_count:20,eval_count:6});
  });
  const author = await localAuthor("test-model","11434",async ()=>{});
  const send = crossing=>author.write({stage:"build",available:{},history:[],
    repair:{reason:"crossing_members",source:"not forwarded",crossing}});
  await send([[0,4],[5,3]]);
  await assert.rejects(send([[0,4],[5,3]]),/no new feedback/);
  await send([[0,4],[1,3]]);
  await assert.rejects(send([[0,4],[5,3]]),/no new feedback/);
  assert.equal(requests,2);
  assert.equal(author.usage.length,2);
});

test("feedback highlights the governing ratio, not an answer or the previous source", () => {
  const ask = history=>messagesFor({stage:"revise",available:{},history,
    repair:{reason:"repeat",source:"OLD_PROGRAM"}});
  const first = {round:1,pass:false,peakMPa:16,areasMm2:[13,14,15],memberPeakMPa:[16,2e-12,1],
    ratiosToLimits:[2.5,0.5],volumeCm3:42};
  const messages = ask([first]);
  assert.ok(!JSON.stringify(messages).includes("OLD_PROGRAM"));
  const notes = values=>values.slice(2).map(m=>m.content).join("\n");
  const feedback = notes(messages);
  assert.ok(feedback.includes(brief.sectionStockMm2.join(", ")));
  assert.match(feedback,/displacement.*2.5/);
  assert.match(feedback,/zero based\): 1\./);
  assert.ok(!feedback.includes("32.5"));
  assert.match(feedback,/No feasible/);
  const second = {...first,pass:true,ratiosToLimits:[0.3,0.5],round:2};
  assert.match(notes(ask([first,second])),/Lightest feasible so far: round 2/);
  assert.match(notes(ask([first,second,{...first,round:3}])),/Remaining trials: 1\./);
});

test("a uniform reference must be chosen by the model, verified on all members and tried only before feasibility",()=>{
  const available = {uniform_mm2:"set_text",edits_mm2:"set_text",areas_mm2:"set_text"};
  const trial = {round:1,pass:false,areasMm2:[20,10,20],volumeCm3:170,maxMm:0.6,peakMPa:20,
    ratiosToLimits:[1.875,0.625],memberPeakMPa:[10,20,8]};
  const task = history=>JSON.parse(messagesFor({stage:"revise",available,history})[1].content);
  assert.match(task([trial]).task,/Write ONLY uniform_mm2/);
  assert.equal(task([trial]).uniform_mm2,undefined);
  assert.doesNotMatch(task([trial,{...trial,round:2,areasMm2:[80,80,80]}]).task,/Write ONLY uniform_mm2/);
  assert.doesNotMatch(task([{...trial,pass:true,ratiosToLimits:[0.9,0.7]}]).task,/Write ONLY uniform_mm2/);
  const nodes = [[0,0],[600,0],[300,180]];
  const design = {nodes,pin:0,roller:1,loadNode:2,modulusGPa:69,bars:[[0,1,20],[1,2,10],[2,0,20]]};
  const submit = fields=>({fields,ops:Object.keys(fields).map(k=>["gui.set_text",k])});
  const run = (pass,areas)=>checkProgramFields([
    submit({nodes_mm:nodes,boundary:[0,1,2,69],members:design.bars}),submit({uniform_mm2:60}),
  ],{designs:[{design,pass},{design:{...design,bars:design.bars.map(([a,b],i)=>[a,b,areas[i]])}}]});
  run(false,[60,60,60]);
  assert.throws(()=>run(true,[60,60,60]));
  assert.throws(()=>run(false,[60,60,20]));
});

test("feedback never advises scaling past stock or treating stock rounding as a solver result",()=>{
  const row = {round:1,pass:false,areasMm2:[40,40,80],peakMPa:24,memberPeakMPa:[24,0,10],
    ratiosToLimits:[1.3,0.75],volumeCm3:247};
  const ask = areasMm2=>messagesFor({stage:"revise",available:{},history:[{...row,areasMm2}]})
    .slice(2).map(m=>m.content).join("\n");
  const feedback = ask(row.areasMm2);
  assert.match(feedback,/Never exceed 80 mm\^2/);
  assert.match(feedback,/already at the limit \(zero based\): 2\./);
  assert.match(feedback,/room for larger sizes \(zero based\): 0\./);
  assert.doesNotMatch(feedback,/multiply ALL|common increase by/);
  assert.match(ask([80,4,80]),/no room to grow loaded bars/);
  assert.match(ask([40,40,40]),/common increase by more than 1.3/);
});

test("selection sees the measured order and full volume precision, never a computed winner", () => {
  const ask = history=>messagesFor({stage:"select",available:{},history});
  const history = [90.54515002,1,90.54515001,99].map((volumeCm3,i)=>({
    round:i+1,pass:i!==1,volumeCm3,jobId:"private",
  }));
  const messages = ask(history);
  const data = JSON.parse(messages[1].content);
  assert.deepEqual(data.prior,history.map(({round,pass,volumeCm3})=>({round,pass,volumeCm3})));
  assert.equal(data.winner,undefined);
  assert.ok(!JSON.stringify(messages).includes("private"));
  const options = messages.at(-1).content;
  assert.match(options,/"1" = 90\.54515002.*"3" = 90\.54515001.*"4" = 99/);
  assert.ok(!options.includes('"2" ='));
  assert.match(ask(history.map(r=>({...r,pass:false}))).at(-1).content,/"0" = none passed/);
});

test("feedback suggests a broad resize with reserve, local edits near a limit and branching after a miss",()=>{
  const first = {round:1,pass:true,volumeCm3:270,ratiosToLimits:[0.4,0.2],
    areasMm2:[30,40,60],memberPeakMPa:[0,2,6],peakMPa:6};
  const next = {...first,round:2,ratiosToLimits:[0.3,0.8],volumeCm3:200};
  const miss = {...first,round:3,ratiosToLimits:[1.5,0.9],pass:false,volumeCm3:100};
  const ask = (history,repair)=>messagesFor({stage:"revise",available:{edits_mm2:"set_text"},history,repair});
  assert.match(JSON.parse(ask([first])[1].content).task,/Only write areas_mm2/);
  const correction = ask([first],{reason:"repeat",source:"copied areas"});
  assert.match(JSON.parse(correction[1].content).task,/Only set edits_mm2/);
  assert.ok(!JSON.stringify(correction).includes("copied areas"));
  const correctedAgain = ask([first],{reason:"edit_index",source:"bad bar",priorIssues:["repeat"]});
  assert.match(JSON.parse(correctedAgain[1].content).task,/Only set edits_mm2/);
  assert.match(JSON.parse(ask([first,next])[1].content).task,/Only set edits_mm2/);
  const after = ask([first,next,miss]);
  assert.match(JSON.parse(after[1].content).task,/Only set edits_mm2/);
  assert.match(after.at(-2).content,/Lightest feasible so far: round 2/);
});

test("authoring carries source intact, never interpolates a JSON proposal or fixes syntax", () => {
  const source = 'fn main() = bind(x: "value()", body: x)';
  assert.equal(extractProgram(source), source);
  assert.equal(extractProgram("```lese\n"+source+"\n```"), source);
  const broken = source.slice(0,-1);
  assert.equal(extractProgram(broken),broken);
  const missing = 'fn get() = "abc"\nmain() = get()';
  assert.throws(()=>extractProgram(missing),e=>rejection(e,missing).includes("missing the fn"));
  for (const text of ['{"areasMm2":[1,2,3]}', "Here is a program:\n"+source, source+" ".repeat(16385)+"x"])
    assert.throws(()=>extractProgram(text),/Return only/);
});

test("locate syntax errors only after compile rejection; a host failure never becomes a repair prompt", () => {
  const syntax = new Error("node_worker_failed: syntax rejected");
  assert.match(rejection(syntax,'fn main() =\n  let a = "ready"'),/remove all let/);
  assert.match(rejection(syntax,'fn main() = bind(z: ")", body: z'),/1 missing/);
  assert.match(rejection(syntax,'fn main() = "x'),/unclosed string/);
  assert.match(rejection(syntax,'fn main() = "x")'),/unmatched/);
  assert.equal(rejection(syntax,'fn main() = "x" // ('),syntax.message);
  for (const message of ["node_worker_timeout","page.evaluate: truss:context_changed","HTTP 503"])
    assert.throws(()=>rejection(new Error(message),""),{message});
});

test("only physical data is forwarded; incomplete, reordered or inconsistent readbacks fail", () => {
  const row = {
    id:"private",jobId:"private",round:1,pass:true,areasMm2:[5,6,7],memberPeakMPa:[2,4,1],
    volumeCm3:8.000000001,peakMPa:4,maxMm:0.1,
    cases:brief.forcesN.map(forceN=>({forceN,maxMm:0.1,peakMPa:4,energyJ:0.001,criticalBar:1,jobId:"private"})),
  };
  assert.ok(!JSON.stringify(physicalCard(row)).includes("private"));
  assert.equal(physicalCard(row).volumeCm3,row.volumeCm3);
  assert.throws(()=>physicalCard({...row,pass:false}));
  assert.throws(()=>physicalCard({...row,cases:row.cases.slice(1)}));
  assert.throws(()=>physicalCard({...row,cases:[...row.cases].reverse()}));
});

test("post-hoc uniform comparison agrees with the compression force in a symmetric triangle", () => {
  const design = {nodes:[[0,0],[600,0],[300,400]],bars:[[0,1,13],[0,2,23],[1,2,17]],
    pin:0,roller:1,loadNode:2,modulusGPa:69};
  const limits = {forcesN:[[0,-100],[0,-200]],displacementMm:100,stressMPa:25};
  // Two inclined bars support 200 N: 125 N each, so the stress limit requires 5 mm².
  const ref = uniformBenchmark(design,limits);
  assert.ok(Math.abs(ref.areaMm2-5)<1e-10 && Math.abs(ref.volumeCm3-8)<1e-10);
  const discrete = uniformBenchmark(design,{...limits,sectionStockMm2:[20,2,6]});
  assert.equal(discrete.stockAreaMm2,6);
  assert.equal(discrete.stockVolumeCm3,9.6);
  assert.equal(uniformBenchmark(design,{...limits,sectionStockMm2:[4,1]}).stockAreaMm2,undefined);
  assert.equal(uniformBenchmark(design,{...limits,stressMPa:1000}).areaMm2,1);
  assert.equal(uniformBenchmark(design,{...limits,stressMPa:0.01}).withinRange,false);
});
