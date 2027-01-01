// Test data only. No network, truss, desktop dispatch or production prompt.
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { createHarnessPlanner } from "../../apps/hub-gui/ui/hub-harness.js";
import { runNativeLese, registeredVisit, runObservedLese, visitProgram } from "../../apps/hub-gui/ui/shared/lese-visit.js";
import { dataProgram } from "../../apps/hub-gui/ui/shared/harness-checkpoint.js";
import { navigation, observation } from "../../apps/hub-gui/ui/shared/leselang-gui-observation.js";
import { driver, proposal } from "./hub-harness-author.shared.mjs";
import { beamCheckpoint, digest } from "./workbench-beam-handoff.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
const tool="solve_spring_1d";

const vmOptions={
  skip:root ? false : "set KYUUBIKI_LESELANG_ROOT to a built Leselang checkout",timeout:30000,
};

async function vmHost(t) {
  await describeLeselang(root);
  const {createNodeAgentTransport}=await import(pathToFileURL(path.resolve(root,"packages/javascript/dist/node/index.js")));
  const old=globalThis.window;
  t.after(()=>{ if(old===undefined) delete globalThis.window; else globalThis.window=old; });
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  const {signal}=new AbortController();
  const executed=[];
  let carrier;
  async function invoke(cmd,data) {
    if (cmd==="lese_reply") return carrier.reply(data.reply);
    assert.equal(cmd,"lese_execute");
    executed.push({source:data.source,args:data.arguments});
    carrier=createNodeAgentTransport({executable:leseWorker(root),catalog:r=>r});
    try {
      return await carrier.execute({scope:data.scope,source:data.source,arguments:data.arguments,
        onRequest:r=>{void data.effects.onmessage(r);}},signal);
    } finally { await carrier.close(data.scope); }
  }
  return {signal,executed,invoke};
}

test("Authored studies: the registered Lese VM seals fresh drafts and the visits retain their source",vmOptions,async t=>{
  const {signal,executed,invoke}=await vmHost(t);
  const calls=[],notices=[],usage=[];
  const build=proposal(tool,{nodes:"[[0,true,0],[1,false,0.1]]",members:"[[0,1,500]]",label:"Elastic"});
  const revise=proposal("revise",{base:"1",members:"[[0,1,600]]"});
  const finish=proposal("finish",{selection:"2",note:"Checked."});
  const stale=visitProgram("receipt");
  const answers=[JSON.stringify(driver),stale,build,revise,finish];
  const plan=createHarnessPlanner({connection:{model:"internal-test"},goal:"One elastic element",
    authoredLese:true,signal,invoke,notify:n=>notices.push(n),record:e=>usage.push(e),
    request:async({messages,output})=>{
      calls.push({messages,output});
      return answers.shift();
    },
  },[tool],()=>{});
  const history=[],ready=()=>{};
  const first=await plan(history,ready);
  assert.equal(first.action,"solve");
  assert.equal(first.trial.input.members[0][2],500);
  assert.deepEqual(plan.visit("prepare",tool),{stage:"prepare",source:driver.activate,control:tool});
  assert.deepEqual(plan.visit("read"),{stage:"read",source:driver.observe});
  assert.deepEqual(plan.visit("selection"),{stage:"selection",source:driver.observe});
  assert.equal(calls[2].messages.at(-2).content,stale);
  assert.match(calls[2].messages.at(-1).content,/lese_proposal_readback/);
  const record=trial=>({...trial,trial:history.length+1,metrics:{max_force:0.1,
    max_displacement:0.1/trial.input.members[0][2]},readings:[[0],[0.1/trial.input.members[0][2]]]});
  history.push(record(first.trial));
  const next=await plan(history,ready);
  assert.equal(next.trial.base,1);
  assert.deepEqual(next.trial.input.members,[[0,1,600]]);
  assert.deepEqual(JSON.parse(calls[3].messages.at(-1).content).verified[0].metrics,history[0].metrics);
  history.push(record(next.trial));
  assert.equal((await plan(history,ready)).selection,2);
  assert.deepEqual(calls.map(c=>c.output),["json","lese","lese","lese","lese"]);
  assert.deepEqual(usage.map(c=>c.round),[1,2,3,4,5]);
  assert.deepEqual(executed.map(e=>e.source),[driver.activate,driver.observe,stale,build,revise,finish]);
  assert.match(executed[0].args.control,/^probe_[0-9a-f]{32}$/);
  assert.deepEqual(notices.filter(n=>n.phase==="program").map(n=>n.source),[build,revise,finish]);
  const rejected=notices.filter(n=>n.phase==="rejected");
  assert.deepEqual(rejected,[{phase:"rejected",round:2,issue:"lese_proposal_readback",stage:"proposal",source:stale}]);
});

const freshId=()=>randomUUID().replaceAll("-","");

// Compile a newly generated synthetic literal only. Runtime recovery reads
// project files as data and must never execute a received checkpoint.
test("Lese checkpoint: Unicode, escaping and measurement precision survive the VM",vmOptions,async t=>{
  const {signal,invoke}=await vmHost(t);
  const data={goal:"\u652f\u67b6 \"A\"\n120 N \u00b7 \u2264 0.45 mm\\tip",
    note:"gui.click(target: test) is text",inputs:[-120,188.226,9e-6],reading:0.0004499987272422};
  const {source}=dataProgram("Study-checkpoint.lese",data);
  const scope={window:"hub",epoch:freshId(),session:freshId()};
  const visit=registeredVisit(scope,{},()=>{});
  const seen=[];
  try {
    const report=await runNativeLese(invoke,scope,source,request=>{
      seen.push(request.operation);
      assert.equal(request.operation,"gui.list");
      return visit.handle(request);
    },signal);
    assert.deepEqual(seen,["gui.list"]);
    assert.equal(report.result.type,"string");
    assert.equal(report.result.value,JSON.stringify(data));
  } finally { visit.close(); }
});

