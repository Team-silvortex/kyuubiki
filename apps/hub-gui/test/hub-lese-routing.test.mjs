import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inspectRoute, inspectionIssue } from "../ui/hub-lese-route.js";
import { editorVisit } from "../../workbench-gui/ui/study-visit.js";
import { preflightIssue, leseIssue } from "../ui/hub-lese-form.js";
import { authorMessages, createLeseAuthor, StudyCorrectionStop, inspectionStop } from "../ui/hub-lese-author.js";
import { matchesRejection } from "../ui/hub-lese-session.js";
import { trussRejection } from "../ui/shared/truss-study-copy.js";
import { trussReport } from "../ui/hub-truss-session.js";
import { caseLoads, checkLeseTrussBrief, checkTrussBrief, instrumentRack } from "../ui/shared/truss-study.js";

test("the report identifies independent governing versions, not the last solved case",()=>{
  const trial={
    design:{nodes:[[0,0],[10,0],[2,4]],loadNode:2,bars:[[0,1,30]],modulusGPa:69},
    results:[1,2,3,4].map(version=>({version,projectId:"test",energyJ:1,
      maxMm:version===3 ? 0.4 : 0.2,peakMPa:version===4 ? 10 : 22})),
  };
  const {readout}=trussReport({language:"en",brief:{...instrumentRack(),additionalLoadsN:undefined},
    trials:[trial],usage:[{round:1,ms:40,status:200}],model:"test",protocol:"offline"});
  for (const row of [readout.facts[0][1],readout.notes[0]]) {
    assert.match(row,/0\.40000 mm \(V3\) · \|σ\| 22\.0000 MPa \(V1\)/);
  }
});

test("sizing starts from a complete FEM envelope, not a suggested answer or an unfinished round",()=>{
  const brief=instrumentRack(true);
  const trial=(area,maxMm)=>({
    design:{nodes:[[0,0],[20,0]],bars:[[0,1,area]]},
    results:brief.forcesN.map(()=>({maxMm,peakMPa:1,stressesMPa:[-1],workerId:"private-worker"})),
  });
  const revise=trials=>authorMessages({stage:"revise",brief,trials,goal:"size"}).map(m=>m.content).join("\n");
  const failed=trial(10,1.5);
  assert.match(revise([failed]),/uniform_mm2/);
  assert.doesNotMatch(revise([failed]),/edits_mm2|private-worker/);
  const pass=trial(32,0.48);
  assert.match(revise([failed,pass,trial(30,0.51)]),/passing reference is round 2/);
  assert.match(revise([failed,pass]),/\[baseRound,barIndex,newAreaMm2\]/);
  assert.match(revise([failed,pass]),/Round 2 bar measurements/);
  assert.doesNotMatch(revise([failed,pass]),/put into areas_mm2|private-worker/);
  assert.doesNotMatch(revise([failed,pass]),/uniform_mm2/);
  const reduced=trial(12,1.1);
  assert.match(revise([reduced]),/Larger untested stock \(mm2\): 16, 20/);
  assert.match(revise([failed,pass]),/"uniformAreaMm2":32/);
  assert.doesNotMatch(revise([failed,pass]),/memberOrder|peakPerMemberMPa|"areasMm2"/);
  const varying=trial(12,1.1);
  varying.design.bars.push([1,0,20]);
  for (const r of varying.results) r.stressesMPa.push(0.125);
  assert.match(revise([varying]),/"memberOrder":\[\[0,1\],\[1,0\]\]/);
  assert.match(revise([varying]),/"areasMm2":\[12,20\]/);
  failed.results.pop();
  assert.throws(()=>revise([failed,pass]),/lese:incomplete/);
});

