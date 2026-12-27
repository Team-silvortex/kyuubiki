import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHarnessPlanner, harnessIssue, runHarness } from "../ui/hub-harness.js";
import { harnessStatus } from "../ui/hub-harness-panel.js";
import { harnessDocument, trialFacts } from "../ui/hub-harness-report.js";
import { proposalCard } from "../ui/hub-harness-cards.js";
import { assess, memberVolumeMm3, requirements, selectionConflict } from "../ui/shared/harness-assessment.js";
import { metricLabel } from "../ui/shared/harness-readout.js";
import { savedModelTransport } from "../ui/hub-model-credentials.js";
import { ModelRequestError } from "../ui/hub-model-protocol.js";
import { availableTools, experiment, harness, solverInput } from "../ui/shared/harness-tools.js";
import { checkInspection, checkedOutcome, harnessMessages, instruction, prepareProof, readTrial } from "../ui/shared/harness-decision.js";
import { readThermalLimits, thermalLimits } from "../ui/shared/harness-thermal.js";

const tool="solve_spring_1d";
const methods=[tool,"solve_unregistered"];
const input={tool,nodes:[[0,true,0],[1,false,2]],members:[[0,1,100]]};
const proposal={action:"solve",label:"Q",input};
const trial=instruction(proposal,methods,[]).trial;
const agents=["worker_a","worker_b"];
const outcome={trial:1,jobId:"job_z",versionId:"version_y",modelId:"model_x",projectId:"project_w",
  workerId:"rust-agent-rpc@worker_a",metrics:{max_displacement:0.02,max_force:2},readings:[[0],[0.02]]};
const row=checkedOutcome(outcome,trial,[],agents);

test("Harness intersects operator schemas with the live pool; no keywords select a preset",()=>{
  assert.deepEqual(availableTools(methods).map(t=>t.id),[tool]);
  for (const invalid of [[],[tool,tool],[null],[...methods].reverse(),["solve_@"]])
    assert.throws(()=>availableTools(invalid),/capabilities/);
  const goal="Not a beam: design a two-stage spring";
  const [,message]=harnessMessages(goal,methods,[row],2);
  const context=JSON.parse(message.content);
  assert.equal(context.goal,goal);
  assert.deepEqual(context.tools.map(t=>t.tool),[tool]);
  assert.deepEqual(context.verified,[{trial:1,input,metrics:row.metrics,readings:row.readings}]);
  assert.equal(context.limits.solvesLeft,harness.maxSolves-1);
  for(const id of [row.jobId,row.versionId,row.modelId,row.projectId,row.workerId,"solve_unregistered"])
    assert.ok(!message.content.includes(id));
  assert.throws(()=>instruction(proposal,["solve_heat_bar_1d"],[]),/unsupported_tool/);
});

test("Harness: malformed geometry and extra write instructions never enter the editor",()=>{
  for (const change of [
    {endpoint:"another-host"}, {nodes:[[0,false,0],[1,false,2]]},
    {nodes:[[0,true,0],[1,false,2],[2,false,0]]}, {nodes:[[0,true,0],[0,false,2]]},
    {nodes:[[0,true,0],[1,2,2]]}, {members:[[0,0,100]]}, {members:[[0,1,0]]},
    {members:[[0,1,100],[1,0,10]]}, {members:[[0,2,100]]}, {members:[[0,1,Infinity]]},
    {members:[[1,0,100]]}, {nodes:[[0,true,0],[1,false]]},
  ]) assert.throws(()=>experiment({...input,...change},methods),/harness:/);
  assert.throws(()=>instruction({...proposal,source:"not executable"},methods,[]),/shape/);
  assert.throws(()=>instruction({...proposal,input:{...input,nodes:[[0,1,0],[1,0,2]]}},methods,[row]),/duplicate:1/);
  assert.deepEqual(solverInput(input).elements,[{id:"e0",node_i:0,node_j:1,stiffness:100}]);
});

test("Revisions can branch from any receipt without mutating the prior experiments",()=>{
  const patch={action:"revise",base:1,label:"Stiffer",changes:[["members",0,"stiffness",200]]};
  const next=instruction(patch,methods,[row]).trial;
  assert.deepEqual(readTrial(next,methods,[row]),next);
  assert.equal(next.input.members[0][2],200);
  assert.equal(input.members[0][2],100);
  assert.equal(row.input.members[0][2],100);
  const second=checkedOutcome({...outcome,trial:2,modelId:"two",versionId:"v2",jobId:"j2",
    workerId:"rust-agent-rpc@worker_b",readings:[[0],[0.01]],metrics:{max_force:2,max_displacement:0.01}},
    next,[row],agents);
  const history=[row,second];
  const branch=instruction({...patch,changes:[["nodes",1,"load_x",1]]},methods,history);
  assert.equal(branch.trial.input.members[0][2],100);
  assert.equal(branch.trial.input.nodes[1][2],1);
  const done={action:"finish",selection:1,note:"The first was sufficient."};
  assert.deepEqual(instruction(done,methods,history),done);
  assert.throws(()=>instruction(done,methods,[]),/missing_receipt/);
  assert.throws(()=>instruction({...patch,base:3},methods,history),/missing_receipt/);
  for (const changes of [[],[...patch.changes,...patch.changes],[["nodes",2,"load_x",1]],
    [["members",0,"id",1]],[["members",0,"stiffness",-2]],[["control",1,"start",1]]])
    assert.throws(()=>instruction({...patch,changes},methods,[row]),/harness:/);
});

