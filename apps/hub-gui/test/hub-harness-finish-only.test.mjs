import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { runHarness } from "../ui/hub-harness.js";
import { harnessHandoff } from "../ui/hub-harness-handoff.js";
import { checkpointPrograms, dataProgram } from "../ui/shared/harness-checkpoint.js";
import { visitProgram } from "../ui/shared/lese-visit.js";

const tool="solve_truss_3d";
const pool={kind:"harness",solvers:[tool],members:[{id:"fixture",address:"offline",build:"a".repeat(64)}]};
const offer={id:"1".repeat(32),target:{host:"workbench",object:"blank_harness",revision:"0",
  instance:"2".repeat(32),visit:"3".repeat(32)}};
const scope={window:"workbench",epoch:offer.target.visit,session:"4".repeat(32)};
const model="new-reader", source="synthetic decision draft", note="Read the archived measurements.";
const budget={priorAttempts:11,ceiling:12};
const reservationReceipt={revision:6,claim:"22222222-2222-4222-8222-222222222222"};
const tokens={input:100,output:20};
const change={metric:"max_displacement",unit:"mm",limit:8,next:2};
const hash=programs=>createHash("sha256").update(JSON.stringify(programs)).digest("hex");

function archive() {
  const history=[7,6,5,4,3,1].map((mm,i)=>{
    const trial=i+1;
    return {
      trial,base:0,label:"private-label-"+trial,projectId:"private-project",
      modelId:"model-"+trial,versionId:"version-"+trial,jobId:"job-"+trial,workerId:"rust-agent-rpc@fixture",
      input:{tool,nodes:[[0,0,0,true,true,true,0,0,0],[1,0,0,true,true,true,0,0,0],
        [0,1,0,false,false,true,0,-trial,0]],members:[[0,2,1,100],[1,2,1,100]]},
      metrics:{max_displacement:mm/1000,max_stress:trial},readings:[[0,0,0],[0,0,0],[0,-mm/1000,0]],
      inspect:["view_top"],inspected:["view_top"],
    };
  });
  const original={goal:"Peak displacement at most 8 mm. Run at least 6 trials.",model:"old-writer",
    usage:[1,2,3,4,5].map(round=>({round,ms:20,status:200})),history:history.slice(0,3)};
  const programs=checkpointPrograms(original,{activate:"old-driver",observe:"old-reader"},["a","b","c"]);
  const ref={projectId:history[0].projectId,digest:hash(programs)};
  programs.push(dataProgram("Study-resumed.lese",{
    claim:"11111111-1111-4111-8111-111111111111",after:3,digest:ref.digest,change,
  }),{name:"Study-next-activate.lese",source:"next-driver"},{name:"Study-next-observe.lese",source:"next-reader"});
  for (const row of history.slice(3)) programs.push(
    {name:"Study-trial-"+row.trial+".lese",source:"private-trial-"+row.trial},
    dataProgram("Study-receipt-"+row.trial+".lese",row));
  return {original,history,programs,ref,digest:hash(programs)};
}

