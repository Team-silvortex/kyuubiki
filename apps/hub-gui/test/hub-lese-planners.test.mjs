import assert from "node:assert/strict";
import test from "node:test";
import { studyAuthor, planningStop } from "../ui/hub-lese-author.js";
import { beamAuthorMessages } from "../ui/hub-lese-beam-card.js";
import { leseBeam } from "../ui/shared/beam-mission.js";
import { fieldMission } from "../ui/shared/field-mission.js";
import { standMission } from "../ui/shared/stand-mission.js";
import { instrumentRack, trussLeseStudy } from "../ui/shared/truss-study.js";
import { rackProgramStages } from "../ui/shared/lese-study-assets.js";
import { PlannerHandoffError, splitPlannerReply, studyPlanners, validModelPair } from "../ui/hub-lese-planners.js";
import { studyUsage, studyMeterRow } from "../ui/hub-study-usage.js";
import { loadHubAssistantSettings, persistHubAssistantSettings } from "../ui/hub-storage.js";
import { savedModelTransport, credentialBinding } from "../ui/hub-model-credentials.js";

const primary="family/fast:v1", partner="family/detail+2";

test("the live meter and exported ledger agree on complete and incomplete token counts", () => {
  const calls = [
    {model:primary, round:1, status:200, ms:750, tokens:{input:20,output:7}},
    {model:partner, round:2, status:200, ms:250, tokens:{input:10,output:5}},
  ];
  const options = {protocol:"chat", partner, compactReview:true};
  assert.deepEqual(studyMeterRow(calls, options), {
    protocol:"chat", count:2, status:200, partner:true, review:true,
    models:primary+" × 1 → "+partner+" × 1", ms:1000, tokens:{input:30,output:12},
  });
  for (const tokens of [undefined, {input:2}, {input:-1,output:3}, {input:Number.MAX_SAFE_INTEGER,output:1}]) {
    const partial = [{...calls[0], tokens}, calls[1]];
    assert.equal(studyMeterRow(partial, options).tokens, undefined);
    assert.equal(studyUsage(partial).counts, undefined);
  }
  const rejected = studyMeterRow([{...calls[0], status:429, tokens:undefined}], {protocol:"chat"});
  assert.equal(rejected.status, 429);
  assert.equal(rejected.tokens, undefined);
  assert.equal(rejected.models, undefined);
  assert.equal(rejected.review, false);
});
const source="fn main() = true";
const delegate="// @next-model partner\n";
const handBack="// @next-model primary\n";
const profile={baseUrl:"https://models.example/v1",model:primary,protocol:"chat"};

function trial(reply,{ stages=["support","load"], limit=stages.length+3, dual=true }={}) {
  const calls=[], usage=[], controller=new AbortController();
  let jobs=0, current=true;
  const connection=Object.freeze({...profile,savedRevision:"test-revision"});
  const author=studyAuthor({
    connection,brief:-3,partner:dual?partner:undefined,verifiedJobs:()=>jobs,
    active:()=>current,signal:controller.signal,record:entry=>usage.push(entry),onAttempt(){},
    async request({baseUrl,protocol,savedRevision,model,messages,signal,onResponse,onUsage}) {
      assert.equal(baseUrl,profile.baseUrl);
      assert.equal(protocol,profile.protocol);
      assert.equal(savedRevision,connection.savedRevision);
      assert.equal(signal.aborted,false);
      calls.push({model,messages});
      const result=await reply(calls.length);
      onResponse(200,"test-request");
      onUsage({input:20,output:10});
      return result;
    },
  },beamAuthorMessages,limit,leseBeam.reuse,stages);
  return {author,calls,usage,controller,setJobs:value=>{jobs=value;},takeover:()=>{current=false;}};
}

