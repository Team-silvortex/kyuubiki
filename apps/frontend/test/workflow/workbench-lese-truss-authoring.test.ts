import assert from "node:assert/strict";
import test from "node:test";
import { createTrussAuthoring } from "../../src/lib/scripting/leselang-truss-authoring.ts";
import { checkTrussBrief, instrumentRack, trussChoice, type TrussTrial } from "../../../desktop-shared/src/truss-study.ts";

const brief = checkTrussBrief({spanMm:600, loadPointMm:[300,180], modulusGPa:69,
  displacementMm:0.35, stressMPa:35, forcesN:[[0,-150],[40,-110]], calls:3});
const initial = {nodes_mm:"[[0,0],[600,0],[300,180]]", boundary:"[0,1,2,69]",
  members:"[[0,1,10],[0,2,10],[1,2,10]]"};
const context = {commit(fn:()=>void) { fn(); }};
type Grant = Record<string, {
  read(): { value:string; enabled:boolean };
  setText(value:string, ctx:typeof context):void;
  click(ctx:typeof context):void;
}>;

// Fake physics only for the grant state machine. No host mutations until the
// bridge's fresh receipt is returned, even if a program fails after its click.
function rehearsal({spec=brief, crash=false, partial=false}={}) {
  const history: TrussTrial[] = [];
  let active = true, finished = false;
  const session = createTrussAuthoring(spec, {
    async advance(decide) {
      const {proposal,call} = await decide() as {proposal:unknown;call:number};
      assert.equal(call,history.length+1);
      const design = trussChoice(proposal,spec,history)!;
      const area = design.bars[0][2];
      const trial = {design, results:spec.forcesN.slice(partial ? 1 : 0).map((_,i) => ({
        projectId:"private_project", modelId:"private_model", versionId:"v"+i, jobId:"j"+i, workerId:"agent",
        version:i+1, maxMm:2/area, peakMPa:20, criticalBar:1, energyJ:0.001,
        stressesMPa:design.bars.map((_,k)=>[-3,-20,10][k]??0),
      }))};
      history.push(trial);
      if (crash) throw Error("uncertain");
      return trial;
    },
    async finish() { finished = true; },
  }, () => { if (!active) throw Error("takeover"); });
  const controls = (layout: "members" | "fan_mm2" | "chains_mm2" = "members") => session.controls(layout) as unknown as Grant;
  const issue = (fields:Record<string,string>, action="run_cases") => {
    const c = controls("fan_mm2" in fields ? "fan_mm2" :
      "chains_mm2" in fields || "nearby" in fields ? "chains_mm2" : "members");
    assert.equal(c[action].read().enabled,false);
    for (const [key,value] of Object.entries(fields)) c[key].setText(value,context);
    assert.equal(c[action].read().enabled,true);
    c[action].click(context);
    assert.equal(c[action].read().enabled,false);
    return c.receipt.read().value;
  };
  async function advance(fields:Record<string,string>) {
    await session.confirm(issue(fields));
    assert.equal(session.next,"read");
    const c = controls();
    assert.deepEqual(Object.keys(c),["receipt"]);
    const info = c.receipt.read().value;
    assert.ok(!info.includes("private_"));
    await session.confirm(info);
    return JSON.parse(info);
  }
  return {session, controls, issue, advance, history, stop() { active=false; }, finished:()=>finished};
}

test("a proximity sketch is exclusive, includes the boundary and never silently repairs geometry",async()=>{
  const {history,controls,issue,advance}=rehearsal();
  const {nodes_mm,boundary}=initial;
  assert.equal(controls().nearby,undefined);
  for (const [chosen,other] of [["nearby","chains_mm2"],["chains_mm2","nearby"]]) {
    const c=controls("chains_mm2");
    c[chosen].setText("[600,10]",context);
    assert.equal(c[other].read().enabled,false);
    assert.throws(()=>c[other].setText("[]",context),/field/);
    assert.equal(c.run_cases.read().enabled,false);
  }
  for (const nearby of ["[600]","[0,10]","[600,-1]","[1e999,10]","[600,10,1]","[[600],10]"])
    assert.equal(JSON.parse(issue({nodes_mm,boundary,nearby})).issue,"nearby");
  for (const bad of ["[0,1,2]","[[0,0],[600,0],[1e999,2]]",JSON.stringify(Array(13).fill([0,0]))])
    assert.equal(JSON.parse(issue({nodes_mm:bad,boundary,nearby:"[600,10]"})).issue,"nodes");
  assert.deepEqual(JSON.parse(issue({nodes_mm,boundary,nearby:"[599.999,10]"})).segments,[2,2]);
  assert.equal(JSON.parse(issue({nodes_mm:"[[0,0],[600,0],[300,180],[300,-180]]",
    boundary,nearby:"[600,10]"})).issue,"crossing_members");
  assert.equal(history.length,0);
  await advance({nearby:"[600,10]",nodes_mm,boundary});
  assert.deepEqual(history[0].design.bars,JSON.parse(initial.members));
  assert.equal(controls().nearby,undefined);
});