// No native VM or script evaluation. Feed fixed effects through Hub's actual
// registered controls, including the inventories around the authored actions.
function transport(log, draft) {
  let reply;
  return async function invoke(command,data) {
    if (command==="lese_reply") { reply=data.reply; return; }
    log.commands.push(command);
    if (command==="inspect_study_pool") return structuredClone(pool);
    if (command!=="lese_execute") throw Error("unexpected command");
    const inspecting=data.source===visitProgram("receipt","inspect_services");
    log.sources.push(data.source);
    if (inspecting ? log.sources.length!==1 : data.source!==source) throw Error("unexpected visit");
    if (!inspecting && draft==="syntax") throw Error("lese:admission:syntax");
    let serial=0;
    async function effect(op,args={}) {
      reply=null;
      await data.effects.onmessage({...data.scope,transport_version:1,request_id:++serial,budget_ms:500,
        operation:"gui."+op,arguments:args});
      if (reply?.status!=="ok") throw Error("unexpected bridge reply");
      return reply.value;
    }
    const names=await effect("list");
    log.controls.push(names.slice().sort());
    const targets=new Map();
    const read=name=>effect("observe",{target:targets.get(name)});
    for (const name of names) {
      targets.set(name,await effect("find",{name}));
      await read(name);
    }
    async function act(name,text) {
      const target=await effect("find",{name});
      const expected_revision=(await read(name)).revision;
      if (text===undefined) await effect("click",{target,expected_revision});
      else await effect("set_text",{target,expected_revision,text});
    }
    if (inspecting) await act("inspect_services");
    else {
      if (draft!=="ask") await act("selection",draft==="ineligible"?"1":"6");
      await act("note",note);
      await act(draft==="ask"?"ask":"finish");
    }
    const {value}=await read("receipt");
    for (const name of names) await read(name);
    return JSON.stringify({result:{type:"string",value}});
  };
}

const priorWindow=globalThis.window;
test.before(()=>{globalThis.window={__TAURI__:{core:{Channel:class {}}}};});
test.after(()=>{if (priorWindow===undefined) delete globalThis.window; else globalThis.window=priorWindow;});

function session(t,{finish=budget,draft="finish",proof={},confirmed=true}={}) {
  const saved=archive();
  const log={commands:[],sources:[],controls:[],requests:[],calls:[],events:[],visits:[],messages:[],settled:[]};
  const {trial,projectId,modelId,versionId,jobId,workerId}=saved.history[5];
  const observation=JSON.stringify({trial,projectId,modelId,versionId,jobId,workerId,...proof});
  let port;
  const frame={
    open(channel) {
      port=channel;
      port.ready({verifiedVersions:true,selectionChecks:true,scriptBindings:true});
    },
    send(message) {
      if (message.type!=="pulse") log.messages.push(structuredClone(message));
    },
    async run(scope,source,control) {
      log.visits.push({scope,source,control});
      return observation;
    },
    async settle(message) { log.settled.push(message); return confirmed; },
  };
  const result=runHarness({
    frame,pool,language:"en",goal:"Placeholder only",approvedAt:Date.now(),current:()=>true,
    signal:new AbortController().signal,authoredLese:true,handoff:{resume:saved.ref,finish},
    connection:{model,protocol:"chat"},invoke:transport(log,draft),
    notify:event=>log.events.push(structuredClone(event)),record:call=>log.calls.push(call),
    async request({messages,output,model,onResponse,onUsage}) {
      log.requests.push({messages,output,model});
      if (draft==="transport") throw Error("offline fixture failure");
      onResponse(200,"synthetic-request");
      onUsage(tokens);
      return source;
    },
  });
  t.after(()=>port?.disconnect());

  // Drive the real channel one WB message at a time. A failed step must
  // settle synchronously with receive, not time out later on a heartbeat.
  async function send(type,fields={}) {
    const before=log.messages.length;
    await port.receive(structuredClone({type,...fields}));
    const replies=log.messages.slice(before);
    assert.ok(replies.length<=1,type);
    if (!replies.length) return;
    assert.equal(replies[0].type,"choice");
    return replies[0].choice;
  }
  async function outcome() {
    if (port) assert.equal(log.settled.length,1,"expected a terminal outcome");
    return result;
  }
  async function pair() {
    assert.equal(log.messages[0].type,"begin");
    assert.deepEqual(log.messages[0].grant.handoff,{resume:saved.ref,finish});
    assert.equal(await send("restore",{programs:saved.programs}),true);
    const route=await send("reserve",{offer,peers:pool.members.map(m=>[m.id,m.address])});
    assert.equal(route?.id,offer.id);
    assert.deepEqual(await send("claim",{id:offer.id}),route);
    assert.equal(log.requests.length,0);
  }
  async function reserve() {
    await pair();
    const proposal=await send("reserveDecision",{count:6});
    assert.deepEqual(proposal,{...finish,digest:saved.digest,model});
    assert.equal(log.requests.length,0,"offering a reservation is not approval");
    return {...proposal,...reservationReceipt};
  }
  async function decide() {
    const reservation=await reserve();
    return send("decide",{count:6,reservation});
  }
  async function select() {
    assert.deepEqual(await decide(),{action:"finish",selection:6,note});
    assert.deepEqual(await send("script",{stage:"selection",scope}),{op:"observed",result:observation});
    return send("authorize",{stage:"selection",observation});
  }
  return {saved,log,send,pair,reserve,decide,select,outcome};
}