test("a cold planner gets the checked beam reading, not the other chat, host or project identities",async()=>{
  const {author,usage,calls,setJobs}=trial(i=>(i===9?delegate:"")+source,{stages:leseBeam.programs,limit:leseBeam.modelLimit});
  for (const stage of leseBeam.programs.slice(0,-1)) author.accept(await author.write(stage,[]));
  setJobs(1);
  const reading={tipMm:-1.8115942028985508,peakStressMPa:18.75,jobId:"hidden-job",projectId:"hidden-project"};
  const resize=await author.write("resize",[reading]);
  author.accept(resize);
  const {model,messages}=calls.at(-1);
  assert.equal(model,partner);
  assert.equal(messages.length,2);
  assert.equal(JSON.parse(messages[1].content).measured.peakStressMPa,18.75);
  const checkpoint=JSON.parse(messages[0].content.split("Hub handoff (outside Lese): ")[1].split("\n")[0]);
  assert.deepEqual(checkpoint,{role:"partner",acceptedPrograms:leseBeam.programs.slice(0,-1),verifiedJobs:1,
    current:"resize",next:null,remainingCallsIncludingThis:leseBeam.modelLimit-9});
  assert.doesNotMatch(JSON.stringify(messages),/hidden-|models\.example|test-revision|family\/|test-request|fn main\(\) = true/);
  for (const stage of leseBeam.reuse) author.accept(await author.write(stage,[]));
  assert.equal(calls.length,10);
  assert.equal(author.programs.length,10);
  assert.ok(author.programs.every(p=>p.source===source));
  const ledger=studyUsage(usage,[],{model:primary,partner,programs:author.programs});
  assert.equal(ledger.models,primary+" × 9 → "+partner+" × 1");
  assert.deepEqual(ledger.counts,{input:200,output:100});
  assert.doesNotMatch(JSON.stringify(ledger),/test-request|test-revision/);
});

test("a failed draft cannot redirect a correction, consume a fresh stage or revive a stale proposal",async()=>{
  const {author,calls,usage}=trial(i=>(i===1?delegate:"")+source);
  const first=await author.write("support",[]);
  await assert.rejects(author.write("load",[]),PlannerHandoffError);
  assert.equal(calls.length,1);
  const revised=await author.write("support",[],{issue:"clamp_end"});
  assert.throws(()=>author.accept(first),PlannerHandoffError);
  assert.equal(calls[1].messages[2].content,source);
  author.accept(revised);
  author.accept(await author.write("load",[]));
  assert.deepEqual(calls.map(c=>c.model),[primary,primary,primary]);
  const review=()=>studyUsage(usage,["clamp_end"],{model:primary,partner,programs:author.programs});
  assert.equal(review().models,primary+" × 3");
  assert.equal(review().modelCalls[0].requestedNext,partner);
  usage[1].model=partner;
  assert.throws(review,/invalid_handoff/);
  usage[1].model=primary;
  usage[2].model=partner;
  assert.throws(review,/invalid_handoff/);
});

test("a handoff cannot forget verified jobs or correct a draft after another job arrived",async()=>{
  for (const correcting of [false,true]) {
    const {author,calls,setJobs}=trial(()=>delegate+source);
    setJobs(1);
    const plan=await author.write("support",[]);
    if (!correcting) author.accept(plan);
    setJobs(correcting?2:0);
    await assert.rejects(correcting?author.write("support",[],{issue:"clamp_end"}):
      author.write("load",[]),PlannerHandoffError);
    assert.equal(calls.length,1);
  }
});

test("one shared call budget, no implicit retry on transport failure or an extra call for handoff",async()=>{
  const {author,calls}=trial(i=>{
    if (i===1) return delegate+source;
    throw Error("untrusted provider text");
  },{limit:2});
  author.accept(await author.write("support",[]));
  await assert.rejects(author.write("load",[]),e=>e.failure?.code==="transport" && e.failure.status===undefined);
  await assert.rejects(author.write("load",[]),/lese:budget/);
  assert.deepEqual(calls.map(c=>c.model),[primary,partner]);
});

test("an HTTP success with an unusable partner reply is not reported as a network failure",async()=>{
  const {author,calls}=trial(i=>i===1 ? delegate+source : "x".repeat(8193));
  author.accept(await author.write("support",[]));
  await assert.rejects(author.write("load",[]),e=>e.failure?.code==="proposal_size" && e.failure.status===200);
  assert.equal(author.programs.length,1);
  assert.deepEqual(calls.map(c=>c.model),[primary,partner]);
});