test("proximity uses the same stock, service window and complete eight-case grant as explicit strokes",async()=>{
  const spec=instrumentRack(true);
  const {history,issue,advance}=rehearsal({spec});
  const locked={nodes_mm:JSON.stringify([[0,0],[spec.spanMm,0],spec.loadPointMm,...spec.otherJointsMm!]),
    boundary:"[0,1,2,69]"};
  assert.equal(JSON.parse(issue({...locked,nearby:"[300,31]"})).issue,"section_stock");
  assert.equal(JSON.parse(issue({...locked,nearby:"[1200,32]"})).issue,"bars");
  const constrained=rehearsal({spec:{...instrumentRack(),clearanceMm:[555,0,645,118]}});
  assert.equal(JSON.parse(constrained.issue({...locked,nearby:"[300,32]"})).issue,"clearance_member");
  assert.equal(constrained.history.length,0);
  assert.equal(history.length,0);
  await advance({...locked,nearby:"[300,32]"});
  assert.equal(history[0].results.length,8);
  const {bars,nodes}=history[0].design;
  assert.equal(bars.length,19);
  assert.deepEqual(bars,nodes.flatMap(([x,y],i)=>nodes.flatMap(([u,v],j)=>
    i<j && Math.hypot(x-u,y-v)<=300 ? [[i,j,32]] : [])));
});

test("one grant cannot use an old read, skip the click, rewrite a field or dispatch twice",async () => {
  const {session,controls,issue,history} = rehearsal();
  const c = controls();
  c.boundary.setText(initial.boundary,context);
  assert.throws(()=>c.boundary.setText(initial.boundary,context),/field/);
  assert.throws(()=>c.run_cases.click(context),/missing_fields/);
  await assert.rejects(session.confirm(c.receipt.read().value),/not_prepared/);
  const stale = issue(initial);
  const replacement = issue(initial);
  assert.notEqual(stale,replacement);
  assert.throws(()=>c.receipt.read(),/expired/);
  await assert.rejects(session.confirm(stale),/receipt/);
  await assert.rejects(session.confirm(replacement),/receipt/);
  assert.equal(history.length,0);
  const fresh = issue(initial);
  const committed = session.confirm(fresh);
  assert.throws(controls,/inactive/);
  await committed;
  await assert.rejects(session.confirm(fresh),/receipt/);
  assert.equal(history.length,1);
  assert.equal(session.next,"read");
});

test("reject a wrong material, missing joints, crossings and a member bypassing a joint before modelling", () => {
  const {issue,history} = rehearsal();
  for (const [fields,expected] of [
    [{boundary:"[0,1,2,42]"},"stiffness"],
    [{nodes_mm:"[[0,0],[600,0],[310,180]]"},"loadPoint"],
    [{members:"[[0,1,1],[0,2,2],[1,0,3]]"},"duplicate"],
    [{members:"[[0,1,1],[0,2,2]]"},"bars"],
    [{nodes_mm:"[[0,0],[600,0],[300,180],[500,180]]",
      members:"[[0,1,10],[0,2,10],[1,3,10],[2,3,10],[1,2,10],[0,3,10]]"},"crossing_members"],
    [{nodes_mm:"[[0,0],[600,0],[300,180],[300,0]]",
      members:"[[0,1,10],[0,2,10],[1,2,10],[0,3,10],[2,3,10]]"},"joint_inside_member"],
  ] as const) {
    const reply = JSON.parse(issue({...initial,...fields}));
    assert.equal(reply.status,"invalid");
    assert.equal(reply.issue,expected);
    if (expected==="crossing_members") assert.deepEqual(reply.crossing,[[1,2],[0,3]]);
    else assert.ok(!Object.hasOwn(reply,"crossing"));
    if (expected==="joint_inside_member") assert.deepEqual(reply.member,[0,1]);
    if (expected==="duplicate") assert.deepEqual(reply.member,[1,0]);
  }
  assert.equal(history.length,0);
});