const final={selection:6,count:6};
function checkCalls(log,count) {
  assert.equal(log.requests.length,count);
  assert.deepEqual(log.calls.map(c=>[c.round,c.model]),count ? [[12,model]] : []);
  assert.deepEqual(log.events.filter(e=>e.phase==="planning").map(e=>e.round),count ? [12] : []);
  const newWork=["drivers","proposal","project","preview","save","solve","verify","verified","viewport"];
  assert.deepEqual(log.events.filter(e=>newWork.includes(e.phase)),[]);
  assert.ok(!log.messages.some(m=>m.choice?.action==="solve"));
}

test("six verified rows, 11/12: reserve, decide once, observe even the last selection and archive only finish",async t=>{
  const {saved,log,select,send,outcome}=session(t);
  assert.equal(await select(),true);
  checkCalls(log,1);
  const restored=log.events.find(e=>e.phase==="restored");
  assert.deepEqual(restored,{phase:"restored",goal:"Peak displacement at most 2 mm. Run at least 6 trials.",
    change,history:saved.history,model:saved.original.model,calls:11,ceiling:12});
  const request=log.requests[0];
  assert.equal(request.model,model);
  assert.equal(request.output,"lese");
  assert.deepEqual(request.messages.map(m=>m.role),["system","user"]);
  assert.match(request.messages[0].content,/final decision only/i);
  const context=JSON.parse(request.messages[1].content);
  assert.equal(context.goal,restored.goal);
  assert.equal(context.limits.solvesLeft,0);
  assert.equal(context.limits.callsIncludingThis,1);
  assert.deepEqual(context.verified.map(r=>[r.trial,r.readings,r.inspected]),
    saved.history.map(r=>[r.trial,r.readings,r.inspected]));
  assert.deepEqual(context.verified.map(r=>r.checks[0].within),[false,false,false,false,false,true]);
  assert.doesNotMatch(JSON.stringify(request.messages),
    /private-|old-driver|old-writer|next-driver|job-\d|version-\d|rust-agent-rpc|Placeholder/);
  assert.deepEqual(log.controls,[["inspect_services","receipt"],["ask","finish","note","receipt","selection"]]);
  assert.deepEqual(log.sources,[visitProgram("receipt","inspect_services"),source]);
  assert.deepEqual(log.commands,["lese_execute","inspect_study_pool","lese_execute"]);
  assert.deepEqual(log.visits,[{scope,source:visitProgram("receipt"),control:undefined}]);
  const {ms}=log.calls[0];
  assert.ok(Number.isSafeInteger(ms) && ms>=0);
  assert.deepEqual(await send("finalArchive",final),{
    programs:[{name:"Study-finish.lese",source}],call:{round:12,ms,status:200,tokens},
  });
  assert.deepEqual(log.settled,[]);
  assert.equal(await send("finalSaved",final),true);
  assert.deepEqual(log.settled,[]);
  await send("end",{phase:"done"});
  const result=await outcome();
  assert.equal(result.phase,"done");
  assert.equal(result.selection,6);
  assert.equal(result.jobs,6);
  assert.deepEqual(result.history,saved.history);
  assert.deepEqual(result.previous,{goal:saved.original.goal,model:saved.original.model,count:3,
    usage:saved.original.usage,change,decisionRecovery:{digest:saved.digest,...budget,model}});
  checkCalls(log,1);
});