// Generate a trusted legacy fixture here. Never evaluate an imported project file.
test("The v1 checkpoint still observes the exact job and version on the pinned VM",vmOptions,async t=>{
  const {signal,invoke}=await vmHost(t);
  const receipt={projectId:"project",modelId:"model",versionId:"v1",jobId:"j1",status:"completed"};
  const stages=["project","section","geometry","support","load","save","solve","result"];
  const timeline=stages.map(stage=>({event:"accepted",stage,sha256:digest(stage),receipt}));
  const source=beamCheckpoint("Check saved result",timeline,JSON.stringify(receipt));
  assert.ok(source.startsWith("// Kyuubiki beam checkpoint v1 | Lese 0.5.0 | read-only\n"));
  for (const change of [null,{jobId:"j2"},{versionId:"v2"}]) {
    const actual=JSON.stringify({...receipt,...change});
    const scope={window:"workbench",epoch:freshId(),session:freshId()};
    const visit=registeredVisit(scope,{receipt:observation("Receipt",()=>actual)},()=>{});
    try {
      const report=await runNativeLese(invoke,scope,source,request=>{
        assert.ok(["gui.list","gui.find","gui.observe"].includes(request.operation),request.operation);
        return visit.handle(request);
      },signal);
      const value=report.result.value;
      assert.equal(value,change ? "mismatch" : actual);
      if (change) assert.throws(()=>visit.verify(value,"receipt"),/lese:readback/);
      else visit.verify(value,"receipt");
    } finally { visit.close(); }
  }
});

// An in-memory project, not an installed study. Only the host knows the
// operation ID. The second visit is read-only, even when the first reply is lost.
test("Lese project title: read back the same operation, never replay an uncertain edit",vmOptions,async t=>{
  const vm=await vmHost(t);
  for (const mode of ["confirmed","takeover","lost_ack","foreign_ack"]) {
    await t.test(mode,async()=>{
      const key="article-17",revision=7,title="River after rain",intent=freshId();
      let doc={key,revision,title:"River"};
      let receipt="pending",writes=0,attempts=0,appliedAtLoss,discarded;
      const replies=[];
      const current=observation("Document",()=>JSON.stringify(doc));
      const button=navigation("Apply title",current,()=>true,()=>{
        writes++;
        doc={...doc,title,revision:doc.revision+1};
        receipt=JSON.stringify({key,revision:doc.revision,intent});
      });
      function visit(write) {
        const controls={receipt:observation("Receipt",()=>receipt)};
        if (write) controls.apply_title=button;
        const action=write?"apply_title":undefined;
        async function invoke(cmd,data) {
          if (cmd==="lese_reply") {
            if (data.reply?.error) replies.push(data.reply.error);
            return vm.invoke(cmd,data);
          }
          const dispatch=data.effects.onmessage;
          data.effects.onmessage=request=>{
            if (request.operation==="gui.click") {
              attempts++;
              if (mode==="takeover") doc={key,revision:revision+1,title:"River at dusk"};
            }
            return dispatch(request);
          };
          const raw=await vm.invoke(cmd,data);
          if (write && (mode==="lost_ack" || mode==="foreign_ack")) {
            discarded=raw;
            appliedAtLoss={receipt,writes};
            if (mode==="foreign_ack") receipt=JSON.stringify({key,revision:doc.revision,intent:freshId()});
            throw Error("synthetic lost transport reply");
          }
          return raw;
        }
        return runObservedLese({invoke,signal:vm.signal,scope:{window:"hub",epoch:freshId(),session:freshId()},
          controls,check:()=>{},source:write?driver.activate:driver.observe,control:action,action,output:"receipt"});
      }

      if (mode==="confirmed") {
        const value=await visit(true);
        assert.equal(value,receipt);
      } else {
        await assert.rejects(visit(true),/lese:transport/);
      }
      const observed=await visit(false);
      const saved=structuredClone(doc);
      assert.equal(attempts,1);
      if (mode==="takeover") {
        assert.deepEqual(replies,["stale_revision"]);
        assert.equal(writes,0);
        assert.equal(observed,"pending");
        assert.deepEqual(saved,{key,revision:revision+1,title:"River at dusk"});
        return;
      }
      assert.deepEqual(replies,[]);
      assert.equal(writes,1);
      assert.deepEqual(saved,{key,revision:revision+1,title});
      if (mode!=="confirmed") {
        // Check the cause outside invoke, which deliberately masks transport errors.
        assert.equal(appliedAtLoss.writes,1);
        assert.equal(JSON.parse(discarded).result.value,appliedAtLoss.receipt);
        assert.equal(JSON.parse(appliedAtLoss.receipt).intent,intent);
      }
      const ack=JSON.parse(observed);
      assert.equal(ack.key,saved.key);
      assert.equal(ack.revision,saved.revision);
      assert.equal(ack.intent===intent,mode!=="foreign_ack");
    });
  }
});