test("a rejected bar identifies only the endpoints, including corner contact, before mutation",()=>{
  const spec=checkTrussBrief({...brief,clearanceMm:[100,60,120,80]});
  const {history,issue}=rehearsal({spec});
  const reply=JSON.parse(issue(initial));
  assert.equal(reply.issue,"clearance_member");
  assert.deepEqual(reply.member,[0,2]);
  assert.equal(history.length,0);
});

test("author paths expand in order without auto-closing, deduplicating, or repairing invalid designs",async()=>{
  const spec=checkTrussBrief({...brief,sectionStockMm2:[8,10,12]});
  const {session,controls,issue,history,advance}=rehearsal({spec});
  const {nodes_mm,boundary}=initial;
  const card=controls("chains_mm2");
  assert.ok(!card.members && !card.fan_mm2);
  const repeated=JSON.stringify(Array.from({length:12},(_,i)=>[i%2?8:10,0,1,2,0]));
  const expanded=JSON.parse(issue({nodes_mm,boundary,chains_mm2:repeated}));
  assert.equal(expanded.issue,"bars");
  assert.deepEqual(expanded.segments,[36,3]);
  assert.equal(history.length,0);
  for (const [chains_mm2,code] of [
    ["[[10,0,1,2]]","bars"],
    ["[[10,0,1,2],[10,2,1]]","duplicate"],
    ["[[10,0,1],[12,2]]","chain"],
    ["[[10,0,1,2,3]]","indices"],
    ["[[10,0,1,2],[11,0,2]]","section_stock"],
    [JSON.stringify([[10,...Array(34).fill(0)]]),"bars"],
  ]) {
    const failed=JSON.parse(issue({nodes_mm,boundary,chains_mm2}));
    assert.equal(failed.issue,code);
    if (chains_mm2==="[[10,0,1,2]]") assert.deepEqual(failed.segments,[2,2]);
    assert.equal(history.length,0);
    assert.equal(session.preview(JSON.stringify(failed)),undefined);
    await assert.rejects(session.confirm(JSON.stringify(failed)),{message:"truss:"+code});
    assert.equal(history.length,0);
  }
  const first=await advance({nodes_mm,boundary,chains_mm2:"[[8,0,1,2],[12,2,0]]"});
  assert.deepEqual(history[0].design.bars,[[0,1,8],[1,2,8],[2,0,12]]);
  assert.deepEqual(first.areasMm2,[8,8,12]);
  assert.deepEqual(first.memberPeakMPa,[3,20,10]);
  assert.throws(()=>controls("chains_mm2"),/layout/);
  await advance({areas_mm2:"[12,8,10]"});
  assert.deepEqual(history[1].design.bars,[[0,1,12],[1,2,8],[2,0,10]]);
});

test("a fan uses the declared cycle and pivot; it cannot bypass geometry, area or revision checks",async ()=>{
  const spec = checkTrussBrief({...brief,sectionStockMm2:[8,10,12]});
  const {controls,issue,advance,history} = rehearsal({spec});
  const fields = {nodes_mm:"[[0,0],[600,0],[300,180],[500,180]]",boundary:initial.boundary};
  assert.equal(controls().fan_mm2,undefined);
  assert.equal(controls("fan_mm2").members,undefined);
  for (const [fan_mm2,issueCode] of [
    ["[1,10,8,[0,2,3]]","fan_cycle"],["[1,10,8,[0,2,3,2]]","fan_cycle"],
    ["[1,10,8,[0,2,3,4]]","fan_cycle"],["[1,10,8,[0,2,3,1],2]","fan_cycle"],
    ["[3.5,10,8,[0,2,3,1]]","fan_pivot"],["[1,10,7,[0,2,3,1]]","section_stock"],
    ["[1,10,8,[0,2,1,3]]","crossing_members"],
  ]) assert.equal(JSON.parse(issue({...fields,fan_mm2})).issue,issueCode);
  assert.equal(history.length,0);
  await advance({...fields,fan_mm2:"[1,10,8,[0,2,3,1]]"});
  assert.deepEqual(history[0].design.bars,[[0,2,10],[2,3,10],[3,1,10],[1,0,10],[1,2,8]]);
  assert.throws(()=>controls("fan_mm2"),/layout/);
  await advance({edits_mm2:"[1,[4,12]]"});
  assert.deepEqual(history[1].design.bars[4],[1,2,12]);
  assert.deepEqual(history[0].design.bars[4],[1,2,8]);
});