test("a budget must allow exactly one decision within 12 and cover at least five old calls plus four more",async t=>{
  for (const finish of [{priorAttempts:11,ceiling:11},{priorAttempts:10,ceiling:12},
    {priorAttempts:12,ceiling:13},{priorAttempts:10.5,ceiling:11.5}]) {
    const s=session(t,{finish});
    assert.deepEqual(s.log.messages,[]);
    assert.equal((await s.outcome()).issue,"checkpoint_invalid");
    checkCalls(s.log,0);
  }
  const s=session(t,{finish:{priorAttempts:8,ceiling:9}});
  await s.send("restore",{programs:s.saved.programs});
  const result=await s.outcome();
  assert.equal(result.phase,"failed");
  assert.equal(result.issue,"decision_budget");
  assert.equal(result.jobs,0);
  assert.deepEqual(s.log.commands,[]);
  checkCalls(s.log,0);
});

test("partial, already claimed or already completed archives cannot start another decision",async t=>{
  for (const alter of [
    files=>files.slice(0,13),
    files=>[...files,dataProgram("Study-decision.lese",{})],
    files=>[...files,{name:"Study-finish.lese",source},dataProgram("Study-completed.lese",final)],
  ]) {
    const s=session(t);
    await s.send("restore",{programs:alter(s.saved.programs)});
    assert.equal((await s.outcome()).issue,"checkpoint_invalid");
    assert.deepEqual(s.log.commands,[]);
    checkCalls(s.log,0);
  }
});

test("missing, stale or substituted decision receipts never reach the planner",async t=>{
  for (const patch of [null,{revision:5},{revision:7},{claim:"stale"},{model:"old-writer"},
    {digest:"f".repeat(64)},{priorAttempts:10},{ceiling:11},{extra:true}]) {
    const s=session(t);
    const receipt=await s.reserve();
    const reservation=patch && {...receipt,...patch};
    assert.equal(await s.send("decide",{count:6,reservation}),undefined);
    const result=await s.outcome();
    assert.equal(result.phase,"failed");
    assert.ok(["checkpoint_invalid","shape"].includes(result.issue),result.issue);
    assert.equal(result.archivedThrough,6);
    assert.deepEqual(s.log.visits,[]);
    checkCalls(s.log,0);
  }
});

test("the handoff itself rejects a reused confirmation, a new trial and an unrecorded finish",async()=>{
  const saved=archive(), history=[];
  const handoff=harnessHandoff({
    pool,connection:{model},authoredLese:true,handoff:{resume:saved.ref,finish:budget},
    notify(){},record(){assert.fail("no request entered");},
  },[tool],history);
  const invalid={message:"harness:checkpoint_invalid"};
  assert.throws(handoff.reserveDecision,invalid);
  await handoff.restore(saved.programs,()=>{});
  assert.deepEqual(history,saved.history);
  const details=handoff.reserveDecision();
  assert.deepEqual(details,{digest:saved.digest,...budget,model});
  const receipt={...details,...reservationReceipt};
  details.model="another";
  assert.throws(handoff.finalPrograms,invalid);
  handoff.confirmDecision(receipt);
  assert.throws(()=>handoff.confirmDecision(receipt),invalid);
  for (const denied of [handoff.reserveDecision,handoff.trialPrograms,handoff.recorded,handoff.finalPrograms])
    assert.throws(denied,invalid);
  assert.equal(handoff.recordedThrough(),6);
});

test("a sixth-row mismatch or unconfirmed reservation write ends the visit before any model request",async t=>{
  for (const issue of ["result_mismatch","checkpoint_write"]) {
    const s=session(t);
    const mismatch=issue==="result_mismatch";
    if (!mismatch) await s.reserve();
    await s.send("issue",{issue,...(mismatch && {mismatchTrial:6})});
    await s.send("end",{phase:"failed"});
    const result=await s.outcome();
    assert.equal(result.phase,"failed");
    assert.equal(result.issue,issue);
    assert.equal(result.mismatchTrial,mismatch?6:undefined);
    assert.equal(result.jobs,mismatch?0:6);
    assert.equal(result.archivedThrough,mismatch?undefined:6);
    checkCalls(s.log,0);
  }
});

