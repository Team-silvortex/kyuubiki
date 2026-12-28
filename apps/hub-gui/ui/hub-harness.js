import { beamApprovalActive } from "./shared/beam-mission.js";
import { availableTools, harness, objectWith } from "./shared/harness-tools.js";
import { checkInspection, checkedOutcome, harnessMessages, instruction, prepareProof, shortText } from "./shared/harness-decision.js";
import { thermalLimits } from "./shared/harness-thermal.js";
import { requirements, selectionConflict } from "./shared/harness-assessment.js";
import { decode } from "./shared/lese-json.js";
import { visitProgram } from "./shared/lese-visit.js";
import { readStudyFailure } from "./shared/study-model-evidence.js";
import { requestModelContent, ModelRequestError } from "./hub-model-protocol.js";
import { runStudyVisit } from "./hub-study-channel.js";
import { inspectRoute, inspectionIssue } from "./hub-lese-route.js";
import { studyTurns } from "./hub-lese-turn.js";
import { harnessHandoff } from "./hub-harness-handoff.js";

const ensure=ok=>{ if (!ok) throw Error("harness:unconfirmed"); };
export function harnessIssue(error,phase) {
  if (phase==="pairing") {
    const code=typeof error==="string"?error:error?.message;
    if (code==="handoff:expired") return "inspection_timeout";
    if (code==="handoff:unconfirmed") return "inspection_unconfirmed";
    if (code==="handoff:model_stopped") return "inspection_stopped";
    if (code==="study:blocked") return "pool_blocked";
    return inspectionIssue(error)==="poolMismatch" ? "pool_changed" : "inspection_failed";
  }
  if (phase==="checking") return "pool_recheck";
  if (phase==="selection" || phase==="selection_observed") return "selection_unconfirmed";
  if (["viewport","viewport_observed","visible","visible_observed"].includes(phase)) return "viewport_unconfirmed";
  if (/^harness:[a-z_]+(?::[a-z0-9_]+){0,4}$/.test(error?.message)) return error.message.slice(8);
  return phase==="decode" ? "invalid_json" : "unconfirmed";
}