test("Commit receipts are ordered and must belong to this run and the inspected workers",()=>{
  const next={...outcome,trial:2,jobId:"new_job",modelId:"new_model",versionId:"new_version"};
  for (const changed of [{trial:3},{jobId:row.jobId},{modelId:row.modelId},{versionId:row.versionId},
    {projectId:"different"},{workerId:"not-a-worker"},{readings:[[0]]},{readings:[[0],[NaN]]},
    {metrics:{max_force:2}},{metrics:{max_force:2,max_displacement:Infinity}},{untrusted:true}])
    assert.throws(()=>checkedOutcome({...next,...changed},trial,[row],agents),/harness:/);
});

function session(decide) {
  const controller=new AbortController(),requests=[],events=[],records=[];
  const options={goal:"two springs",signal:controller.signal,approvedAt:Date.now(),language:"en",
    connection:{protocol:"chat",model:"planner"},current:()=>!controller.signal.aborted,
    pool:{kind:"harness",members:[{id:agents[0]}],solvers:methods},
    notify:event=>events.push(event),record:entry=>records.push(entry),
    frame:new Proxy({},{get(){throw Error("Workbench must not open without a checked experiment");}}),
    async request(call) {
      requests.push(JSON.parse(call.messages[1].content));
      return decide(requests.length,call);
    },
  };
  return {options,requests,events,records,controller};
}

test("Inspection and recheck failures cannot be misreported as malformed model JSON",()=>{
  const message=(phase,detail)=>harnessStatus("en",{phase:"failed",issue:harnessIssue(Error(detail),phase)});
  assert.match(message("decode","unknown"),/Invalid model JSON/);
  assert.match(message("pairing","study:changed"),/Services changed.*No project created/);
  assert.match(message("pairing","handoff:expired"),/timed out.*No project created/);
  assert.match(message("pairing","handoff:model_stopped"),/Stopped in Installer/);
  assert.match(message("pairing","handoff:unconfirmed"),/view not confirmed.*No project created.*Services in front/);
  assert.match(harnessStatus("zh-CN",{phase:"failed",issue:harnessIssue("handoff:unconfirmed","pairing")}),
    /未确认核验页面.*未创建工程.*服务页保持在前台/);
  assert.doesNotMatch(message("save","handoff:unconfirmed"),/No project created|retry/);
  assert.equal(harnessIssue("study:blocked","pairing"),"pool_blocked");
  assert.match(message("pairing","untrusted detail"),/Installer inspection incomplete.*No project created/);
  assert.match(message("checking","untrusted detail"),/pending Workbench jobs/);
  assert.match(message("visible","untrusted detail"),/Result verified.*3D view not confirmed.*do not resubmit/);
  assert.doesNotMatch(message("viewport_observed","harness:unconfirmed"),/Installer|No project created/);
  assert.match(harnessStatus("en",{phase:"failed",issue:"superseded"}),/latest version in the library/);
  assert.match(harnessStatus("en",{phase:"failed",issue:"result_mismatch"}),/Invalid or inconsistent.*saved version and job history; do not resubmit/);
  assert.match(harnessStatus("zh-CN",{phase:"failed",issue:"result_mismatch"}),/结果无效或与回读记录不一致.*勿重复提交/);
  for (const stage of ["selection","selection_observed"])
    assert.match(message(stage,"untrusted detail"),/Selected trial not confirmed.*saved jobs.*do not resubmit/);
  assert.match(harnessStatus("zh-CN",{phase:"failed",issue:"selection_unconfirmed"}),/所选方案.*勿重复提交/);
  assert.doesNotMatch(message("read","untrusted detail"),/JSON|untrusted|No project created/);
});

