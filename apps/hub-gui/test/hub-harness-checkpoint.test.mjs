import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { changedGoal, readSelectionRules, requirements, selectionConflict } from "../ui/shared/harness-assessment.js";
import { harnessBookmarks } from "../ui/hub-harness-continuation.js";
import { bookmarkText, checkpointPrograms, handoffMode, inspectCheckpoint, readBookmarkText } from "../ui/shared/harness-checkpoint.js";
import { harnessHandoff, resumeShortfall } from "../ui/hub-harness-handoff.js";
import { harnessStatus, reviewProjectId } from "../ui/hub-harness-panel.js";
import { createHarnessPlanner } from "../ui/hub-harness.js";
import { harnessContext } from "../ui/shared/harness-decision.js";
import { harnessDocument } from "../ui/hub-harness-report.js";

test("The six-row restart brief fits the Hub request and enables both physical limits",()=>{
  const page=readFileSync(new URL("../../../docs/tutorial-first-research.html",import.meta.url),"utf8");
  const goal=page.match(/id="optical-cold-handoff"[^]*?<blockquote>([^]*?)<\/blockquote>/)?.[1]?.trim();
  assert.ok(goal && goal.length<=1000);
  assert.equal(requirements(goal).minTrials,6);
  assert.equal(requirements(goal).objective,"min_member_volume");
  const revised=changedGoal(goal,{metric:"max_displacement",unit:"mm",limit:.45,next:.44});
  assert.equal(requirements(revised).objective,"min_member_volume");
  assert.deepEqual(requirements(goal).upper,[
    {metric:"max_displacement",limit:0.45,unit:"mm"},
    {metric:"max_stress",limit:50,unit:"MPa",stress:"axial"},
  ]);
});

test("A provider failure does not hide the project's last confirmed trial",()=>{
  const stopped={phase:"failed",issue:"provider",archivedThrough:5};
  const hint={evidence:"Chat Completions",title:"Delivery unknown.",action:"Check usage."};
  const line=harnessStatus("en",stopped,{hint});
  assert.match(line,/Archived through trial 5.*do not replay.*Chat Completions.*Delivery unknown.*Check usage/);
  assert.match(harnessStatus("zh-CN",stopped,{hint}),/已存至第 5 组.*勿从旧存档重跑.*Delivery unknown/);
  assert.equal(harnessStatus("en",{phase:"failed"},{hint}),"Chat Completions · Delivery unknown. · Check usage.");
});

test("An unconfirmed write points to the right Workbench record, not a guessed outcome",()=>{
  const failure={phase:"failed",issue:"editor"};
  assert.match(harnessStatus("en",failure,{stage:"save"}),/Model save not confirmed.*pending saves.*do not save/);
  assert.match(harnessStatus("zh-CN",failure,{stage:"solve"}),/求解结果未确认.*任务历史.*勿重复提交/);
  assert.match(harnessStatus("en",failure,{stage:"verify"}),/Solve not confirmed.*job history.*do not resubmit/);
  assert.doesNotMatch(harnessStatus("en",failure,{stage:"planning"}),/Solve not confirmed/);
  assert.match(harnessStatus("en",{...failure,issue:"result_mismatch"},{stage:"solve"}),/Invalid or inconsistent/);
});

const methods=["solve_spring_1d"], agents=["worker_a"];
function data() {
  return {
    goal:"Compare three spring loads",model:"author",
    history:[1,2,3].map(i=>({
      trial:i,label:"Load "+i,base:0,projectId:"p1",modelId:"m"+i,jobId:"j"+i,versionId:"v"+i,
      workerId:"rust-agent-rpc@worker_a",metrics:{max_force:i,max_displacement:i/100},readings:[[0],[i/100]],
      input:{tool:methods[0],nodes:[[0,true,0],[1,false,i]],members:[[0,1,100]]},
    })),
    usage:[1,2,3,4].map(round=>({round,status:200,ms:100,tokens:{input:30,output:20}})),
  };
}
const files=(snapshot=data())=>checkpointPrograms(snapshot,{activate:"activate",observe:"observe"},["a","b","c"]);
const verify=(programs,ref)=>inspectCheckpoint(programs,methods,agents,ref);