test("revisions are only unlocked after a read; keep the lightest feasible trial, not the last one",async () => {
  const {advance,session,history,controls,issue,finished} = rehearsal();
  const row = await advance(initial);
  assert.deepEqual(row.memberPeakMPa,[3,20,10]);
  assert.equal(row.cases.length,2);
  assert.equal(session.next,"revise");
  assert.equal(controls().finish,undefined);
  assert.equal(controls().winner,undefined);
  assert.equal(JSON.parse(issue({areas_mm2:"[10,10,10]"})).issue,"repeat");
  assert.equal(JSON.parse(issue({areas_mm2:"[2,2]"})).issue,"resize");
  assert.equal((await advance({areas_mm2:"[8,8,8]"})).pass,true);
  assert.equal((await advance({areas_mm2:"[4,4,4]"})).pass,false);
  assert.equal(controls().run_cases,undefined);
  assert.throws(session.result,/unfinished/);
  for (const winner of ["0","1","3"]) {
    assert.equal(JSON.parse(issue({winner},"finish")).status,"invalid");
  }
  await session.confirm(issue({winner:"2"},"finish"));
  assert.equal(session.result().best,2);
  assert.equal(session.next,"done");
  assert.equal(history.length,3);
  assert.equal(finished(),true);
});

test("a fully infeasible study has no winner, not a fabricated best design",async () => {
  const {advance,session,issue} = rehearsal({spec:{...brief,calls:1,stressMPa:15}});
  assert.equal((await advance(initial)).pass,false);
  await session.confirm(issue({winner:"0"},"finish"));
  assert.equal(session.result().best,null);
});

test("optional section inventory is immutable during authoring and checked for every design",async () => {
  for (const stock of [[],[1,1],[0],[10001],[NaN],[Infinity],["10"],null,Array.from({length:257},(_,i)=>i+1)]) {
    assert.throws(()=>checkTrussBrief({...brief,sectionStockMm2:stock}),/section_stock/);
  }
  const spec = checkTrussBrief({...brief,sectionStockMm2:[10,6.5,12]});
  const {advance,issue,history} = rehearsal({spec});
  spec.sectionStockMm2!.push(7);
  assert.equal(JSON.parse(issue({...initial,members:"[[0,1,7],[0,2,10],[1,2,10]]"})).issue,"section_stock");
  assert.equal(history.length,0);
  await advance(initial);
  assert.equal(JSON.parse(issue({areas_mm2:"[10,6.50001,12]"})).issue,"section_stock");
  assert.equal(history.length,1);
  assert.deepEqual((await advance({areas_mm2:"[10,6.5,12]"})).areasMm2,[10,6.5,12]);
  assert.equal(history.length,2);
});

test("a single stock size can establish a feasible reference, not overwrite the initial proposal",async ()=>{
  const spec = checkTrussBrief({...brief,sectionStockMm2:[4,6,12]});
  const {controls,advance,history,issue} = rehearsal({spec});
  assert.equal(controls().uniform_mm2,undefined);
  const first = await advance({...initial,members:"[[0,1,4],[0,2,4],[1,2,4]]"});
  assert.equal(first.pass,false);
  for (const [value,code] of [["5","section_stock"],["4","repeat"],["[6]","area"],["6,12","area"]]) {
    assert.equal(JSON.parse(issue({uniform_mm2:value})).issue,code);
  }
  const grant = controls();
  grant.uniform_mm2.setText("12",context);
  for (const name of ["areas_mm2","edits_mm2"]) {
    assert.equal(grant[name].read().enabled,false);
    assert.throws(()=>grant[name].setText("[4,4,4]",context),/field/);
  }
  const second = await advance({uniform_mm2:"12"});
  assert.equal(second.pass,true);
  assert.deepEqual(second.areasMm2,[12,12,12]);
  assert.equal(controls().uniform_mm2,undefined);
  assert.deepEqual(history[0].design.bars.map(b=>b[2]),[4,4,4]);
  assert.deepEqual((await advance({edits_mm2:"[2,[1,6]]"})).areasMm2,[12,6,12]);
});