test("only the explicit Lese rack sweep can grant 48 solves, across all eight load corners",()=>{
  const short=instrumentRack(), sweep=instrumentRack(true);
  assert.deepEqual(checkTrussBrief(short),short);
  assert.throws(()=>checkTrussBrief(sweep),/brief/);
  assert.deepEqual(checkLeseTrussBrief(sweep),sweep);
  assert.equal(sweep.calls*sweep.forcesN.length,48);
  const corners=new Set();
  for (const [k,[fx,fy]] of short.forcesN.entries()) {
    assert.deepEqual(caseLoads(sweep,2,k),caseLoads(short,2,k));
    assert.deepEqual(caseLoads(sweep,2,k+4),[[2,-fx,fy],...short.additionalLoadsN[k]]);
  }
  for (let k=0;k<8;k++) {
    const [[,fx],[,,l],[,,r]]=caseLoads(sweep,2,k);
    corners.add([fx,l,r].join(","));
  }
  for (const fx of [-140,140]) for (const l of [-90,-260]) for (const r of [-90,-260])
    assert.ok(corners.has([fx,l,r].join(",")));
  for (const change of [b=>b.calls++,b=>b.stressMPa++,b=>b.additionalLoadsN[4][0][2]++,
    b=>b.forcesN[5][0]*=-1,b=>{b.forcesN.pop();b.additionalLoadsN.pop();}]) {
    const bad=structuredClone(sweep);
    change(bad);
    assert.throws(()=>checkLeseTrussBrief(bad),/brief/);
  }
});

for (const [app,checks] of Object.entries({
  hub:["check_study_pool","inspect_study_pool"],installer:["inspect_claimed_study"],
})) {
  test(app+" only grants the registered Lese transport and its own study commands to local main",()=>{
    const read=p=>readFileSync(new URL("../../"+app+"-gui/src-tauri/"+p,import.meta.url),"utf8");
    const config=JSON.parse(read("capabilities/main.json"));
    assert.deepEqual(config.windows,["main"]);
    assert.equal(config.remote,undefined);
    assert.notEqual(config.local,false);
    const entries=read("permissions/"+app+".toml").split("[[permission]]").slice(1);
    const native=read("src/"+(app==="hub"?"hub_commands.rs":"main.rs")).split("tauri::generate_handler![")[1];
    const ids=["allow-lese-visit",...checks.map(id=>"allow-"+id.replaceAll("_","-"))];
    const cmds=ids.flatMap(id=>{
      assert.equal(config.permissions.filter(p=>p===id).length,1);
      const allowed=entries.filter(e=>e.includes('identifier = "'+id+'"'));
      assert.equal(allowed.length,1);
      return JSON.parse(allowed[0].match(/commands\.allow\s*=\s*(\[.*?\])/)[1]);
    });
    assert.deepEqual(cmds,["lese_execute","lese_reply",...checks]);
    for (const command of cmds) assert.match(native,new RegExp("\\b"+command+"\\b"));
  });
}

test("a different endpoint or repeated identity blocks the very first provider request",async()=>{
  const id="a".repeat(32), target={host:"workbench",object:"blank_truss",instance:id,visit:id,revision:"0"};
  const member={id:"one",address:"127.0.0.1:15440",build:"a".repeat(64)};
  const pair=[member.id,member.address];
  let calls=0;
  for (const [members,peers] of [
    [[member],[["one","127.0.0.1:15441"]]], [[member],[["two",member.address]]],
    [[member,member],[pair,pair]], [[],[]], [[member],undefined],
  ]) await assert.rejects(inspectRoute({offer:{id,target},author:{write(){calls++;}},pool:{kind:"truss",members},peers}),/lese:pool/);
  for (const [kind,object,code] of [
    ["beam","blank_truss",/lese:offer/], ["beam","blank_beam",/lese:pool/],
    ["truss","blank_beam",/lese:offer/], ["other","blank_other",/lese:offer/],
  ]) await assert.rejects(inspectRoute({kind,offer:{id,target:{...target,object}},author:{write(){calls++;}},
    pool:{kind:"truss",members:[member]},peers:[pair]}),code);
  assert.equal(calls,0);
});