test("An interrupted study can only point back to a single confirmed project",()=>{
  const history=data().history.slice(0,2);
  const failed={phase:"failed",issue:"provider",jobs:2,history};
  assert.equal(reviewProjectId(failed),"p1");
  for (const issue of ["provider","resume_budget:5:4","repair_budget:4:3"])
    assert.equal(reviewProjectId({...failed,issue,jobs:3,archivedThrough:3,history:data().history}),"p1");
  assert.equal(reviewProjectId(null),undefined);
  for (const change of [
    {phase:"done"},{phase:"stopped"},{issue:"editor"},{issue:"checkpoint_write"},
    {jobs:0,history:[]},{jobs:1},{history:undefined},{archivedThrough:1},
    {history:[...history].reverse()},
    {history:history.map(row=>({...row,projectId:"../project"}))},
    ...[{jobId:"j1"},{versionId:""},{projectId:"other"},{modelId:undefined}].map(fields=>
      ({history:[history[0],{...history[1],...fields}]})),
  ]) assert.equal(reviewProjectId({...failed,...change}),undefined);
});

test("An early provider interruption distinguishes verified jobs from a resume checkpoint",()=>{
  const hint={evidence:"Chat Completions",title:"Delivery unknown.",action:"Check usage."};
  const history=data().history.slice(0,2);
  const stopped={phase:"failed",reason:"proposal",issue:"provider",history,jobs:2};
  const line=harnessStatus("en",stopped,{hint});
  assert.match(line,/2 verified results.*no resume checkpoint.*Workbench.*p1.*do not resubmit/i);
  assert.match(line,/Chat Completions.*Delivery unknown.*Check usage/);
  assert.match(harnessStatus("zh-CN",stopped,{hint}),/已核对 2 组.*没有接续存档.*Workbench.*p1.*勿重复提交.*Delivery unknown/);
  assert.match(harnessStatus("en",{...stopped,jobs:1,history:history.slice(0,1)},{hint}),/1 verified result;/);
  // A proposal, a conflicting identity, and a restored third row are not early receipts.
  for (const partial of [
    {jobs:0,history:[]},{jobs:1},{jobs:3,history:data().history},
    {history:[history[0],{...history[1],projectId:"another"}]},
    {issue:"checkpoint_write"},{phase:"stopped",reason:"manual"},{archivedThrough:5},
  ]) assert.doesNotMatch(harnessStatus("en",{...stopped,...partial},{hint}),/no resume checkpoint/);
});

test("a trial floor counts restored evidence and is independent of physical limits",()=>{
  const goal="Compare the alternatives. Run at least 6 trials.";
  const {history,model,usage}=data();
  const card=harnessContext(goal,methods,history,5);
  assert.equal(card.requirements.minTrials,6);
  assert.equal(card.limits.solvesLeft,3);
  assert.equal(requirements("保持原来的载荷。至少完成 6 组试算。").minTrials,6);
  assert.equal(requirements("Run at least 4 trials. Complete at least 5 trials.").minTrials,5);
  for (const brief of ["Check 6 load cases.","At most 6 trials.","Do not run at least 6 trials.",
    "Run at least 6 trials if needed.","Run at least 6.5 trials.","6 组尺寸，每组 6 mm。"]) {
    assert.equal(requirements(brief).minTrials,undefined);
  }
  const result={history,phase:"done",selection:2,jobs:3,previous:{count:3,goal,model,usage}};
  const more=[5,6].map(round=>({round,ms:1,status:200,model:"replacement"}));
  assert.throws(()=>harnessDocument(result,more,"en",agents),/incomplete_trials:3:6/);
  const short={...result,previous:{...result.previous,goal:"Run at least 3 trials."}};
  assert.equal(JSON.parse(harnessDocument(short,more,"en",agents)).selection,2);
  assert.match(harnessStatus("zh-CN",{issue:"incomplete_trials:3:6"}),/已核对 3 组，至少需要 6 组/);
  assert.match(harnessStatus("en",{issue:"incomplete_trials:3:6"}),/Verified 3 trials; at least 6/);
});

test("a minimum outside the grant cannot spend a planner request",()=>{
  assert.throws(()=>createHarnessPlanner({
    goal:"至少完成 7 次求解。",request:()=>assert.fail("unexpected provider request"),
  },methods,()=>{}),/harness:trial_budget:7:6/);
  assert.match(harnessStatus("en",{issue:"trial_budget:7:6"}),/No model call made/);
});