test("an outstanding planner cannot duplicate a call or transfer ownership after manual takeover",async()=>{
  for (const abort of [false,true]) {
    let finish;
    const {author,calls,controller,takeover}=trial(()=>new Promise(resolve=>{finish=resolve;}));
    const writing=author.write("support",[]);
    await assert.rejects(author.write("support",[],{issue:"syntax"}),/lese:unconfirmed/);
    if (abort) controller.abort();
    else takeover();
    finish(delegate+source);
    await assert.rejects(writing,/lese:closed/);
    await assert.rejects(author.write("load",[]),/lese:closed/);
    assert.equal(author.programs.length,0);
    assert.equal(calls.length,1);
  }
  const {author,takeover}=trial(()=>delegate+source);
  const delivered=await author.write("support",[]);
  takeover();
  assert.throws(()=>author.accept(delivered),/lese:closed/);
  assert.equal(author.programs.length,0);
});

test("only a single authorized next-role header is accepted, never an endpoint, extra grant or final-card switch",async()=>{
  for (const reply of [delegate,delegate+handBack+source,source+"\n"+delegate,source+"\r"+delegate,
    "// @next-model https://models.example\n"+source,"// @next-model third\n"+source]) {
    assert.throws(()=>splitPlannerReply(reply,true),PlannerHandoffError);
  }
  assert.deepEqual(splitPlannerReply("// @next-model partner\r\n"+source,true),{source,requested:"partner"});
  const multiline="// measured on the previous step\r\n  "+source;
  assert.equal(splitPlannerReply(delegate+multiline,true).source,multiline);
  assert.equal(splitPlannerReply(multiline,false).source,multiline);
  assert.throws(()=>splitPlannerReply(delegate+source+"\u2028  // @NEXT-MODEL primary",true),PlannerHandoffError);
  for (const dual of [true,false]) {
    const {author,calls}=trial(()=>delegate+source,{dual,stages:["support"]});
    await assert.rejects(author.write("support",[]),e=>
      e instanceof PlannerHandoffError && planningStop(e,"executing",false)?.leseIssue==="modelHandoff");
    assert.equal(author.programs.length,0);
    assert.equal(calls.length,1);
  }
  const {author,calls}=trial(()=>source,{dual:false});
  author.accept(await author.write("support",[]));
  assert.doesNotMatch(JSON.stringify(calls[0].messages),/handoff|@next-model/);
});

test("every two-author schedule on the four Lese studies matches its accepted rounds, even after three rejected switches",()=>{
  const designs=instrumentRack().calls;
  const rack={programs:rackProgramStages(designs),modelLimit:trussLeseStudy.modelLimit(designs)};
  let schedules=0;
  for (const {programs:stages,modelLimit} of [leseBeam,fieldMission,standMission,rack]) {
    // Choose each card's owner independently (the first is fixed), rather
    // than predicting ownership from the router's transition logic.
    const count=2**(stages.length-1);
    for (let mask=0;mask<count;mask++) {
      const owners=stages.map((_,i)=>i>0 && (mask & (1<<(i-1))) ? partner : primary);
      const route=studyPlanners({primary,partner,stages,verifiedJobs:()=>0});
      const programs=[], calls=[], expected=[];
      for (const [i,stage] of stages.entries()) {
        const retries=i===stages.length-2 ? 3 : 0;
        for (let j=0;j<=retries;j++) {
          const remaining=modelLimit-calls.length;
          const prompt=route.card(stage,remaining,j>0);
          const card=JSON.parse(prompt.split("Hub handoff (outside Lese): ")[1].split("\n")[0]);
          assert.equal(card.role,owners[i]===primary?"primary":"partner");
          assert.equal(card.remainingCallsIncludingThis,remaining);
          assert.deepEqual(card.acceptedPrograms,stages.slice(0,i));
          const other=owners[i]===primary?"partner":"primary";
          const change=j<retries || (i+1<stages.length && owners[i]!==owners[i+1]);
          const program={stage,round:calls.length+1,source};
          const requestedNext=route.propose(program,change?other:undefined);
          expected.push(owners[i]);
          calls.push({round:program.round,stage,model:route.model(),requestedNext,status:200,ms:1});
          if (j===retries) {
            route.accept(program);
            programs.push(program);
          }
        }
      }
      const ledger=studyUsage(calls,[],{model:primary,partner,programs});
      assert.equal(ledger.modelCalls.length,modelLimit);
      assert.deepEqual(ledger.modelCalls.map(row=>row.model),expected);
      schedules++;
    }
  }
  assert.equal(schedules,1152);
});