test("Only rejected proposals get one correction; no invented receipts are used",async()=>{
  for(const invalid of [JSON.stringify({action:"finish",selection:1,note:"premature"}),
      '{"action":"ask","action":"ask","note":"invalid"}', "not JSON",JSON.stringify({...proposal,file:"unknown"})]) {
    const s=session(n=>n===1 ? invalid : JSON.stringify(proposal));
    const next=createHarnessPlanner(s.options,methods,()=>{});
    assert.deepEqual(await next([],()=>{}),{action:"solve",trial});
    assert.equal(s.records.length,2);
    assert.ok(s.requests[1].lastRejectedBeforeExecution);
    assert.deepEqual(s.requests[1].verified,[]);
    assert.equal(s.requests[1].limits.callsIncludingThis,harness.maxCalls-1);
    assert.ok(!JSON.stringify(s.requests[1]).includes(invalid));
  }
  const s=session(()=>"not JSON");
  assert.equal((await runHarness(s.options)).phase,"failed");
  assert.equal(s.requests.length,2);
});

test("Ask, unsupported, missing capabilities and stale permission perform no writes",async()=>{
  for (const action of ["ask","unsupported"]) {
    const s=session(()=>JSON.stringify({action,note:"Need more details"}));
    const result=await runHarness(s.options);
    assert.equal(result.phase,"stopped");
    assert.equal(result.reason,action);
    assert.equal(result.jobs,0);
    assert.equal(s.requests.length,1);
  }
  for (const stale of ["expired","cancelled","unsupported"]) {
    const s=session(()=>JSON.stringify(proposal));
    if(stale==="expired") s.options.approvedAt=0;
    if(stale==="cancelled") s.controller.abort();
    if(stale==="unsupported") s.options.pool.solvers=["solve_unregistered"];
    assert.notEqual((await runHarness(s.options)).phase,"done");
    assert.deepEqual(s.requests,[]);
  }
});

test("Optional 3D review is bound to this trial, never a submit or handoff capability",()=>{
  const spatial="solve_truss_3d", cohort=[spatial];
  const mesh={tool:spatial,nodes:[
    [0,0,0,true,true,true,0,0,0],[.2,0,0,false,true,true,0,0,0],[.4,0,0,false,true,true,50,0,0],
  ],members:[[0,1,.001,7e10],[1,2,.001,7e10]]};
  const inspect=["view_top","select_loads","focus"];
  const decide=(plan,input=mesh)=>instruction({...proposal,input,inspect:plan},cohort,[]).trial;
  const reviewed=decide(inspect);
  assert.deepEqual(prepareProof(reviewed,0).inspect,inspect);
  assert.deepEqual(readTrial(reviewed,cohort,[]),reviewed);
  const feedback=extra=>JSON.parse(harnessMessages("Study",cohort,[{...outcome,...reviewed,...extra}],2)[1].content).verified[0];
  assert.equal(Object.hasOwn(feedback({}),"inspected"),false);
  assert.deepEqual(feedback({inspected:["view_top"]}).inspected,["view_top"]);
  assert.equal(Object.hasOwn(solverInput(reviewed.input),"inspect"),false);
  for (const card of [harnessMessages,proposalCard]) {
    const prompt=card("Study",cohort,[],3)[0].content;
    assert.match(prompt,/view_front shows XZ, view_right YZ, view_top XY/);
    assert.match(prompt,/select_supports means any restrained axis/);
    assert.doesNotMatch(card("Study",methods,[],3)[0].content,/view_top/);
  }
  const saved={...outcome,...reviewed,readings:[[0,0,0],[1e-7,0,0],[2e-7,0,0]],
    metrics:{max_displacement:2e-7,max_stress:50000}};
  const usage=[1,2].map(round=>({model:"test-model",round,status:200,ms:1}));
  const exported=changes=>harnessDocument({history:[{...saved,...changes}],phase:"done",selection:1,jobs:1},
    usage,"en",agents);
  const confirmed=JSON.parse(exported({inspected:[...inspect]}));
  assert.ok(confirmed.readout.facts[0][1].endsWith("Confirmed views: "+inspect.join(" → ")));
  for (const inspected of [undefined,null,inspect.slice(1),[...inspect].reverse(),[...inspect,"focus"],["private"]])
    assert.throws(()=>exported({inspected}),/viewport_unconfirmed/);
  assert.throws(()=>exported({inspect:undefined,inspected:inspect}),/viewport_unconfirmed/);
  assert.throws(()=>exported({inspect:["private"],inspected:["private"]}),/inspection/);
  assert.doesNotMatch(harnessMessages("Study",methods,[],3)[0].content,/select_loads/);
  assert.throws(()=>instruction({...proposal,inspect},methods,[]),/inspection/);
  for (const bad of [[],null,"view_front",["prepare_headless"],["open_truss_3d"],["job/run"],
    ["__proto__"],["view_iso","view_iso"],["select_loads","focus"],["focus",...inspect],
    ["select_loads","view_top","reset","focus"],[...inspect,"view_front","reset"]]) {
    assert.throws(()=>decide(bad),/harness:/);
    assert.throws(()=>readTrial({...reviewed,inspect:bad},cohort,[]),/harness:/);
  }
  const unloaded=structuredClone(mesh);
  unloaded.nodes[2][6]=0;
  assert.throws(()=>decide(inspect,unloaded),/empty_selection/);
  const receipt={phase:"confirmed",step:"focus",choice:"focus",selected:1,centered:true,
    nonce:"5568b743-6f20-4658-abbb-b0374e4bb288",orientation:"top",projection:"ortho",remaining:0};
  assert.equal(checkInspection(reviewed,2,receipt,true),receipt.nonce);
  assert.throws(()=>checkInspection(reviewed,2,receipt,false),/unconfirmed/);
  for (const wrong of [{choice:"reset"},{nonce:""},{selected:0},{phase:"prepared"},
    {orientation:"front"},{projection:"persp"},{remaining:1},{centered:false}]) {
    assert.throws(()=>checkInspection(reviewed,2,{...receipt,...wrong},true),/unconfirmed/);
  }
});