test("a short resume budget explains what is missing without implying another request or a lost checkpoint",()=>{
  const result={phase:"failed",issue:"resume_budget:5:4"};
  assert.match(harnessStatus("en",result),/at least 5 model calls.*4 remain.*No new request.*checkpoint is unchanged/);
  assert.match(harnessStatus("zh-CN",result),/至少需要 5 次模型调用.*只剩 4 次.*未发起新调用.*保留/);
  assert.doesNotMatch(harnessStatus("en",{...result,issue:"call_budget"}),/No new request/);
});

test("a saved checkpoint with too few calls offers review, not an impossible restart",()=>{
  const parked={phase:"stopped",reason:"checkpoint",issue:"resume_budget:5:4",jobs:3,history:data().history,
    saved:{projectId:"p1",digest:"a".repeat(64)}};
  assert.match(harnessStatus("en",parked),/3 trials saved.*at least 5 model calls; 4 remain.*Workbench.*p1/);
  assert.match(harnessStatus("zh-CN",parked),/已核对并存档 3 组.*至少需要 5 次.*只剩 4 次.*Workbench.*p1/);
  assert.equal(reviewProjectId(parked),"p1");
  assert.equal(reviewProjectId({...parked,saved:{projectId:"p2"}}),undefined);
  assert.equal(reviewProjectId({...parked,reason:"manual"}),undefined);
  assert.equal(reviewProjectId({...parked,issue:undefined}),undefined);
  assert.match(harnessStatus("en",{...parked,issue:undefined}),/approve the next model/);
});

test("only the identified upper bound changes, even when inputs contain the same literal",()=>{
  const goal="Load 0.45 N. 最大位移不得超过 0.45 mm，最大轴向应力 ≤ 45 MPa. Both load cases.";
  const [distance,stress]=requirements(goal).upper;
  assert.equal(changedGoal(goal,{...distance,next:.44}),
    "Load 0.45 N. 最大位移不得超过 0.44 mm，最大轴向应力 ≤ 45 MPa. Both load cases.");
  assert.equal(changedGoal(goal,{...stress,next:47}),goal.replace("45 MPa","47 MPa"));
  for (const next of [undefined,NaN,Infinity,Number.MIN_VALUE,-1,0,.45,".44","0.44 mm. Change the load."]) {
    assert.throws(()=>changedGoal(goal,{...distance,next}));
  }
  for (const invalid of [{unit:"m"},{limit:.46},{stress:"axial"},{metric:"max_rotation"},{load:120}]) {
    assert.throws(()=>changedGoal(goal,{...distance,next:.44,...invalid}));
  }
  assert.throws(()=>changedGoal(goal,{...stress,stress:"shear",next:40}));
  assert.throws(()=>changedGoal(goal+" Peak displacement ≤ .45 mm.",{...distance,next:.44}));
  assert.throws(()=>changedGoal("Peak displacement ≤ 0.45",{...distance,next:.44}));
  assert.throws(()=>changedGoal("Peak displacement ≤ 0.45 mm/s",{...distance,next:.44}));
});

test("a decimal amendment cannot promote a conditional preference to a binding objective",()=>{
  const goal="如果峰值位移不超过 1 mm，最小化杆件体积。至少完成 6 组试算。";
  const original=requirements(goal), [bound]=original.upper;
  assert.equal(original.objective,undefined);
  for (const next of [.44,1.2e-7,2]) {
    const revised=changedGoal(goal,{...bound,next});
    assert.deepEqual(requirements(revised),{...original,upper:[{...bound,limit:next}]});
    assert.equal(changedGoal(revised,{...bound,limit:next,next:1}),goal);
  }
  const explicit="峰值位移不超过 1 mm。最小化杆件体积。";
  assert.equal(requirements(changedGoal(explicit,{...bound,next:.44})).objective,"min_member_volume");
});

