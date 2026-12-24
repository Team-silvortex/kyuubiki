import assert from "node:assert/strict";
import test from "node:test";
import { beamAuthorMessages } from "../ui/hub-lese-beam-card.js";
import { studyAuthor } from "../ui/hub-lese-author.js";
import { studyTurns, verifyStudyArchive } from "../ui/hub-lese-turn.js";
import { scriptCorrection, leseIssue } from "../ui/hub-lese-form.js";
import { checkedBeamIntent, inspectBeamIntent, leseBeam } from "../ui/shared/beam-mission.js";
import { studyScripts } from "../ui/shared/lese-study-assets.js";

const v1={tipMm:-1.8115942028985508,peakStressMPa:18.75,jobId:"private-job",projectId:"private-project"};
const intent=(step,values)=>({step,values,status:"prepared",nonce:crypto.randomUUID()});

test("each card discloses only its physical operation; resizing gets numbers, not identities",()=>{
  const card=stage=>JSON.parse(beamAuthorMessages({stage,brief:-3,trials:[v1]})[1].content);
  const clamp=card("support"), tip=card("load");
  assert.deepEqual(clamp.writable,["end","fix_y","fix_rz"]);
  assert.match(clamp.task,/left/);
  assert.doesNotMatch(JSON.stringify(clamp),/right|force_n|-3 N/);
  assert.deepEqual(tip.writable,["end","force_n"]);
  assert.match(tip.task,/right.*-3 N/);
  assert.doesNotMatch(JSON.stringify(tip),/left|fix_y/);
  const size=card("resize");
  assert.deepEqual(size.measured,{tipMm:v1.tipMm,peakStressMPa:v1.peakStressMPa});
  assert.doesNotMatch(JSON.stringify(size),/private|4\.9/);
  assert.equal(card("result").button,undefined);
  assert.deepEqual(card("result").writable,[]);
  assert.throws(()=>beamAuthorMessages({stage:"result",brief:-17,trials:[]}),/unknown_card/);
  assert.throws(()=>beamAuthorMessages({stage:"resize",brief:-3,trials:[{...v1,tipMm:-0.1}]}),/reading/);
});

test("the host rejects the wrong end, load, clamping mode and nonminimal feasible depth",()=>{
  const first={tipMm:v1.tipMm,peakStressMPa:v1.peakStressMPa};
  const inspect=(step,fields)=>inspectBeamIntent(step,intent(step,fields),-3,first);
  const clamp={end:"left",fix_y:"yes",fix_rz:"yes"};
  const load={end:"right",force_n:"-3.0"};
  assert.deepEqual(inspect("support",clamp),{depthMm:4});
  assert.deepEqual(inspect("load",load),{depthMm:4});
  assert.deepEqual(inspect("support",{...clamp,end:"right"}),{issue:"clamp_end"});
  assert.deepEqual(inspect("support",{...clamp,fix_rz:"no"}),{issue:"changed_input"});
  assert.deepEqual(inspect("load",{...load,end:"left"}),{issue:"load_end"});
  for (const force_n of ["3","-5","-0.003","-3N",null])
    assert.deepEqual(inspect("load",{...load,force_n}),{issue:"changed_input"});
  for (const depth_mm of ["4.8","4.95","5","5.1"])
    assert.deepEqual(inspect("resize",{depth_mm}),{issue:"sizing"});
  assert.deepEqual(inspect("resize",{depth_mm:"4.9"}),{depthMm:4.9});
  assert.throws(()=>checkedBeamIntent("resize",intent("resize",{depth_mm:"4.9"}),-3,v1));
  assert.throws(()=>checkedBeamIntent("load",intent("load",{...load,other:"extra"}),-3));
  assert.match(scriptCorrection("en","clamp_end"),/left/);
  assert.match(leseIssue("zh-CN","rejected","clamp_end"),/左端/);
  assert.doesNotMatch(scriptCorrection("zh-CN","private-field"),/private/);
});

function setup(request) {
  const log=[];
  const controller=new AbortController();
  const author=studyAuthor({brief:-3,connection:{protocol:"chat"},signal:controller.signal,active:()=>true,
    onAttempt(){},record:entry=>log.push(entry),request},beamAuthorMessages,leseBeam.modelLimit,leseBeam.reuse);
  return {author,log,controller};
}

test("V2 reuses accepted source but must use a fresh visit and a fresh observation",async()=>{
  const {author,log}=setup(async()=> "fn main() = true");
  const route={envelope:{target:{visit:"v"}}};
  const msg=name=>({stage:"save",scope:{window:"workbench",session:(name==="first"?"a":"b").repeat(32),epoch:"v"}});
  const carrier={run:async scope=>JSON.stringify({nonce:scope.session.startsWith("a")?"first":"second"})};
  const noop=()=>{};
  const turns=studyTurns({author,carrier,check:noop,waitVisible:noop,send:noop});
  const run=session=>turns.run(msg(session),route,"save",[],noop,noop);
  const read=nonce=>turns.read({stage:"save",observation:JSON.stringify({nonce})},"save");
  await run("first");
  assert.equal(read("first").nonce,"first");
  turns.accept();
  await assert.rejects(run("first"),/unconfirmed/);
  await run("second");
  assert.throws(()=>read("first"),/unconfirmed/);
  assert.equal(read("second").nonce,"second");
  turns.accept();
  assert.equal(log.length,1);
  assert.equal(author.programs.length,1);
  assert.throws(()=>turns.accept(),/unconfirmed/);
  await assert.rejects(author.write("save",[],{issue:"syntax"}),/replay_rejected/);
});

test("a rejected field stays out of usage and a duplicate correction consumes no call",async()=>{
  const {author,log}=setup(async()=>"fn main() = private_value");
  await author.write("support",[]);
  await author.write("support",[],{issue:"clamp_end"});
  await assert.rejects(author.write("support",[],{issue:"clamp_end"}),/repeat/);
  assert.equal(log.length,2);
  assert.equal(log[1].repair,"clamp_end");
  assert.doesNotMatch(JSON.stringify(log),/private_value/);
  assert.equal(author.programs.length,0);
});

test("UTF-8 asset limit is enforced before executing a model program",async()=>{
  const {author}=setup(async()=>"界".repeat(3000));
  await assert.rejects(author.write("project",[]),err=>err.failure?.code==="proposal_size");
  assert.equal(author.programs.length,0);
});

test("archive needs ten matching GUIDs and byte counts at exactly the same project head",()=>{
  const head={projectId:"p",modelId:"m",versionId:"v2"};
  const stages=leseBeam.programs;
  const programs=stages.map((stage,i)=>({stage,round:i+1,source:'fn main() = "試"'}));
  const scripts=studyScripts(programs,stages).map(({name,bytes,project})=>({
    guid:crypto.randomUUID(),path:"Assets/Scripts/"+name,bytes,project,model_ids:project?[]:["m"],
  }));
  const archive={...head,revision:1,scripts};
  const check=record=>verifyStudyArchive(record,head,programs,stages);
  assert.deepEqual(check(archive),archive);
  for (const overrides of [{revision:2},{versionId:"v1"},{scripts:scripts.slice(1)}])
    assert.throws(()=>check({...archive,...overrides}),/unconfirmed/);
  for (const edit of [{guid:scripts[0].guid},{guid:"-".repeat(36)},{bytes:programs[1].source.length},
    {model_ids:["other"]},{project:true}]) {
    const altered=structuredClone(archive);
    Object.assign(altered.scripts[1],edit);
    assert.throws(()=>check(altered),/unconfirmed/);
  }
});
