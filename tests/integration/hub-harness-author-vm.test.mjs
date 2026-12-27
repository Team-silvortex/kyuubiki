// Test data only. No network, truss, desktop dispatch or production prompt.
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describeLeselang, leseWorker } from "./leselang-version.shared.mjs";
import { createHarnessPlanner } from "../../apps/hub-gui/ui/hub-harness.js";
import { visitProgram } from "../../apps/hub-gui/ui/shared/lese-visit.js";
import { driver, proposal } from "./hub-harness-author.shared.mjs";

const root=process.env.KYUUBIKI_LESELANG_ROOT;
const tool="solve_spring_1d";

test("Authored studies: the registered Lese VM seals fresh drafts and the visits retain their source",{
  skip:root ? false : "set KYUUBIKI_LESELANG_ROOT to a built Leselang checkout",timeout:30000,
},async t=>{
  await describeLeselang(root);
  const {createNodeAgentTransport}=await import(pathToFileURL(path.resolve(root,"packages/javascript/dist/node/index.js")));
  const old=globalThis.window;
  t.after(()=>{ if(old===undefined) delete globalThis.window; else globalThis.window=old; });
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  const {signal}=new AbortController();
  let carrier;
  const executed=[],calls=[],notices=[],usage=[];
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