test("only a reviewed resume can change a limit; an old selection cannot be exported as current",async()=>{
  const original="Private title. Peak displacement ≤ 25 mm.";
  const programs=files({...data(),goal:original});
  const {ref}=await verify(programs);
  const change={...requirements(original).upper[0],next:15};
  const review={goal:original.replace("25","15"),change};
  const open=(enabled=true,history=[])=>harnessHandoff({
    pool:{members:[{id:agents[0]}]},handoff:{resume:ref,...(enabled?{review:true}:{})},
    authoredLese:true,connection:{model:"replacement"},notify(){},
  },methods,history);
  for (const invalid of [false,null,"yes",{}]) assert.throws(()=>handoffMode({resume:ref,review:invalid}));
  assert.throws(()=>handoffMode({stopAfter:3,review:true}));
  await assert.rejects(open(false).restore(programs,()=>{},review));
  for (const invalid of [undefined,{}, {...review,goal:original},{...review,change:null},{...review,authorize:true}]) {
    const restored=[];
    await assert.rejects(open(true,restored).restore(programs,()=>{},invalid));
    assert.deepEqual(restored,[]);
  }
  const kept=await open().restore(programs,()=>{},{goal:original,change:null});
  assert.equal(kept.goal,original);
  const history=[],handoff=open(true,history);
  const planner=await handoff.restore(programs,()=>{},review);
  assert.equal(planner.goal,review.goal);
  assert.equal(planner.startingCalls,4);
  assert.equal(handoff.previous().goal,original);
  assert.deepEqual(handoff.previous().change,change);
  const result={history,phase:"done",selection:2,jobs:3,previous:handoff.previous()};
  const usage=[5,6].map(round=>({round,ms:1,status:200,model:"replacement"}));
  assert.throws(()=>harnessDocument(result,usage,"en",agents),/limit_exceeded:2:max_displacement/);
  const doc=harnessDocument({...result,selection:1},usage,"zh-CN",agents);
  assert.match(doc,/最大位移 ≤ 25 → ≤ 15 mm/);
  const record=JSON.parse(doc);
  assert.deepEqual(record.readout.selectionRules,requirements(review.goal));
  assert.deepEqual(record.readout.limitChange,change);
  assert.match(record.readout.facts[1][0],/沿用读数/);
  assert.match(record.readout.facts[1][1],/原上限 · 最大位移 20 ≤ 25 mm · 最大力 2 N · 最大位移 20 > 15 mm/);
  assert.match(harnessStatus("zh-CN",{issue:"checkpoint_unsupported"}),/更新配套运行时.*尚未调用模型/);
  assert.doesNotMatch(doc,/Private title/);
});

test("a reused reading keeps one display value near either side of a limit change",()=>{
  const {history,model,usage}=data();
  const mm=[.440000001,.449999999,.44];
  history.forEach((row,i)=>{
    row.readings[1][0]=row.metrics.max_displacement=mm[i]/1000;
  });
  const goal="Peak displacement ≤ 0.45 mm.";
  const change={...requirements(goal).upper[0],next:.44};
  const previous={count:3,model,usage,goal,change};
  const more=[5,6].map(round=>({round,ms:1,status:200,model:"replacement"}));
  const result={history,phase:"done",selection:3,jobs:3,previous};
  const {readout}=JSON.parse(harnessDocument(result,more,"en",agents));
  assert.deepEqual(readout.facts.map(([,text])=>text.match(/Peak displacement [^·]+? mm/g)),[
    ["Peak displacement 0.440000001 ≤ 0.45 mm","Peak displacement 0.440000001 > 0.44 mm"],
    ["Peak displacement 0.449999999 ≤ 0.45 mm","Peak displacement 0.449999999 > 0.44 mm"],
    ["Peak displacement 0.44 ≤ 0.45 mm","Peak displacement 0.44 ≤ 0.44 mm"],
  ]);
});

test("an offline handoff keeps the load scope, not the free-form request",()=>{
  const {history,usage,model}=data();
  const more=[5,6].map(round=>({round,ms:1,status:200,model:"replacement"}));
  // Two loads on one design, a single load on a different one.
  history[2].input.members[0][2]=300;
  history[2].readings[1][0]=history[2].metrics.max_displacement=.01;
  const change={metric:"max_displacement",unit:"mm",limit:25,next:22};
  const compare=(scope,locale)=>{
    const goal="Private title. Peak displacement ≤ 25 mm. Run at least 3 trials."+scope;
    const previous={count:3,model,usage,goal,change};
    const json=harnessDocument({history,phase:"done",selection:1,jobs:3,previous},more,locale,agents);
    assert.doesNotMatch(json,/Private title/);
    const {trials,readout}=JSON.parse(json);
    const rules=readSelectionRules(readout.selectionRules);
    assert.deepEqual(rules,requirements(changedGoal(goal,change)));
    return {notes:readout.notes.join(" "),conflict:selectionConflict(trials,3,rules)};
  };
  assert.equal(compare("","en").conflict,undefined);
  const scoped=compare(" Both load cases.","en");
  assert.equal(scoped.conflict,"missing_load_case:3");
  assert.match(scoped.notes,/at least 2 distinct load cases.*at least 3 trials/i);
  assert.match(compare(" 两档载荷均需满足。","zh-CN").notes,/至少 2 种不同工况.*至少 3 组/);
});