export function createHarnessPlanner({connection,goal,signal,record,notify,invoke,authoredLese=false,
  request=requestModelContent,startingCalls=0,archive},methods,check) {
  let calls=startingCalls;
  const rules=requirements(goal);
  async function call(messages,feedback,output) {
    check();
    if (calls>=harness.maxCalls) throw Error("harness:call_budget");
    const entry={round:++calls,model:connection.model};
    const controller=new AbortController(), stop=()=>controller.abort();
    // Saved connections wait up to 120 s in the native HTTP client. Leave
    // time for its IPC reply rather than losing a completed, billable turn.
    const timer=setTimeout(stop,125_000);
    signal.addEventListener("abort",stop,{once:true});
    const at=performance.now();
    let active=true;
    try {
      notify({phase:"planning",round:calls,feedback});
      check();
      const reply=await request({...connection,messages,output,signal:controller.signal,
        onProgress(step) {
          if (active && !controller.signal.aborted && ["connection","request","response"].includes(step))
            notify({phase:"planning",round:calls,feedback,step});
        },
        onResponse(status,id){entry.status=status;entry.requestId=id;},onUsage(tokens){entry.tokens=tokens;}});
      check();
      if (controller.signal.aborted) throw Error("timeout");
      return reply;
    } catch (error) {
      check();
      const code=controller.signal.aborted ? "timeout" : error instanceof ModelRequestError ? error.code : "transport";
      const failure=readStudyFailure({protocol:connection.protocol,status:entry.status,providerCode:error?.providerCode,code});
      throw Object.assign(Error("harness:provider"),{failure});
    } finally {
      active=false;
      clearTimeout(timer);
      signal.removeEventListener("abort",stop);
      record({...entry,ms:Math.round(performance.now()-at)});
    }
  }
  // This budget includes driver authoring and local syntax corrections. A
  // provider, transport or live write failure is never an invitation to retry.
  async function propose(ready,messages,validate,output) {
    let feedback,last;
    for (let attempt=0;attempt<2;attempt++) {
      await ready();
      const content=await call(messages(feedback,last),feedback,output);
      check();
      try {
        if (typeof content!=="string") throw Error("harness:invalid_json");
        return await validate(content);
      } catch (error) {
        check();
        const issue=harnessIssue(error,"decode");
        if (authoredLese && error?.rejected) notify({phase:"rejected",round:calls,issue,...error.rejected});
        if (issue===feedback || ["call_budget","unconfirmed","lese_transport"].includes(issue) ||
            attempt===1 || calls>=harness.maxCalls) throw Error("harness:"+issue);
        feedback=issue;
        if (content.length<=8192) last=content;
      }
    }
  }

  let drivers;
  const env={invoke,signal,check};
  async function prepareDrivers(ready) {
    if (authoredLese && !drivers) {
      const {driverCard,correctedCard}=await import("./hub-harness-cards.js");
      const {checkDrivers}=await import("./hub-harness-lese.js");
      drivers=await propose(ready,(issue,last)=>correctedCard(driverCard(),last,issue),
        content=>checkDrivers(content,env),"json");
      check();
      notify({phase:"drivers",round:calls,drivers});
    }
  }
  async function next(history,ready) {
    await prepareDrivers(ready);
    const cards=authoredLese && await import("./hub-harness-cards.js");
    const compiler=authoredLese && await import("./hub-harness-lese.js");
    return propose(ready,(issue,last)=>{
      const remaining=harness.maxCalls-calls;
      const saved=archive?.verifiedThrough===history.length?archive:undefined;
      return cards ? cards.correctedCard(cards.proposalCard(goal,methods,history,remaining,issue,saved),last,issue) :
        harnessMessages(goal,methods,history,remaining,issue);
    },async content=>{
      let proposal;
      if (compiler) {
        proposal=await compiler.runProposal(content,methods,history,env);
        check();
      } else {
        decode(content,16384,1000);
      }
      const decision=instruction(proposal ? proposal.raw : JSON.parse(content),methods,history,thermalLimits(goal));
      if (decision.action==="finish") {
        const conflict=selectionConflict(history,decision.selection,rules);
        if (conflict) {
          const error=Error("harness:"+conflict);
          // The draft was read back, but it must not move the editor to an ineligible result.
          if (proposal) error.rejected={stage:"proposal",source:proposal.source};
          throw error;
        }
      }
      if (decision.action==="solve" && calls>=harness.maxCalls) throw Error("harness:call_budget");
      if (proposal) {
        const {source,fields,button}=proposal;
        notify({phase:"program",round:calls,source,fields,button});
      }
      return decision;
    },authoredLese?"lese":"json");
  }
  next.prepareDrivers=prepareDrivers;
  next.visit=(stage,control)=>{
    if (!authoredLese) return {stage,source:visitProgram("receipt",control)};
    ensure(drivers);
    return control ? {stage,source:drivers.activate,control} : {stage,source:drivers.observe};
  };
  return next;
}

export async function runHarness(options) {
  const {pool,frame,signal,current,approvedAt,language,notify}=options;
  const approved=now=>beamApprovalActive(approvedAt,now);
  const check=()=>ensure(!signal.aborted && current() && approved(Date.now()));
  let methods;
  try {
    check();
    shortText(options.goal,1000);
    ensure(pool.kind==="harness" && pool.members.length);
    methods=availableTools(pool.solvers).map(t=>t.id).sort();
    ensure(methods.length);
  } catch { return {phase:"failed",reason:"runtime",issue:"capabilities",jobs:0}; }
  notify({phase:"available",methods});
  const history=[];
  let handoff;
  const blocked=decision=>({phase:"stopped",reason:decision.action,note:decision.note,jobs:history.length});
  const failed=(error,issue)=>({phase:signal.aborted?"stopped":"failed",
    reason:error?.failure ? "proposal" : "unconfirmed",failure:error?.failure,
    issue:issue ?? harnessIssue(error),jobs:history.length});
  let first,plan;
  try {
    handoff=options.handoff && harnessHandoff(options,methods,history);
    if (!handoff?.mode.resume) {
      plan=createHarnessPlanner(handoff?.planner ?? options,methods,check);
      first=await plan(history,check);
      check();
      if (first.action!=="solve") return blocked(first);
      notify({phase:"proposal",trial:first.trial,index:1});
    }
  } catch (error) { return failed(error); }
  let handingBack=false;
  const result=await runStudyVisit({
    frame,signal,current,protocol:harness.protocol,approved,
    begin:{language,methods,approvedAt,observePause:true,thermal:thermalLimits(options.goal),
      ...(handoff && {handoff:handoff.mode})},
    accepts:data=>data?.verifiedVersions===true && (!handoff || data.scriptBindings===true),
    pulseDue:elapsed=>elapsed>2000,stopWaitMs:5000,
  },port=>bindHarness({options,check,plan,first,history,blocked,failed,handoff,
    onHandoff:()=>{handingBack=true;}},port));
  if (result.phase!=="done" && handoff?.recordedThrough()) {
    result.archivedThrough=handoff.recordedThrough();
  }
  if (result.phase==="done" && result.saved)
    return {...result,phase:"stopped",history};
  if (result.phase==="done" && handoff?.previous())
    return {...result,previous:handoff.previous(),history};
  // The native window can disappear before the editor reports its issue.
  // Only a checked result with outstanding views distinguishes this from an
  // unknown write. Never infer a committed job from a requested trial.
  if (result.phase==="failed" && result.reason==="disconnected" && handingBack)
    return {...result,history,issue:"selection_unconfirmed"};
  const last=history.at(-1);
  if (result.phase==="failed" && result.reason==="disconnected" &&
      last?.inspect && (last.inspected?.length??0)<last.inspect.length) {
    return {...result,history,issue:"viewport_unconfirmed"};
  }
  return {...result,history};
}