test("a saved partner is a connection-bound preference, never a reusable approval",t=>{
  const stored=new Map(), previous=globalThis.window;
  globalThis.window={localStorage:{getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v)}};
  t.after(()=>{ if (previous===undefined) delete globalThis.window; else globalThis.window=previous; });
  const save=(extra={})=>persistHubAssistantSettings({...profile,mode:"llm",...extra});
  for (const bad of [primary,""," ",":custom","https://another.test","sk-test","Bearer-token","a".repeat(32),"z".repeat(129),"other model"])
    assert.equal(validModelPair(primary,bad),false);
  for (const change of [{model:"other"},{baseUrl:profile.baseUrl+"/new"},{protocol:"responses"},{lesePartner:""}]) {
    save({lesePartner:partner,apiKey:"not-for-storage",approvedAt:123});
    save();
    assert.deepEqual(loadHubAssistantSettings(),{...profile,mode:"llm",lesePartner:partner});
    assert.doesNotMatch([...stored.values()].join(),/not-for-storage|approvedAt/);
    save(change);
    assert.equal(loadHubAssistantSettings().lesePartner,undefined);
    save();
    assert.equal(loadHubAssistantSettings().lesePartner,undefined);
  }
});

test("both roles use one saved connection; losing it stops the delegate without a fallback",async t=>{
  const web=t.mock.method(globalThis,"fetch",async()=>{throw Error("unexpected browser fallback");});
  for (const protocol of ["chat","responses","ollama"]) for (const revoked of [false,true]) {
    const usage=[], calls=[];
    const savedRevision="1".repeat(32);
    const connection={...profile,protocol,savedRevision,completeSaved:savedModelTransport(async (command,payload)=>{
      const {body,...envelope}=payload;
      const {model,messages,input}=JSON.parse(body);
      calls.push({command,envelope,model,card:messages??input});
      if (revoked && calls.length===2) throw "credential_changed";
      const content=(calls.length===1?delegate:"")+source;
      const message={role:"assistant",content};
      return {status:200,body:protocol==="responses"
        ? {status:"completed",output:[{type:"message",role:"assistant",content:[{type:"output_text",text:content}]}]}
        : protocol==="ollama"?{message,done:true}:{choices:[{message,finish_reason:"stop"}]}};
    })};
    const author=studyAuthor({brief:-3,connection,partner,verifiedJobs:()=>0,active:()=>true,
      signal:new AbortController().signal,onAttempt(){},record:row=>usage.push(row)},
      beamAuthorMessages,5,[],["support","load"]);
    author.accept(await author.write("support",[]));
    if (revoked) {
      await assert.rejects(author.write("load",[]),e=>e.failure?.code==="credential");
    } else author.accept(await author.write("load",[]));
    assert.equal(author.programs.length,revoked?1:2);
    assert.deepEqual(calls.map(c=>c.model),[primary,partner]);
    for (const {command,envelope,card} of calls) {
      assert.equal(command,"model_completion");
      assert.deepEqual(envelope,{binding:credentialBinding(protocol,profile.baseUrl),revision:savedRevision});
      assert.equal(card.length,2);
      assert.ok(!JSON.stringify(card).includes(savedRevision));
    }
    assert.ok(!JSON.stringify(usage).includes(savedRevision));
  }
  assert.equal(web.mock.callCount(),0);
});