test("a portable reference carries exactly two fields and never grants execution",async()=>{
  const {ref}=await verify(files());
  const code=bookmarkText(ref);
  assert.equal(code,ref.projectId+"#"+ref.digest);
  assert.deepEqual(readBookmarkText(" "+code+"\n"),ref);
  assert.throws(()=>bookmarkText({...ref,approved:true}));
  for (const invalid of ["",null,code.slice(0,-1),code+"#replay",code+"?approved=1","file://"+code,
    code.repeat(3),JSON.stringify({...ref,model:"other"}),ref.projectId+"#"+ref.digest.toUpperCase()]) {
    assert.throws(()=>readBookmarkText(invalid));
  }
  assert.throws(()=>handoffMode({resume:readBookmarkText(code),approved:true}));
});

test("A bookmark pins the project and every source, not an authority or session",async()=>{
  const {data:loaded,ref}=await verify(files());
  assert.deepEqual(loaded,data());
  for (const change of [f=>f.reverse(),f=>f.pop(),f=>f[0].source+=" + 1",f=>f[2].source+=" ",
    f=>f[5].name=f[1].name,f=>f[1].binding="external"]) {
    const p=files();
    change(p);
    await assert.rejects(verify(p,ref),/checkpoint_invalid/);
  }
  await assert.rejects(verify(files(),{...ref,projectId:"p2"}),/checkpoint_invalid/);
  for (const unsupported of [{stopAfter:2},{resume:ref,approved:true},{resume:ref,stopAfter:3},
    {resume:{...ref,session:"old"}}]) assert.throws(()=>handoffMode(unsupported));
});

test("Checkpoint parsing enforces receipts, call ledger, project and agent scope even before pinning",async()=>{
  for (const change of [v=>v.history[2].jobId="j2",v=>v.history[1].modelId="m1",v=>v.history[2].trial=4,
    v=>v.history[0].projectId="other",v=>v.history[1].workerId="other",v=>v.history[1].inspected=["focus"],
    v=>v.usage.pop(),v=>v.usage[1].round=1,v=>v.usage[2].status=404,v=>v.usage[1].tokens.input=-5,
    v=>v.usage[0].session="old",v=>v.approved=true,v=>v.messages=[]]) {
    const item=data();
    change(item);
    await assert.rejects(verify(files(item)),/checkpoint_invalid/);
  }
});

test("an eight-call checkpoint has room for new drivers and a decision, but not another trial",async()=>{
  for (const minimum of [3,4]) {
    const snapshot=data();
    snapshot.goal="Run at least "+minimum+" trials.";
    snapshot.usage.push(...snapshot.usage.map(u=>({...u,round:u.round+4})));
    const saved=files(snapshot);
    const {ref}=await verify(saved);
    const history=[];
    const handoff=harnessHandoff({pool:{members:[{id:agents[0]}]},handoff:{resume:ref},authoredLese:true,
      connection:{model:"replacement"},notify(){}},methods,history);
    const planner=await handoff.restore(saved,()=>{});
    assert.equal(planner.startingCalls,8);
    if (minimum===4) {
      assert.throws(()=>createHarnessPlanner(planner,methods,()=>{}),/resume_budget:3:2/);
    } else {
      assert.doesNotThrow(()=>createHarnessPlanner(planner,methods,()=>{}));
      const out={history,phase:"done",selection:2,jobs:3,previous:handoff.previous()};
      const usage=[9,10].map(round=>({model:"replacement",round,status:200,ms:12}));
      const report=JSON.parse(harnessDocument(out,usage,"en",agents));
      assert.equal(report.modelCalls.length,10);
      assert.equal(report.trials.length,3);
    }
    snapshot.usage.push({...snapshot.usage[0],round:9});
    await assert.rejects(async()=>verify(files(snapshot)),/checkpoint_invalid/);
  }
});