test("Only available 3D configurations the editor can actually import get a planning turn",()=>{
  const spatial="solve_truss_3d";
  const [,prompt]=harnessMessages("A short truss",[spatial],[],10);
  assert.equal(JSON.parse(prompt.content).tools[0].minNodes,3);
  assert.throws(()=>experiment({tool:spatial,nodes:[[0],[1]],members:[[0,1]]},[spatial]),/min_nodes:3/);
});

test("A saved connection can deliver after 60 s; past the native deadline no decision is retried", async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for (const delay of [65_000,126_000]) {
    let signalReady;
    const ready=new Promise(resolve=>{signalReady=resolve;});
    let sent=0;
    const s=session(()=>assert.fail());
    delete s.options.request;
    Object.assign(s.options.connection,{baseUrl:"https://model.example/v1",savedRevision:"saved",
      completeSaved:savedModelTransport(async command=>{
        assert.equal(command,"model_completion");
        sent++;
        signalReady();
        await new Promise(resolve=>setTimeout(resolve,delay));
        return {status:200,body:{choices:[{message:{content:JSON.stringify({action:"ask",note:"Need dimensions"})}}]}};
      })});
    const pending=runHarness(s.options);
    await ready;
    t.mock.timers.tick(delay);
    const result=await pending;
    assert.equal(sent,1);
    assert.equal(result.reason,delay===65_000?"ask":"proposal");
    if (delay>125_000) assert.equal(result.failure.code,"timeout");
    assert.equal(result.jobs,0);
    assert.equal(s.records.length,1);
  }
});

test("Native stage notifications are bounded and do not alter or outlive the model turn", async t=>{
  const original=globalThis.window;
  t.after(()=>{if (original===undefined) delete globalThis.window; else globalThis.window=original;});
  globalThis.window={__TAURI__:{core:{Channel:class {}}}};
  let pending;
  const s=session(()=>assert.fail());
  delete s.options.request;
  Object.assign(s.options.connection,{baseUrl:"https://model.example/v1",savedRevision:"saved",
    completeSaved:savedModelTransport(async (_command,{progress})=>{
      pending=progress;
      for(const step of ["connection","unknown or private","request","response"]) progress.onmessage(step);
      return {status:200,body:{choices:[{message:{content:JSON.stringify({action:"ask",note:"Need geometry"})}}]}};
    })});
  assert.equal((await runHarness(s.options)).reason,"ask");
  pending.onmessage("request");
  assert.deepEqual(s.events.filter(x=>x.step).map(x=>x.step),["connection","request","response"]);
  assert.doesNotMatch(JSON.stringify(s.events),/private/);
});

test("Export includes only verified numeric evidence and sanitized usage, not a model narrative",()=>{
  const usage=[1,2].map(round=>({model:"test-model",round,status:200,ms:120,tokens:{input:33,output:12},
    requestId:"private-id",endpoint:"private-endpoint",body:"private-prompt"}));
  const result={history:[{...row,label:"private-label"}],phase:"done",selection:1,jobs:1,note:"private-note"};
  const body=harnessDocument(result,usage,"zh-CN",agents);
  assert.doesNotMatch(body,/private-|requestId|endpoint/);
  const data=JSON.parse(body);
  assert.equal(data.trials[0].versionId,row.versionId);
  assert.equal(data.jobGroup,row.projectId);
  assert.deepEqual(data.trials[0].metrics,row.metrics);
  assert.match(data.readout.facts[0][1],/20 mm/);
  assert.deepEqual(data.modelCalls[0].tokens,usage[0].tokens);
  for (const change of [{phase:"failed"},{selection:2},{jobs:0},{history:[{...row,workerId:"unverified"}]}])
    assert.throws(()=>harnessDocument({...result,...change},usage,"en",agents),/harness:/);
  assert.throws(()=>harnessDocument(result,usage.slice(1),"en",agents),/incomplete/);
});