function bindHarness({options,check,plan,first,history,blocked,failed,handoff,onHandoff},{choose,settle,inactive}) {
  const {notify,signal,frame,invoke,pool}=options;
  let phase=handoff?.mode.resume?"restore":"reserve",ended=false,paused=false,route,decision,issue,saved;
  const afterTrial=handoff?.mode.resume?"record":"next";
  let viewIndex=0;
  const receipts=new Set();
  const live=()=>{check();ensure(!ended && !inactive());};
  const send=choice=>{live();choose({choice});};
  const finish=(status,reason,outcome={})=>{
    if (ended) return;
    ended=true;
    settle({phase:status,reason,jobs:history.length,...outcome});
  };
  async function waitVisible() {
    while (paused) {
      live();
      await new Promise(resolve=>setTimeout(resolve,60));
    }
    live();
  }
  // Every visit exposes one requested control or only its receipt. Never
  // interpolate the action name into a model-authored program.
  const author={
    write(stage) {
      const action=stage==="inspect" ? "inspect_services" :
        stage==="prepare" ? decision.trial.input.tool :
        stage==="viewport" ? decision.trial.inspect[viewIndex] : undefined;
      return plan.visit(stage,action);
    },
    accept() {},
  };
  const turns=studyTurns({author,carrier:frame,check:live,waitVisible,send});
  async function receive(msg) {
    if (ended) return;
    if (msg?.type==="manual" || signal.aborted) return finish("stopped","manual");
    try {
      live();
      if (msg.type==="pause") {
        ensure(typeof msg.paused==="boolean" && typeof msg.hidden==="boolean");
        paused=msg.paused||msg.hidden;
        notify({phase:"pause",paused,hidden:msg.hidden});
      } else if (phase==="restore" && msg.type==="restore") {
        phase="restoring";
        const resumed=await handoff.restore(msg.programs,live);
        plan=createHarnessPlanner(resumed,availableTools(pool.solvers).map(t=>t.id).sort(),live);
        await plan.prepareDrivers(waitVisible);
        await waitVisible();
        phase="reserve";
        send(true);
      } else if (phase==="reserve" && msg.type==="reserve") {
        phase="pairing";
        await waitVisible();
        route=await inspectRoute({kind:"harness",offer:msg.offer,peers:msg.peers,pool,author,invoke,
          check:live,signal,status:name=>notify({phase:name})});
        await waitVisible();
        phase="claim";
        notify({phase:"inspected"});
        send(route.envelope);
      } else if (phase==="claim" && msg.type==="claim") {
        phase="next";
        send(route.claim(msg.id));
      } else if (phase==="next" && msg.type==="checkpoint" && handoff?.mode.stopAfter===history.length) {
        ensure(msg.count===history.length);
        phase="checkpoint";
        const files=await handoff.offer();
        await waitVisible();
        phase="saving";
        send(files);
      } else if (phase==="saving" && msg.type==="saved") {
        saved=handoff.confirm(msg.ref);
        await waitVisible();
        phase="parked";
        send(true);
      } else if (phase==="record" && msg.type==="trialArchive") {
        ensure(msg.count===history.length);
        phase="recording";
        await waitVisible();
        send(handoff.trialPrograms());
      } else if (phase==="recording" && msg.type==="trialSaved") {
        ensure(msg.count===history.length);
        handoff.recorded();
        phase="next";
        send(true);
      } else if (phase==="next" && msg.type==="decide") {
        ensure(msg.count===history.length && history.length!==handoff?.mode.stopAfter);
        phase="planning";
        decision=history.length ? await plan(history,waitVisible) : first;
        await waitVisible();
        if (decision.action==="solve") {
          if (history.length) notify({phase:"proposal",trial:decision.trial,index:history.length+1});
          phase="prepare";
        } else if (decision.action==="finish") {
          onHandoff();
          phase=decision.selection===history.length?"end":"selection";
        } else return finish("stopped",decision.action,blocked(decision));
        send(decision);
      } else if (msg.type==="script" && ["prepare","read","viewport","visible","selection"].includes(phase)) {
        const stage=phase;
        phase="script";
        ensure(!msg.feedback);
        await turns.run(msg,route,stage,history,()=>{},()=>{phase=stage+"_observed";});
      } else if (msg.type==="authorize" && phase==="prepare_observed") {
        const proof=turns.read(msg,"prepare");
        ensure(JSON.stringify(proof)===JSON.stringify(prepareProof(decision.trial,history.length)));
        await waitVisible();
        phase="read";
        turns.accept();
      } else if (phase==="read" && msg.type==="recheck") {
        phase="checking";
        await route.recheck();
        phase="read";
        send(true);
      } else if (phase==="read" && msg.type==="progress") {
        ensure(msg.index===history.length+1 && ["project","preview","save","solve","verify"].includes(msg.phase));
        notify({phase:msg.phase,index:msg.index});
      } else if (msg.type==="authorize" && phase==="read_observed") {
        const row=checkedOutcome(turns.read(msg,"read"),decision.trial,history,route.agents);
        history.push(row);
        notify({phase:"verified",row});
        viewIndex=0;
        phase=decision.trial.inspect ? "viewport" : afterTrial;
        turns.accept();
      } else if (msg.type==="authorize" && phase==="selection_observed") {
        const fields=["trial","projectId","modelId","versionId","jobId","workerId"];
        const proof=objectWith(turns.read(msg,"selection"),fields);
        const row=history[decision.selection-1];
        ensure(row && fields.every(key=>proof[key]===row[key]));
        await waitVisible();
        phase="end";
        turns.accept();
      } else if (msg.type==="authorize" && (phase==="viewport_observed" || phase==="visible_observed")) {
        const committed=phase==="visible_observed";
        const proof=turns.read(msg,committed?"visible":"viewport");
        const nonce=checkInspection(decision.trial,viewIndex,proof,committed);
        ensure(!receipts.has(nonce));
        receipts.add(nonce);
        await waitVisible();
        if (committed) {
          // Report only actions independently observed in the editor, never the requested plan.
          const row=history.at(-1);
          const inspected=[...(row.inspected??[]),proof.choice];
          history[history.length-1]={...row,inspected};
          viewIndex=inspected.length;
          phase=viewIndex===decision.trial.inspect.length ? afterTrial : "viewport";
          notify({phase:"viewport",index:row.trial,completed:viewIndex,total:decision.trial.inspect.length,choice:proof.choice});
        } else phase="visible";
        turns.accept();
      } else if (msg.type==="issue" && /^[a-z_]{1,36}$/.test(msg.issue)) {
        issue=msg.issue;
      } else if (phase==="end" && handoff?.mode.resume && msg.type==="finalArchive") {
        ensure(msg.selection===decision.selection && msg.count===history.length);
        phase="final_saving";
        send(handoff.finalPrograms());
      } else if (phase==="final_saving" && msg.type==="finalSaved") {
        ensure(msg.selection===decision.selection && msg.count===history.length);
        phase="final_saved";
        send(true);
      } else if (msg.type==="end" && msg.phase==="done" && phase==="parked" && !paused && !issue) {
        ensure(saved && history.length===handoff.mode.stopAfter);
        finish("done","checkpoint",{saved});
      } else if (msg.type==="end" && msg.phase==="done" && !paused && !issue) {
        ensure(phase===(handoff?.mode.resume?"final_saved":"end"));
        ensure(decision.action==="finish" && history[decision.selection-1]);
        finish("done","done",{selection:decision.selection,note:decision.note});
      } else if (msg.type==="end" && msg.phase==="failed") {
        finish("failed",msg.superseded?"superseded":"unconfirmed",{issue:issue??phase});
      } else ensure(false);
    } catch(error) {
      if (ended) return;
      const detail=issue??harnessIssue(error,phase);
      if (detail==="inspection_stopped") return finish("stopped","manual",{issue:detail});
      finish("failed","unconfirmed",failed(error,detail));
    }
  }
  return {receive,finish};
}