test("old and duplicate responses cannot discharge an editor effect",async()=>{
  const scope={window:"workbench",epoch:"b".repeat(32),session:"c".repeat(32)};
  const reply={...scope,request_id:1};
  let attempts=0;
  const replies=[];
  const transport=editorVisit({describe(){},send:m=>replies.push(m),post:()=>{attempts++;},
    async execute(_,__,___,exchange){await exchange(reply);return {result:{type:"string",value:"ok"}};}});
  transport.begin({approvedAt:Date.now()});
  transport.fromEditor({type:"script",scope});
  const pending=transport.fromHub({type:"program",scope,source:"program"});
  const deliver=reply=>transport.fromEditor({type:"reply",reply});
  for (const invalid of [{epoch:"old"},{session:"old"},{request_id:2},{window:"hub"}])
    assert.throws(()=>deliver({...reply,...invalid}),/study:invalid/);
  deliver(reply);
  assert.throws(()=>deliver(reply),/study:invalid/);
  await pending;
  assert.deepEqual(replies.at(-1),{type:"result",epoch:scope.epoch,session:scope.session,value:"ok"});
  assert.equal(attempts,1);
});

test("a stage may reuse its accepted reader but never retries a provider transport failure",async()=>{
  const usage=[],controller=new AbortController();
  const author=createLeseAuthor({brief:instrumentRack(),goal:"",active:()=>true,signal:controller.signal,
    onAttempt(){},connection:{protocol:"chat"},record:c=>usage.push(c),
    async request({messages}) {
      if (messages[1].content.includes("read-only inspection")) return "fn main() = true";
      throw Error("untrusted payload");
    }});
  const read=await author.write("read",[]);
  author.accept(read);
  assert.equal(await author.write("read",[]),read);
  await assert.rejects(author.write("build",[]),err=>err.failure.code==="transport");
  await assert.rejects(author.write("build",[]),/lese:repeat/);
  assert.equal(usage.length,2);
  assert.ok(!JSON.stringify(usage).includes("untrusted"));
});

test("an unmatched pool is not a missing receipt or an instruction to retry unconfirmed writes",()=>{
  for (const code of ["study:unverified","study:changed","lese:changed"]) {
    assert.equal(inspectionIssue(code),"poolMismatch");
    assert.equal(inspectionIssue(new Error(code)),"poolMismatch");
    assert.match(leseIssue("en",inspectionIssue(code)),/approved Agents.*identities and builds/);
    assert.match(leseIssue("zh",inspectionIssue(code)),/服务.*身份.*构建/);
  }
  for (const fault of ["handoff:expired", "study:blocked", "study:unverified private detail",
    {failure:{code:"study:changed"}},null]) {
    assert.equal(inspectionIssue(fault),"ticket");
    assert.doesNotMatch(leseIssue("en",inspectionIssue(fault)),/private detail|approved Agents/);
  }
});

test("a native denial is not mistaken for a solver or model failure",()=>{
  assert.equal(preflightIssue("check_study_pool not allowed").code,"ipc:denied");
  for (const lang of ["zh","en"]) {
    const {leseIssue:kind,code}=preflightIssue(new Error("private text from app"));
    assert.doesNotMatch(leseIssue(lang,kind,code),/private text/);
    assert.notEqual(leseIssue(lang,"preflight","study:busy"),leseIssue(lang,"preflight","study:identity"));
  }
});

test("geometry feedback stays geometric; no arbitrary detail or unrelated write helpers",()=>{
  const prompts=(stage,feedback)=>authorMessages({stage,brief:instrumentRack(),goal:"",trials:[],feedback});
  const short=prompts("build",{issue:"bars"});
  assert.match(short[1].content,/19-32 bars TOTAL/);
  const feedback={issue:"bars",segments:[59,19]};
  assert.match(prompts("build",feedback).at(-1).content,/59 segments, 19 distinct members/);
  assert.doesNotMatch(prompts("build",{issue:"bars",segments:[59,"private"]}).at(-1).content,/private/);
  assert.equal(matchesRejection(JSON.stringify({...feedback,status:"invalid"}),{...feedback,segments:[19,19]}),false);
  assert.match(short.at(-1).content,/bars: .*Count segments/);
  assert.doesNotMatch(short.at(-1).content,/syntax/);
  for (const issue of ["bars","loadPoint","boundary","numeric_array","indices","duplicate","resize","section_stock"]) {
    assert.ok(prompts("build",{issue}).at(-1).content.includes(issue+":"));
  }
  assert.doesNotMatch(prompts("read")[0].content,/gui\.(?:click|set_text)/);
  assert.doesNotMatch(prompts("inspect")[0].content,/gui\.set_text/);
  const crossing=[[0,9],[1,8]];
  assert.match(prompts("build",{issue:"crossing_members",crossing}).at(-1).content,/N0-N9 \/ N1-N8/);
  const skipped=prompts("build",{issue:"crossing_members",crossing:[[4,2],[8,9]]}).at(-1).content;
  assert.match(skipped,/N8-N9 spans past N2 \(600,260\)/);
  assert.doesNotMatch(skipped,/N4-N2 spans|N8-N2/);
  for (const issue of ["constructor","crossing_members","private"]) {
    assert.doesNotMatch(prompts("build",{issue,crossing:[[0,"private"],[1,3]]}).at(-1).content,/private|constructor/);
  }
  assert.equal(trussRejection("zh","bars").label,"请检查展开后的杆件数量与格式");
});