const rodGoal="Left end fixed at 22 °C; use temperatures minus 22 °C, limit elongation to 35 µm.";
const heat={tool:"solve_heat_bar_1d",nodes:[[0,true,22,0],[0.16,false,0,1.8]],members:[[0,1,0.00008,150]]};
const bar={tool:"solve_thermal_bar_1d",nodes:[[0.16,false,0],[0,true,0]],members:[[1,0,0.00008,71e9,21e-6]]};
const thermalMethods=[heat.tool,bar.tool];
const heatDecision={action:"solve",label:"Steady",input:heat};
const temperatureFrom={trial:1,referenceC:22};
const barDecision={action:"solve",label:"Expansion",input:bar,temperatureFrom};
const limits=thermalLimits(rodGoal);
const heated=instruction(heatDecision,thermalMethods,[],limits).trial;
const heatOutcome={...outcome,metrics:{max_temperature:46,max_heat_flux:22500},readings:[[22],[46]]};
const measured=checkedOutcome(heatOutcome,heated,[],agents);
const coupledHistory=[measured];

test("A scalar boundary is a constraint, never a tool selector or an implicit strain reference",()=>{
  assert.deepEqual(limits,{fixed:{end:"left",celsius:22},referenceC:22});
  assert.deepEqual(readThermalLimits(limits),limits);
  assert.deepEqual(thermalLimits("右端温度保持在−5.25 ℃，基准温度为 18°C。"),
    {fixed:{end:"right",celsius:-5.25},referenceC:18});
  assert.deepEqual(thermalLimits("Right end maintained at 0 °C."),{fixed:{end:"right",celsius:0}});
  assert.deepEqual(thermalLimits("Ambient 26 °C. Peak < 40 °C. Use a 5 K temperature rise."),{});
  assert.deepEqual(thermalLimits("Left fixed at 20 °C; right fixed at 40 °C."),{});
  assert.deepEqual(thermalLimits("Left end fixed at 20 °C/mm."),{});
  assert.deepEqual(instruction(proposal,methods,[],limits).trial,trial);
  for(const bad of [{referenceC:Infinity},{other:1},{fixed:{end:"bottom",celsius:22}},
    {fixed:{end:"left",celsius:-274}},{referenceC:"22"},null])
    assert.throws(()=>readThermalLimits(bad),/harness:/);
  assert.throws(()=>readTrial({...heated,input:{...heat,nodes:[[0,true,0,0],[0.16,false,0,1.8]]}},
    thermalMethods,[],limits),/fixed_temperature:left/);
  assert.throws(()=>checkedOutcome({...heatOutcome,readings:[[0],[24]]},heated,[],agents),/fixed_readback/);
  assert.throws(()=>instruction({action:"revise",label:"wrong",base:1,changes:[["nodes",0,"temperature",0]]},
    thermalMethods,coupledHistory,limits),/fixed_temperature:left/);
});

test("A wrong absolute temperature gets one pre-write correction, not a solve",async()=>{
  for (const corrected of [false,true]) {
    const wrong={...heatDecision,input:{...heat,nodes:[[0,true,0,0],[0.16,false,0,1.8]]}};
    const s=session(n=>JSON.stringify(corrected && n===2?heatDecision:wrong));
    s.options.goal=rodGoal;
    s.options.pool.solvers=thermalMethods;
    if (corrected) {
      const plan=createHarnessPlanner(s.options,thermalMethods,()=>{});
      assert.deepEqual(await plan([],()=>{}),{action:"solve",trial:heated});
    } else {
      const stopped=await runHarness(s.options);
      assert.equal(stopped.jobs,0);
      assert.equal(stopped.issue,"fixed_temperature:left");
    }
    assert.equal(s.requests.length,2);
    assert.deepEqual(s.requests[1].temperatureConstraints,limits);
    assert.equal(s.requests[1].lastRejectedBeforeExecution,"fixed_temperature:left");
    assert.deepEqual(s.requests[1].verified,[]);
  }
});

