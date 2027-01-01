import assert from "node:assert/strict";
import test from "node:test";
import { createHarnessPlanner, harnessIssue } from "../ui/hub-harness.js";
import { driverCard, proposalCard, syntaxHint, correctedCard } from "../ui/hub-harness-cards.js";
import { proposedAction } from "../ui/hub-harness-lese.js";
import { harnessStatus } from "../ui/hub-harness-panel.js";
import { instruction } from "../ui/shared/harness-decision.js";

const tool="solve_spring_1d", methods=[tool];
const input={tool,nodes:[[0,true,0],[1,false,1]],members:[[0,1,100]]};
const verified={trial:1,input,jobId:"private-job",workerId:"private-worker",
  metrics:{max_displacement:0.01,max_force:1},readings:[[0],[0.01]]};

test("Authorship exposes grammar and live capabilities, not an executable solution or private IDs",()=>{
  const goal="Use a spring";
  const cards=proposalCard(goal,methods,[],8);
  const prompt=JSON.parse(cards.at(-1).content);
  assert.equal(prompt.goal,goal);
  assert.deepEqual(prompt.verified,[]);
  assert.deepEqual(prompt.tools.map(t=>t.tool),methods);
  for (const {content} of [...driverCard(),...cards]) {
    assert.doesNotMatch(content,/fn main\([^)]*\)\s*=|\[\[0,|solve_truss_3d/);
  }
  const [system,user]=proposalCard(goal,methods,[verified],7);
  assert.match(system.content,/revise/);
  assert.doesNotMatch(user.content,/private-job|private-worker/);
  assert.deepEqual(JSON.parse(user.content).verified[0].readings,verified.readings);
});

test("Sealing a draft still requires the common schema and a verified base",()=>{
  const draft={nodes:JSON.stringify(input.nodes),members:JSON.stringify(input.members)};
  const first=instruction(proposedAction(tool,draft,methods,[]),methods,[]);
  assert.deepEqual(first.trial.input,input);
  const revise=fields=>proposedAction("revise",fields,methods,[verified]);
  const change={base:"1",members:"[[0,1,200]]"};
  assert.throws(()=>revise({...change,base:"2"}),/missing_receipt/);
  assert.throws(()=>revise({...change,members:"[]"}),/edit_row/);
  assert.throws(()=>revise({...change,members:draft.members}),/duplicate/);
  assert.throws(()=>revise({...change,tool:"solve_spring_1d"}),/lese_extra_field/);
  assert.throws(()=>instruction(revise({...change,members:"[[0,1,-2]]"}),methods,[verified]),/harness:/);
  assert.throws(()=>proposedAction("finish",{selection:"1",...draft},methods,[verified]),/lese_extra_field/);
  const second=instruction(revise(change),methods,[verified]);
  assert.deepEqual(second.trial.input.nodes,input.nodes);
  assert.equal(second.trial.input.members[0][2],200);
  assert.equal(verified.input.members[0][2],100);
});

test("Hints describe the rejected function without copying literals into diagnostics or fixing source",()=>{
  const malformed='fn helper() = "private((((" \nfn main() = bind(x: "unbalanced)", body: missing(';
  assert.equal(syntaxHint(malformed),"missing_close:2:2");
  const card=correctedCard(driverCard(),malformed,"lese_driver_observe_syntax:missing_close:2:2");
  assert.match(card.at(-1).content,/Fix observe.*Function #2 has 2 more/);
  assert.doesNotMatch(card.at(-1).content,/private/);
  assert.equal(card.at(-2).content,malformed);
  assert.equal(syntaxHint("fn main() = true)"),"extra_close:1");
  assert.equal(syntaxHint("fn main() = bind(h, true, h)"),"positional:1");
  assert.equal(syntaxHint('fn main() = "READ; (foo"'),"");
  assert.equal(syntaxHint("fn main() = gui.click(handle: x)"),"target");
  const retry=correctedCard([],malformed,"lese_proposal_syntax:lse1107:14:56");
  assert.match(retry.at(-1).content,/LSE1107 at line 14, column 56.*Function #2 has 2 more/);
  assert.doesNotMatch(retry.at(-1).content,/private/);
});

function setup(request,invoke) {
  const requests=[],records=[],events=[];
  const planner=createHarnessPlanner({goal:"Try",connection:{model:"fixture"},authoredLese:true,
    signal:new AbortController().signal,notify:e=>events.push(e),record:e=>records.push(e),invoke,
    request:async args=>{requests.push(args);return request(args);}},methods,()=>{});
  return {planner,requests,records,events};
}

test("A three-trial Lese resume must afford new drivers, outstanding trials and finish",()=>{
  const resume=(startingCalls,goal)=>createHarnessPlanner({
    authoredLese:true,startingCalls,goal,archive:{verifiedThrough:3},
    request:()=>assert.fail("unexpected model request"),
  },methods,()=>{});
  const six="Peak displacement ≤ 0.44 mm. Run at least 6 trials.";
  for (const [used,goal,issue] of [
    [6,six,"resume_budget:5:4"],
    [7,six,"resume_budget:5:3"],
    [7,"至少完成 5 组试算。","resume_budget:4:3"],
  ]) {
    assert.throws(()=>resume(used,goal),error=>
      error.message==="harness:"+issue && harnessIssue(error,"restoring")===issue);
  }
  for (const [used,goal] of [[4,six],[5,six],[6,"Run at least 5 trials."],
    [7,"Run at least 3 trials."],[7,"Check 6 load cases."]]) {
    assert.doesNotThrow(()=>resume(used,goal));
  }
});

test("a correction cannot spend a turn reserved for a required trial or the final selection",async()=>{
  for (const startingCalls of [5,4]) {
    const rounds=[];
    const planner=createHarnessPlanner({authoredLese:true,startingCalls,goal:"Run at least 6 trials.",
      archive:{verifiedThrough:3},connection:{model:"fixture"},signal:new AbortController().signal,
      record:e=>rounds.push(e.round),notify(){},request:async()=>'{"activate":"incomplete"}'},methods,()=>{});
    const blocked=startingCalls===5;
    const issue=blocked?"repair_budget:5:4":"lese_driver_format";
    await assert.rejects(planner.prepareDrivers(()=>{}),{message:"harness:"+issue});
    assert.deepEqual(rounds,blocked?[6]:[5,6]);
    if (blocked) {
      assert.match(harnessStatus("en",{issue}),/Correction not sent.*5 model calls.*4 remain/);
      assert.match(harnessStatus("zh-CN",{issue}),/未请求纠错.*5 次.*4 次/);
      assert.doesNotMatch(harnessStatus("en",{issue}),/No new request|checkpoint is unchanged/);
    }
  }
});

for (const stage of ["notify","handoff","request","late handoff"]) {
  test("Planning accounts only for entered requests: "+stage,async()=>{
    const records=[],rounds=[];
    const stopped=Error("harness:unconfirmed"), local=Error("planning notification failed");
    let current=true,requests=0;
    const planner=createHarnessPlanner({
      goal:"Try",authoredLese:true,connection:{model:"fixture"},startingCalls:5,
      signal:new AbortController().signal,record:entry=>records.push(entry.round),
      notify(event) {
        if (event.phase!=="planning") return;
        rounds.push(event.round);
        if (stage==="notify") throw local;
        if (stage==="handoff") current=false;
      },
      request() {
        requests++;
        if (stage==="request") throw Error("transport");
        current=false;
        return "obsolete";
      },
    },methods,()=>{if (!current) throw stopped;});
    const error=await planner.prepareDrivers(()=>{}).catch(e=>e);
    const entered=stage==="request" || stage==="late handoff";
    assert.deepEqual({rounds,requests,records,issue:error?.message},{
      rounds:[6],requests:entered?1:0,records:entered?[6]:[],
      issue:stage==="request"?"harness:provider":stage==="notify"?local.message:stopped.message,
    });
    if (stage!=="request") assert.equal(error,stage==="notify"?local:stopped);
  });
}

test("Rejected drivers allow one local correction only, never a host-generated fallback",async()=>{
  const {planner,requests,records,events}=setup(()=>'{"activate":"incomplete"}');
  assert.throws(()=>planner.visit("prepare",tool),/unconfirmed/);
  await assert.rejects(planner([],()=>{}),/lese_driver_format/);
  assert.equal(requests.length,2);
  assert.equal(requests[0].output,"json");
  assert.equal(requests[1].messages.at(-2).content,'{"activate":"incomplete"}');
  assert.match(requests[1].messages.at(-1).content,/lese_driver_format/);
  assert.deepEqual(records.map(r=>r.round),[1,2]);
  assert.ok(events.every(e=>e.phase==="planning"));
  assert.throws(()=>planner.visit("read"),/unconfirmed/);
});

test("A lost carrier is not treated as a syntax error or a reason to bill another call",async t=>{
  const prior=globalThis.window;
  t.after(()=>{if (prior===undefined) delete globalThis.window; else globalThis.window=prior;});
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  const {planner,requests,events}=setup(()=>JSON.stringify({activate:"unverified",observe:"unverified"}),
    async()=>{throw Error("lese:transport");});
  await assert.rejects(planner([],()=>{}),/lese_transport/);
  assert.equal(requests.length,1);
  assert.ok(events.every(e=>e.phase==="planning"));
});

test("Only bounded pre-dispatch VM diagnostics reach the repair card and the operator",async t=>{
  const prior=globalThis.window;
  t.after(()=>{if (prior===undefined) delete globalThis.window; else globalThis.window=prior;});
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  const bad=JSON.stringify({activate:'fn main() = bind(b, "private_marker_42")',observe:"unverified"});
  const {planner,requests,events}=setup(()=>bad,async()=>{throw "lese:admission:lse1106:1:19";});
  const issue="lese_driver_activate_syntax:lse1106:1:19";
  await assert.rejects(planner([],()=>{}),{message:"harness:"+issue});
  assert.equal(requests.length,2);
  const hint=requests[1].messages.at(-1).content;
  assert.match(hint,/Check activate.*LSE1106 at line 1, column 19.*colon/);
  assert.doesNotMatch(hint,/private_marker_42/);
  assert.deepEqual(events.filter(e=>e.phase==="rejected").map(e=>e.issue),[issue,issue]);
  assert.match(harnessStatus("en",{issue}),/No solve submitted.*Action script.*LSE1106.*line 1, column 19/);
  assert.match(harnessStatus("zh-CN",{issue}),/本轮未提交求解.*第 1 行，第 19 列/);
  const over="lese_proposal_admission:control";
  assert.match(harnessStatus("en",{issue:over}),/at most 3 fields/);
  for (const msg of [proposalCard("inspect",["solve_truss_3d"],[],8)[0],
    correctedCard([],bad,over).at(-1),correctedCard([],bad,"lese_proposal_syntax:lse1110:4:21").at(-1)]) {
    assert.match(msg.content,/16 GUI calls.*at most 3 fields.*Omit optional label/);
    assert.doesNotMatch(msg.content,/private_marker_42|fn main\(\)\s*=/);
  }
});

test("A trailing count is a source error, never a host-side edit or a retry after dispatch",async t=>{
  const prior=globalThis.window;
  t.after(()=>{if (prior===undefined) delete globalThis.window; else globalThis.window=prior;});
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  const bad=JSON.stringify({activate:'fn main(control: string) = "test"\n6',observe:"unverified"});
  const {planner,requests,events}=setup(()=>bad,async()=>{throw "lese:admission:lse1006:2:1";});
  const issue="lese_driver_activate_syntax:lse1006:2:1";
  await assert.rejects(planner([],()=>{}),{message:"harness:"+issue});
  assert.equal(requests.length,2);
  assert.match(requests[0].messages[0].content,/Never print counts/);
  assert.equal(requests[1].messages.at(-2).content,bad);
  assert.match(requests[1].messages.at(-1).content,/Check activate.*LSE1006 at line 2, column 1.*trailing count/);
  assert.deepEqual(events.filter(e=>e.phase==="rejected").map(e=>e.source),Array(2).fill(JSON.parse(bad).activate));
  assert.match(harnessStatus("en",{issue}),/No solve submitted.*trailing count/);
  assert.match(harnessStatus("zh-CN",{issue}),/本轮未提交求解.*第 2 行，第 1 列.*计数/);
  assert.throws(()=>planner.visit("prepare",tool),/unconfirmed/);
});

test("Fallback syntax positions describe functions, not imaginary VM line numbers",()=>{
  for (const [detail,en,zh] of [
    ["positional:2",/function #2.*colon/,/第 2 个函数.*冒号/],
    ["extra_close:1",/function #1.*extra closing/,/第 1 个函数.*多了右括号/],
    ["missing_close:3:2",/function #3.*parentheses: 2/,/第 3 个函数.*缺少 2 个右括号/],
  ]) {
    const issue="lese_proposal_syntax:"+detail;
    const english=harnessStatus("en",{issue}),chinese=harnessStatus("zh-CN",{issue});
    assert.match(english,/No solve submitted.*Proposal script/);
    assert.match(english,en);
    assert.match(chinese,/本轮未提交求解.*方案脚本/);
    assert.match(chinese,zh);
    assert.doesNotMatch(english+chinese,/lese_proposal|line \d|第 \d+ 行/);
  }
  // Pinned native parser: the revision with "bind(x0," fails at the comma.
  const issue="lese_proposal_syntax:lse1106:5:20";
  assert.match(harnessStatus("zh-CN",{issue}),/LSE1106.*第 5 行，第 20 列.*参数名后缺少冒号/);
  assert.match(harnessStatus("en",{issue}),/LSE1106.*line 5, column 20.*colon/);
  assert.match(harnessStatus("en",{issue:"lese_proposal_syntax:lse1107:1:15"}),/closing parenthesis/);
  assert.match(harnessStatus("en",{issue:"lese_proposal_syntax:lse9999:2:3"}),/LSE9999.*line 2, column 3$/);
  for (const detail of ["lse1106:2","positional:0","extra_close:2:8","missing_close:1","other:3"]) {
    assert.doesNotMatch(harnessStatus("en",{issue:"lese_proposal_syntax:"+detail}),/No solve submitted/);
  }
});

test("No retry after a possible effect, malformed report or untrusted diagnostic",async t=>{
  const prior=globalThis.window;
  t.after(()=>{if (prior===undefined) delete globalThis.window; else globalThis.window=prior;});
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  const result={type:"string",value:"guessed"};
  for (const invoke of [
    async()=>{throw Error("lese:admission:control:private");},
    async()=>{throw "lese:admission:lse1106:8194:15";},
    async()=>{throw "lese:admission:lse1106:0:3";},
    async()=>JSON.stringify({status:"failed",result}),
    async()=>JSON.stringify({status:"cancelled",result}),
    async()=>JSON.stringify({execution_failure:{code:"execution_failed"},result}),
    async()=>JSON.stringify({possible_partial_effects:true,result}),
    async()=>JSON.stringify({error:"private"}),
    async()=>"{",
    async(cmd,data)=>{
      if (cmd==="lese_reply") return;
      await data.effects.onmessage({...data.scope,transport_version:1,request_id:1,operation:"gui.list",arguments:{},budget_ms:50});
      throw Error("lese:admission:control");
    },
  ]) {
    const {planner,requests,events}=setup(()=>JSON.stringify({activate:"unverified",observe:"unverified"}),invoke);
    await assert.rejects(planner([],()=>{}),{message:"harness:lese_transport"});
    assert.equal(requests.length,1);
    assert.ok(!events.some(e=>e.phase==="rejected"));
  }
  assert.match(harnessStatus("en",{issue:"lese_transport"}),/Check Workbench/);
});