test("the first inspection card keeps four functions, no geometry or controls outside the read-only route",()=>{
  const messages=authorMessages({stage:"inspect",brief:instrumentRack(),goal:"untrusted note",trials:[]});
  assert.deepEqual(messages.map(item=>item.role),["system","user"]);
  const source=messages[0].content;
  assert.deepEqual(Array.from(source.matchAll(/^fn (\w+)\(/gm),m=>m[1]),["press","get","submit","main"]);
  assert.match(source,/expected_revision: field/);
  assert.match(source,/submit\(button: "draw", result: "legend"\)/);
  assert.doesNotMatch(source,/gui\.set_text|inspect_services|nodes_mm|untrusted note/);
  assert.match(messages[1].content,/draw with inspect_services and legend with receipt/);
});

test("read and single-value cards teach syntax without a solution or unrelated controls",()=>{
  const brief=instrumentRack();
  const card=stage=>authorMessages({stage,brief,trials:[],goal:"private goal"});
  const [system,task]=card("read");
  assert.deepEqual(Array.from(system.content.matchAll(/^fn (\w+)/gm),m=>m[1]),["get","main"]);
  assert.match(system.content,/get\(key: "legend"\)/);
  assert.doesNotMatch(system.content,/gui\.(click|set_text)|receipt|private goal/);
  assert.match(task.content,/legend with receipt/);
  const select=card("select");
  assert.match(select.at(-1).content,/caption with winner.*draw with finish/);
  assert.doesNotMatch(select[0].content,/winner|run_cases|edits_mm2/);
});

test("only an actual planner stop before inspection can say no project was created",()=>{
  const stop=new StudyCorrectionStop("budget");
  const issue=inspectionStop(stop,"pairing",false);
  assert.equal(issue.leseStage,"inspect");
  assert.match(leseIssue("en",issue.leseIssue,issue.code),/limit reached.*No project was created/);
  assert.match(leseIssue("zh",issue.leseIssue,issue.code),/上限.*未创建项目/);
  for (const e of [Error("lese:budget"),"lese:budget",Error("lese:unconfirmed"),{reason:"budget"}]) {
    assert.equal(inspectionStop(e,"pairing",false),undefined);
  }
  assert.equal(inspectionStop(stop,"pairing",true),undefined);
  assert.equal(inspectionStop(stop,"executing",false),undefined);
  assert.equal(inspectionStop(stop,"archive",false),undefined);
});

test("a repeated correction and an exhausted budget are local, not an unknown remote commit",async()=>{
  const attempts=[];
  const author=createLeseAuthor({brief:instrumentRack(true),connection:{protocol:"chat"},goal:"",
    signal:new AbortController().signal,active:()=>true,record:v=>attempts.push(v),
    onAttempt(){},request:async()=>"synthetic rejected response"});
  const crossing={issue:"crossing_members",crossing:[[4,2],[8,9]]};
  const stop=reason=>e=>e instanceof StudyCorrectionStop && e.reason===reason;
  await author.write("build",[]);
  await author.write("build",[],crossing);
  await assert.rejects(author.write("build",[],crossing),stop("repeat"));
  assert.equal(attempts.length,2);
  assert.deepEqual(author.programs,[]);
  assert.match(leseIssue("zh","rejected","correction:repeat"),/重复.*未提交/);
  assert.match(leseIssue("en","rejected","correction:budget"),/limit reached/);
  assert.doesNotMatch(leseIssue("en","unknown","private"),/No change committed|private/);
  await author.write("build",[],{issue:"duplicate",member:[4,2]});
  await assert.rejects(author.write("build",[],{issue:"syntax"}),stop("budget"));
});

test("the compact build card offers feasible drawing inputs, not a solver decision",()=>{
  const brief=instrumentRack();
  const make=()=>authorMessages({stage:"build",brief,trials:[],goal:""});
  const [system,,body]=make().map(m=>m.content);
  assert.doesNotMatch(system,/nodes_mm|run_cases|nearby/);
  const pairs=body.split("\n").find(line=>line.startsWith("[287,"));
  assert.deepEqual(pairs.split(" ").map(s=>JSON.parse(s)),brief.sectionStockMm2.map(a=>[287,a]));
  assert.doesNotMatch(body,/volumeCm3|winner|fn main\(\) = .*nodes_mm/);
  brief.sectionStockMm2=[18,23];
  assert.match(make()[2].content,/\n\[287,18\] \[287,23\]\n/);
  brief.clearanceMm=[490,1,600,185];
  const blocked=make()[2].content;
  assert.doesNotMatch(blocked,/geometry menu|\[287,23\]/);
  assert.match(blocked,/JSON array of paths for chains_mm2/);
});

test("the card reflects the actual geometry, not an answer or a fixed list of blocked bars",()=>{
  const brief=instrumentRack(true);
  const prompts=()=>authorMessages({stage:"build",brief,goal:"",trials:[]});
  const exclusions=()=>JSON.parse(prompts()[2].content.split("\n").find(line=>line.startsWith('{"baseByX"')));
  assert.deepEqual(exclusions().baseByX,[0,3,4,5,6,1]);
  assert.deepEqual(exclusions().offBaseByX,[7,8,2,9,10]);
  assert.equal(exclusions().throughWindow.length,8);
  assert.equal(exclusions().throughJoint.length,10);
  const reach=exclusions().pairsWithinMm;
  assert.equal(reach.at(-1)[1],55);
  assert.ok(reach.some(([,count])=>count===19));
  assert.match(prompts()[1].content,/nearby: JSON/);
  assert.match(prompts()[2].content,/either nearby OR chains_mm2/);
  brief.clearanceMm=[555,280,645,300];
  assert.deepEqual(exclusions().throughWindow,[]);
  assert.deepEqual(exclusions().pairsWithinMm,reach);
  brief.otherJointsMm[1][0]+=15;
  assert.notDeepEqual(exclusions().pairsWithinMm,reach);
  assert.doesNotMatch(JSON.stringify(prompts()),/"(?:bars|members)"\s*:/);
});

test("Hub accepts only the geometry observed and never repeats a prepared mutation as a geometry repair",()=>{
  const feedback={issue:"clearance_member",member:[9,4]};
  const observed=JSON.stringify({...feedback,status:"invalid"});
  assert.equal(matchesRejection(observed,feedback),true);
  for (const member of [undefined,[4,9],[9,0],["private",4]]) {
    assert.equal(matchesRejection(observed,{...feedback,member}),false);
  }
  assert.equal(matchesRejection(JSON.stringify({...feedback,status:"prepared"}),feedback),false);
  assert.equal(matchesRejection(null,feedback),false);
  assert.equal(matchesRejection(null,{issue:"syntax"}),true);
  const messages=authorMessages({stage:"build",brief:instrumentRack(),goal:"",trials:[],feedback});
  assert.match(messages.at(-1).content,/N9-N4/);
  assert.match(trussRejection("zh","clearance_member",undefined,[9,4]).label,/N9-N4/);
  assert.doesNotMatch(trussRejection("zh","duplicate",undefined,["private",4]).label,/private/);
});