test("sparse edits can branch from an older trial, never merge with or change the latest",async () => {
  const {controls,advance,history,issue} = rehearsal({spec:{...brief,sectionStockMm2:[4,8,10,12]}});
  assert.equal(controls().edits_mm2,undefined);
  await advance(initial);
  await advance({areas_mm2:"[4,12,8]"});
  const before = structuredClone(history);
  for (const [edits_mm2,expected] of [
    ["[0,[1,4]]","edit_base"],["[3,[1,4]]","edit_base"],["[1.5,[0,4]]","edit_base"],
    ["[[1],[0,4]]","edit_base"],["[1]","edit_count"],["[1,[1,4,5]]","edit_pair"],["[1,[3,8]]","edit_index"],
    ["[2,[0,4],[0,8]]","edit_duplicate"],["[1,[0,7]]","section_stock"],
    ["[[2,[0,10]]]","edit_wrapper"],["[[2,0,10]]","edit_wrapper"],["[1,0,10]","repeat"],
    ["[2,0,7]","section_stock"],["[2,-1,4]","edit_index"],["[2,1,[4]]","edit_pair"],
    ["[1,[0,10]]","repeat"],["[2,[0,10],[1,10],[2,10]]","repeat"],
  ]) assert.equal(JSON.parse(issue({edits_mm2})).issue,expected);
  for (const [a,b] of [["edits_mm2","areas_mm2"],["areas_mm2","edits_mm2"]]) {
    const c = controls();
    c[a].setText("[1,[0,12]]",context);
    assert.equal(c[b].read().enabled,false);
    assert.throws(()=>c[b].setText("[10,10,10]",context),/field/);
  }
  const row = await advance({edits_mm2:"[1,[0,8],[2,4]]"});
  assert.deepEqual(row.areasMm2,[8,10,4]);
  assert.deepEqual(history.slice(0,2),before);
});

test("a single numeric change branches from the explicit round, not the last or best trial", async()=>{
  const {advance,history}=rehearsal();
  await advance(initial);
  await advance({areas_mm2:"[6,8,6]"});
  const old=structuredClone(history);
  const third=await advance({edits_mm2:"[1,0,9]"});
  assert.deepEqual(third.areasMm2,[9,10,10]);
  assert.deepEqual(history.slice(0,2),old);
});

test("a tied volume selects the same first passing design the editor displays",async () => {
  const {advance,session,issue} = rehearsal({spec:{...brief,calls:2}});
  const a = await advance({...initial,members:"[[0,1,10],[0,2,8],[1,2,12]]"});
  const b = await advance({areas_mm2:"[10,12,8]"});
  assert.equal(a.volumeCm3,b.volumeCm3);
  assert.equal(JSON.parse(issue({winner:"2"},"finish")).issue,"select_first");
  await session.confirm(issue({winner:"1"},"finish"));
  assert.equal(session.result().best,1);
});

test("human intervention, ambiguous writes and partial load matrices cannot silently restart",async () => {
  const user = rehearsal();
  const prepared = user.issue(initial);
  user.stop();
  await assert.rejects(user.session.confirm(prepared),/takeover/);
  assert.equal(user.history.length,0);
  for (const flags of [{crash:true},{partial:true}]) {
    const {session,issue,history,controls} = rehearsal(flags);
    await assert.rejects(session.confirm(issue(initial)),/uncertain|unfinished/);
    assert.equal(session.next,null);
    assert.throws(controls,/inactive/);
    assert.throws(session.result,/unfinished/);
    assert.equal(history.length,1);
  }
});
