import { beamApprovalActive } from "./shared/beam-mission.js";
import { availableTools, harness } from "./shared/harness-tools.js";
import { checkedOutcome, harnessMessages, instruction, prepareProof, shortText } from "./shared/harness-decision.js";
import { thermalLimits } from "./shared/harness-thermal.js";
import { requirements, selectionConflict } from "./shared/harness-assessment.js";
import { decode } from "./shared/lese-json.js";
import { visitProgram } from "./shared/lese-visit.js";
import { readStudyFailure } from "./shared/study-model-evidence.js";
import { requestModelContent, ModelRequestError } from "./hub-model-protocol.js";
import { runStudyVisit } from "./hub-study-channel.js";
import { inspectRoute, inspectionIssue } from "./hub-lese-route.js";
import { studyTurns } from "./hub-lese-turn.js";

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
  if (/^harness:[a-z_]+(?::[a-z0-9_]+){0,4}$/.test(error?.message)) return error.message.slice(8);
  return phase==="decode" ? "invalid_json" : "unconfirmed";
}

export function createHarnessPlanner({connection,goal,signal,record,notify,request=requestModelContent},methods,check) {
  let calls=0;
  const rules=requirements(goal);
  async function call(history,feedback) {
    check();
    if (calls>=harness.maxCalls) throw Error("harness:call_budget");
    const messages=harnessMessages(goal,methods,history,harness.maxCalls-calls,feedback);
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
      const reply=await request({...connection,messages,signal:controller.signal,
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
  return async function next(history,ready) {
    let feedback;
    for (let attempt=0;attempt<2;attempt++) {
      await ready();
      const content=await call(history,feedback);
      check();
      try {
        if (typeof content!=="string") throw Error("harness:invalid_json");
        // Reject duplicate keys and oversized/deep payloads before conversion to JS numbers.
        decode(content,16384,1000);
        const decision=instruction(JSON.parse(content),methods,history,thermalLimits(goal));
        if (decision.action==="finish") {
          const conflict=selectionConflict(history,decision.selection,rules);
          if (conflict) throw Error("harness:"+conflict);
        }
        if (decision.action==="solve" && calls>=harness.maxCalls) throw Error("harness:call_budget");
        return decision;
      } catch (error) {
        const issue=harnessIssue(error,"decode");
        if (issue===feedback || issue==="call_budget" || attempt===1 || calls>=harness.maxCalls)
          throw Error("harness:"+issue);
        feedback=issue;
      }
    }
  };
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
  const plan=createHarnessPlanner(options,methods,check);
  const blocked=decision=>({phase:"stopped",reason:decision.action,note:decision.note,jobs:history.length});
  const failed=(error,issue)=>({phase:signal.aborted?"stopped":"failed",
    reason:error?.failure ? "proposal" : "unconfirmed",failure:error?.failure,
    issue:issue ?? harnessIssue(error),jobs:history.length});
  let first;
  try {
    first=await plan(history,check);
    check();
    if (first.action!=="solve") return blocked(first);
    notify({phase:"proposal",trial:first.trial,index:1});
  } catch (error) { return failed(error); }
  const result=await runStudyVisit({
    frame,signal,current,protocol:harness.protocol,approved,
    begin:{language,methods,approvedAt,observePause:true,thermal:thermalLimits(options.goal)},
    accepts:data=>data?.verifiedVersions===true,pulseDue:elapsed=>elapsed>2000,stopWaitMs:5000,
  },port=>bindHarness({options,check,plan,first,history,blocked,failed},port));
  return {...result,history};
}

function bindHarness({options,check,plan,first,history,blocked,failed},{choose,settle,inactive}) {
  const {notify,signal,frame,invoke,pool}=options;
  let phase="reserve",ended=false,paused=false,route,decision,issue;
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
  // Compile model tool choices to a scoped visit. Numeric operands are
  // exchanged as checked data. No prompt, labels or model code in the VM.
  const author={
    write(stage) {
      const action=stage==="inspect" ? "inspect_services" :
        stage==="prepare" ? decision.trial.input.tool : undefined;
      return {stage,source:visitProgram("receipt",action)};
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
      } else if (phase==="next" && msg.type==="decide") {
        ensure(msg.count===history.length);
        phase="planning";
        decision=history.length ? await plan(history,waitVisible) : first;
        await waitVisible();
        if (decision.action==="solve") {
          if (history.length) notify({phase:"proposal",trial:decision.trial,index:history.length+1});
          phase="prepare";
        } else if (decision.action==="finish") phase="end";
        else return finish("stopped",decision.action,blocked(decision));
        send(decision);
      } else if (msg.type==="script" && (phase==="prepare" || phase==="read")) {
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
        phase="next";
        turns.accept();
      } else if (msg.type==="issue" && /^[a-z_]{1,36}$/.test(msg.issue)) {
        issue=msg.issue;
      } else if (msg.type==="end" && msg.phase==="done" && phase==="end" && !paused && !issue) {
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