test("A missing measurement cannot pass a recognized bound, even if another metric passed",async()=>{
  const goal="Peak displacement ≤ 0.05 mm";
  const rules=requirements(goal);
  const error="unmeasured_limit:1:max_displacement";
  assert.equal(selectionConflict(coupledHistory,1,rules),error);
  assert.equal(selectionConflict(coupledHistory,1,requirements("Check temperatures.")),undefined);
  const both=requirements("Maximum displacement ≤ 20 mm, maximum axial stress ≤ 1 MPa");
  assert.equal(assess(row,both).checks[0].within,true);
  assert.equal(selectionConflict([row],1,both),"unmeasured_limit:1:max_stress");
  const mixed={...row,input:{tool:"solve_truss_2d",
    nodes:[[0,0,true,true,0,0],[1,0,false,true,1,0]],members:[[0,1,.01,70e9]]},
    metrics:{max_displacement:.001,max_stress:100}};
  assert.equal(selectionConflict([mixed],1,both),undefined);
  assert.equal(selectionConflict([mixed],1,requirements("Maximum shear stress ≤ 1 MPa")),
    "unmeasured_limit:1:max_stress");
  const usage=[1,2].map(round=>({round,status:200,model:"test-model",ms:1}));
  const record={history:coupledHistory,phase:"done",selection:1,jobs:1};
  assert.throws(()=>harnessDocument(record,usage,"en",agents,goal),/unmeasured_limit:1:max_displacement/);
  const s=session(n=>JSON.stringify(n===1?{action:"finish",selection:1,note:"Only temperatures"}:barDecision));
  const plan=createHarnessPlanner({...s.options,goal},thermalMethods,()=>{});
  const chosen=await plan(coupledHistory,()=>{});
  assert.equal(chosen.action,"solve");
  assert.equal(chosen.trial.input.tool,bar.tool);
  assert.equal(s.requests[1].lastRejectedBeforeExecution,error);
  assert.equal(s.requests.length,2);
  assert.match(harnessStatus("en",{phase:"failed",issue:error}),/trial #1.*not measured/i);
});

test("Cross-trial temperatures come from the measured field by coordinate, not from the model",()=>{
  const pick=instruction(barDecision,thermalMethods,coupledHistory,limits).trial;
  assert.deepEqual(pick.input.nodes,[[0.16,false,0,24],[0,true,0,0]]);
  assert.deepEqual(pick.temperatureFrom,temperatureFrom);
  assert.deepEqual(prepareProof(pick,1).temperatureFrom,temperatureFrom);
  assert.deepEqual(readTrial(pick,thermalMethods,coupledHistory,limits),pick);
  assert.equal(bar.nodes[0].length,3);
  const standalone={action:"solve",label:"Direct ΔT",input:pick.input};
  assert.deepEqual(instruction(standalone,thermalMethods,[]).trial.input,pick.input);
  assert.throws(()=>instruction(standalone,thermalMethods,coupledHistory),/temperature_from_required/);
  for (const changed of [
    {input:bar}, {input:{...bar,nodes:[[0.16,false,0,2],[0,true,0,2]]}},
    {input:{...bar,nodes:[[0.17,false,0,24],[0,true,0,0]]}},
    {input:{...pick.input,members:[[1,0,0.00009,71e9,21e-6]]}},
    {temperatureFrom:{trial:2,referenceC:22}},{temperatureFrom:{trial:1,referenceC:20}},
    {temperatureFrom:{trial:1,referenceC:22,readings:[[0],[2]]}},{temperatureFrom:null},
  ]) assert.throws(()=>readTrial({...pick,...changed},thermalMethods,coupledHistory,limits),/harness:/);
  const solved=checkedOutcome({...outcome,trial:2,jobId:"j2",versionId:"v2",modelId:"m2",
    metrics:{max_displacement:0.00004032,max_stress:0,max_axial_force:0},readings:[[0.00004032],[0]]},
    pick,coupledHistory,agents);
  const both=[measured,solved];
  const revise={action:"revise",label:"More force",base:2,changes:[["nodes",0,"load_x",1]]};
  assert.deepEqual(instruction(revise,thermalMethods,both).trial.temperatureFrom,temperatureFrom);
  assert.throws(()=>instruction({...revise,changes:[["nodes",0,"temperature_delta",2]]},thermalMethods,both),
    /temperature_delta/);
  const draft={phase:"done",jobs:2,selection:2,history:both};
  const usage=[1,2,3].map(round=>({round,model:"mid-tier",ms:100,status:200}));
  const report=JSON.parse(harnessDocument(draft,usage,"en",agents));
  assert.deepEqual(report.trials[1].temperatureFrom,temperatureFrom);
  assert.match(report.readout.facts[1][0],/ΔT ← #1 .*22 °C/);
  assert.throws(()=>harnessDocument({...draft,history:[{...measured,readings:[[22],[45]]},solved]},
    usage,"en",agents),/temperature_delta/);
});

const shaftGoal="两档工况都要求端部转角不大于 2.4 mrad，最大剪应力不大于 4.5 MPa。";
function shaft(trial,j,w,load) {
  const mid=load*0.12/(27e9*3.2e-8), end=mid+load*0.18/(27e9*j);
  return {...row,trial,jobId:"j"+trial,modelId:"m"+trial,versionId:"v"+trial,
    input:{tool:"solve_torsion_1d",nodes:[[0,true,0],[0.12,false,0],[0.3,false,load]],
      members:[[0,1,27e9,3.2e-8,2e-6],[1,2,27e9,j,w]]},
    readings:[[0],[mid],[end]],metrics:{max_rotation:Math.abs(end),max_torque:Math.abs(load),
      max_stress:Math.abs(load)/Math.min(2e-6,w)}};
}

test("A peak overload disqualifies the nominal run, even after relabelling or renumbering",async()=>{
  const history=[shaft(1,2.25e-8,1.5e-6,5),shaft(2,2.25e-8,1.5e-6,6),
    shaft(3,3e-8,2e-6,5),shaft(4,3e-8,2e-6,6)];
  const rules=requirements(shaftGoal);
  assert.equal(rules.upper.length,2);
  assert.equal(selectionConflict(history.slice(0,1),1,rules),"missing_load_case:1");
  const peak=history[1];
  peak.label="unrelated";
  peak.input.nodes.reverse();
  peak.input.members=peak.input.members.reverse().map(([i,j,...p])=>[2-i,2-j,...p]);
  peak.readings.reverse();
  const error="limit_exceeded:2:end_rotation";
  assert.equal(selectionConflict(history,1,rules),error);
  assert.equal(selectionConflict(history,2,rules),error);
  assert.equal(selectionConflict(history,4,rules),undefined);
  assert.equal(selectionConflict(history,1,requirements("Tip rotation ≤ 2.4 mrad")),undefined);
  const s=session(n=>JSON.stringify({action:"finish",selection:n===1?1:4,note:"review"}));
  const plan=createHarnessPlanner({...s.options,goal:shaftGoal},["solve_torsion_1d"],()=>{});
  const chosen=await plan(history,()=>{});
  assert.equal(chosen.selection,4);
  assert.equal(s.requests.length,2);
  assert.equal(s.requests[1].lastRejectedBeforeExecution,error);
  assert.deepEqual(Object.fromEntries(s.requests[1].verified[1].checks.map(c=>[c.metric,c.within])),
    {end_rotation:false,max_stress:true});
  const usage=Array.from({length:5},(_,k)=>({round:k+1,status:200,model:"test-model",ms:1}));
  const result={history,selection:1,jobs:4,phase:"done"};
  assert.throws(()=>harnessDocument(result,usage,"en",agents,shaftGoal),/limit_exceeded:2/);
  const body=harnessDocument({...result,selection:4},usage,"en",agents,shaftGoal);
  assert.ok(!body.includes(shaftGoal));
  assert.match(body,/Free-end rotation 2.6111111 > 2.4 mrad/);
});

test("Published optical support briefs activate both host limits before ranking a trial",()=>{
  const input={tool:"solve_truss_2d",
    nodes:[[0,0,true,true,0,0],[0,-0.19,true,true,0,0],[0.32,0,false,false,0,-120]],
    members:[[0,2,9e-6,69e9],[1,2,9e-6,69e9]]};
  const sample=(deflection,stress)=>({...row,input,metrics:{max_displacement:deflection,max_stress:stress}});
  const expected=[
    {metric:"max_displacement",limit:0.45,unit:"mm"},
    {metric:"max_stress",limit:50,unit:"MPa",stress:"axial"},
  ];
  for(const path of ["README.md","docs/README.zh-CN.md","docs/tutorial-first-research.html"]) {
    const doc=readFileSync(new URL("../../../"+path,import.meta.url),"utf8");
    const briefs=path.endsWith(".html")
      ? [doc.match(/id="optical-support"[^]*?<blockquote>([^]*?)<\/blockquote>/)?.[1]]
      : [...doc.matchAll(/```text\r?\n([^]*?)\r?\n```/g)].map(m=>m[1]).filter(text=>text.includes("120 N")&&text.includes("320"));
    assert.equal(briefs.length,1,path);
    const goal=briefs[0]?.trim();
    assert.ok(goal&&goal.length<=1000,path);
    const rules=requirements(goal);
    assert.deepEqual(rules.upper,expected,path);
    const check=(d,s)=>selectionConflict([sample(d,s)],1,rules);
    assert.equal(check(0.0004631651,26.1162e6),"limit_exceeded:1:max_displacement",path);
    assert.equal(check(0.0004,50.1e6),"limit_exceeded:1:max_stress",path);
    assert.equal(check(0.00045,50e6),undefined,path);
    assert.equal(check(0.0004499976492859947,26.2984086e6),undefined,path);
  }
});

test("Host computes member volume from SI geometry and checks only explicitly scoped quantities",()=>{
  const bracket={...row,input:{tool:"solve_truss_2d",
    nodes:[[0,0,true,true,0,0],[0,-0.188226,true,true,0,0],[0.32,0,false,false,0,-120]],
    members:[[0,2,10e-6,69e9],[1,2,9e-6,69e9]]},
    metrics:{max_displacement:0.0004499976492859947,max_stress:26.2984086e6}};
  const goal="最大位移不大于 0.45 mm，最大轴向应力不大于 50 MPa。";
  const evaluation=assess(bracket,requirements(goal));
  assert.ok(Math.abs(evaluation.volumeMm3-6541.279873514938)<1e-8);
  assert.deepEqual(evaluation.checks.map(c=>c.within),[true,true]);
  assert.match(trialFacts(bracket,"zh-CN",goal).at(-1).value,/6541.2799 mm³/);
  const spatial={tool:"solve_truss_3d",nodes:[[0,0,0],[0.03,0.04,0.12]],members:[[0,1,0.0001]]};
  assert.ok(Math.abs(memberVolumeMm3(spatial)-13000)<1e-9);
  assert.equal(memberVolumeMm3(shaft(1,3e-8,2e-6,6).input),undefined);
  assert.equal(assess(bracket,requirements(shaftGoal)).checks,undefined);
  assert.equal(requirements("max displacement ≤ 10 mm/s, peak stress ≤ 50").upper.length,0);
  assert.equal(requirements("max displacement ≤ 2 mm, max displacement ≤ 3 mm").upper.length,0);
  const boundary={...row,metrics:{...row.metrics,max_displacement:0.02+1e-14}};
  assert.equal(assess(row,requirements("maximum displacement ≤ 20000 µm")).checks[0].within,true);
  assert.equal(assess(boundary,requirements("maximum displacement ≤ 20 mm")).checks[0].within,false);
  assert.match(trialFacts(boundary,"en","peak displacement ≤ 20 mm").at(-1).value,/^20\.0.* > 20 mm/);
});

test("Workbench and Hub display engineering units without overflowing or zeroing a measurement",()=>{
  assert.deepEqual(metricLabel("max_displacement","m",0.00045044764693528,"zh"),["最大位移","0.4504476 mm"]);
  assert.deepEqual(metricLabel("max_stress","Pa",26.3247071e6,"en"),["Peak stress","26.32471 MPa"]);
  assert.deepEqual(metricLabel("max_rotation","rad",0.0025,"en"),["Peak rotation","2.5 mrad"]);
  assert.deepEqual(metricLabel("max_temperature","°C",0,"zh"),["最高温度","0 °C"]);
  assert.equal(metricLabel("max_stress","Pa",Number.MIN_VALUE,"en")[1],"5e-324 Pa");
  assert.equal(metricLabel("max_displacement","m",Number.MAX_VALUE,"en")[1],Number.MAX_VALUE+" m");
});

test("Chinese peak limits match the English study and reject a marginally oversized displacement",()=>{
  const goal="对比六组 XY 平面支架。载荷 120.12 N，峰值位移不超过 0.45 mm，峰值应力不超过 50 MPa，选杆件体积最小的可行方案。";
  const rules=requirements(goal);
  assert.deepEqual(rules,requirements("Peak displacement ≤ 0.45 mm. Peak stress ≤ 50 MPa."));
  assert.deepEqual(rules.upper,[
    {metric:"max_displacement",unit:"mm",limit:0.45},
    {metric:"max_stress",unit:"MPa",limit:50},
  ]);
  const history=[0.44421951,0.45044765].map((u,i)=>({...row,trial:i+1,
    metrics:{max_displacement:u/1000,max_stress:26.4e6}}));
  assert.equal(selectionConflict(history,1,rules),undefined);
  assert.equal(selectionConflict(history,2,rules),"limit_exceeded:2:max_displacement");
  assert.deepEqual(requirements("峰值转角不得超过 2 mrad，峰值剪切应力不超过 3 MPa"),
    requirements("peak rotation ≤ 2 mrad, peak shear stress ≤ 3 MPa"));
  assert.deepEqual(requirements("峰值轴向应力不超过 50 MPa"),requirements("最大轴向应力不超过 50 MPa"));
  for(const text of ["峰值位移 0.45 mm","峰值位移不超过 0.45 mm/s","峰值应力不超过 50",
    "峰值位移不超过 0.45 mm，最大位移不超过 1 mm"]) assert.deepEqual(requirements(text).upper,[]);
});

test("A late solve decision after stop and provider failures must not be reissued",async()=>{
  for (const stop of [false,true]) {
    const s=session((_n,{onResponse})=>{
      if(stop) {
        s.controller.abort();
        return JSON.stringify(proposal);
      }
      onResponse(429,"req-sample");
      throw new ModelRequestError("http","private provider details");
    });
    const result=await runHarness(s.options);
    assert.equal(result.phase,stop?"stopped":"failed");
    if(!stop) assert.equal(result.failure.status,429);
    assert.ok(!JSON.stringify([result,s.records]).includes("private provider"));
    assert.equal(s.requests.length,1);
    assert.equal(s.records.length,1);
    assert.equal(result.jobs,0);
  }
});
