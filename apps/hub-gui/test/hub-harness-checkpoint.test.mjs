import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { requirements } from "../ui/shared/harness-assessment.js";
import { harnessBookmarks } from "../ui/hub-harness-continuation.js";
import { bookmarkText, checkpointPrograms, handoffMode, inspectCheckpoint, readBookmarkText } from "../ui/shared/harness-checkpoint.js";
import { harnessHandoff } from "../ui/hub-harness-handoff.js";
import { harnessStatus } from "../ui/hub-harness-panel.js";

test("The six-row restart brief fits the Hub request and enables both physical limits",()=>{
  const page=readFileSync(new URL("../../../docs/tutorial-first-research.html",import.meta.url),"utf8");
  const goal=page.match(/id="optical-cold-handoff"[^]*?<blockquote>([^]*?)<\/blockquote>/)?.[1]?.trim();
  assert.ok(goal && goal.length<=1000);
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