test("cannot skip or repeat reserveDecision, change the count, or submit a trial",async t=>{
  for (const [reserve,type,count] of [
    [false,"decide",6],[false,"reserveDecision",5],[true,"reserveDecision",6],
    [true,"decide",5],[true,"trialArchive",6],[true,"trialArchive",7],
  ]) {
    const s=session(t);
    const reservation=reserve ? await s.reserve() : await s.pair();
    assert.equal(await s.send(type,{count,reservation}),undefined);
    const result=await s.outcome();
    assert.equal(result.phase,"failed");
    assert.equal(result.issue,"unconfirmed");
    assert.equal(result.jobs,6);
    checkCalls(s.log,0);
  }
});

test("no second request for a syntax error, an ineligible choice, transport loss or an ask",async t=>{
  for (const [draft,issue] of [
    ["syntax","lese_proposal_syntax:entry"],["ineligible","limit_exceeded:1:max_displacement"],
    ["transport","provider"],["ask",undefined],
  ]) {
    const s=session(t,{draft});
    assert.equal(await s.decide(),undefined);
    const result=await s.outcome();
    assert.equal(result.phase,draft==="ask"?"stopped":"failed",draft);
    if (draft==="ask") assert.equal(result.reason,"ask");
    assert.equal(result.issue,issue,draft);
    assert.equal(result.archivedThrough,6);
    assert.deepEqual(s.log.visits,[]);
    await s.send("reserveDecision",{count:6});
    checkCalls(s.log,1);
  }
});

test("a consumed reservation cannot be replayed or converted to a prepare or trial archive",async t=>{
  for (const type of ["decide","script","trialArchive","finalArchive"]) {
    const s=session(t);
    const reservation=await s.reserve();
    assert.equal((await s.send("decide",{count:6,reservation})).action,"finish");
    const messages={decide:{count:6,reservation},script:{stage:"prepare",scope},trialArchive:{count:7},finalArchive:final};
    assert.equal(await s.send(type,messages[type]),undefined);
    const result=await s.outcome();
    assert.equal(result.phase,"failed");
    assert.equal(result.issue,type==="script"?"unconfirmed":"selection_unconfirmed",type);
    assert.deepEqual(s.log.visits,[]);
    checkCalls(s.log,1);
  }
});

test("the selected trial must be independently observed with its own version and job",async t=>{
  for (const proof of [{trial:5},{jobId:"job-5"},{versionId:"version-5"},{projectId:"elsewhere"}]) {
    const s=session(t,{proof});
    assert.equal(await s.select(),undefined);
    const result=await s.outcome();
    assert.equal(result.phase,"failed");
    assert.equal(result.issue,"selection_unconfirmed");
    assert.equal(result.archivedThrough,6);
    checkCalls(s.log,1);
  }
});

test("a missing or mismatched save acknowledgement or a lost settlement is not success",async t=>{
  for (const fault of ["missing","wrong selection","lost settlement"]) {
    const s=session(t,{confirmed:fault!=="lost settlement"});
    assert.equal(await s.select(),true);
    assert.equal((await s.send("finalArchive",final)).programs.length,1);
    if (fault!=="missing") await s.send("finalSaved",{...final,selection:fault==="wrong selection"?5:6});
    await s.send("end",{phase:"done"});
    const result=await s.outcome();
    assert.equal(result.phase,"failed");
    assert.equal(result.issue,fault==="lost settlement"?"selection_unconfirmed":"unconfirmed");
    assert.equal(result.archivedThrough,6);
    checkCalls(s.log,1);
  }
});