test("driver correction must still reserve one decision even with no minimum left",()=>{
  assert.equal(resumeShortfall(3,3,8),undefined);
  assert.equal(resumeShortfall(3,3,9),"2:1");
  assert.equal(resumeShortfall(undefined,3,9),"2:1");
  assert.equal(resumeShortfall(3,3,9,false),undefined);
  assert.equal(resumeShortfall(4,3,8),"3:2");
});

test("A new planner receives verified rows and one proposal, never the prior grant",async()=>{
  const {ref}=await verify(files());
  const storage=new Map();
  const index=harnessBookmarks(()=>({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}));
  index.remember(ref);
  index.remember(ref);
  assert.deepEqual(index.read(),[ref]);
  assert.equal([...storage.values()][0],JSON.stringify([ref]));
  const history=[];
  const handoff=harnessHandoff({pool:{members:[{id:agents[0]}]},handoff:{resume:ref},authoredLese:true,
    connection:{model:"replacement"},notify(){}},methods,history);
  const planner=await handoff.restore(files(),()=>{});
  assert.equal(planner.connection.model,"replacement");
  assert.equal(planner.goal,data().goal);
  assert.equal(planner.startingCalls,4);
  assert.deepEqual(planner.archive,{verifiedThrough:3,lastVerifiedLese:"c"});
  assert.deepEqual(history,data().history);
  await assert.rejects(handoff.restore(files(),()=>{}),/checkpoint_invalid/);
  index.forget({...ref,digest:"a".repeat(64)});
  assert.equal(index.read().length,1);
  index.forget(ref);
  assert.deepEqual(index.read(),[]);
});

test("only a matching, confirmed project claim retires the original checkpoint",async()=>{
  const {ref}=await verify(files());
  const handoff=harnessHandoff({pool:{members:[{id:agents[0]}]},handoff:{resume:ref},authoredLese:true,
    connection:{model:"replacement"},notify(){}},methods,[]);
  assert.throws(()=>handoff.confirmClaim(ref,2),/checkpoint_invalid/);
  await handoff.restore(files(),()=>{});
  for (const [receipt,revision] of [[ref,1],[ref,3],[{...ref,projectId:"other"},2],[{...ref,digest:"0".repeat(64)},2]]) {
    assert.throws(()=>handoff.confirmClaim(receipt,revision),/checkpoint_invalid/);
    assert.equal(handoff.recordedThrough(),undefined);
  }
  handoff.confirmClaim(ref,2);
  assert.equal(handoff.recordedThrough(),3);
  assert.throws(()=>handoff.confirmClaim(ref,2),/checkpoint_invalid/);
});

test("a confirmed selection from the checkpoint exports without inventing another trial",async()=>{
  const {ref}=await verify(files());
  const history=[];
  const handoff=harnessHandoff({pool:{members:[{id:agents[0]}]},handoff:{resume:ref},authoredLese:true,
    connection:{model:"replacement"},notify(){}},methods,history);
  const planner=await handoff.restore(files(),()=>{});
  planner.notify({phase:"drivers",drivers:{activate:"new driver",observe:"new reader"}});
  planner.notify({phase:"program",source:"finish"});
  assert.deepEqual(handoff.finalPrograms(),[
    {name:"Study-next-activate.lese",source:"new driver"},
    {name:"Study-next-observe.lese",source:"new reader"},
    {name:"Study-finish.lese",source:"finish"},
  ]);
  const usage=[5,6].map(round=>({model:"replacement",round,status:200,ms:11}));
  const result={history,phase:"done",selection:2,jobs:3,previous:handoff.previous()};
  const report=JSON.parse(harnessDocument(result,usage,"en",agents));
  assert.equal(report.modelCalls.length,6);
  assert.deepEqual(report.trials.map(row=>row.jobId),["j1","j2","j3"]);
  assert.match(report.readout.notes[1],/3 read back from project · 0 new solves/);
  assert.throws(()=>harnessDocument(result,usage.slice(0,1),"en",agents),/incomplete/);
});
