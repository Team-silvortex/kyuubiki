import { leseVersion } from "./shared/lese-primer.js";
import { beamApprovalActive, beamMission } from "./shared/beam-mission.js";
import { trussLeseStudy, checkTrussProof, trussChoice, trussSummary } from "./shared/truss-study.js";
import { trussReport } from "./hub-truss-session.js";
import { runStudyVisit } from "./hub-study-channel.js";
import { createLeseAuthor, StudyCorrectionStop, planningStop } from "./hub-lese-author.js";
import { trussRejection } from "./shared/truss-study-copy.js";
import { inspectRoute, inspectionIssue } from "./hub-lese-route.js";
import { rackProgramStages, sameStudyHead } from "./shared/lese-study-assets.js";

import { studyTurns, verifyStudyArchive } from "./hub-lese-turn.js";

const ensure=ok=>{ if (!ok) throw Error("lese:unconfirmed"); };
export { matchesRejection } from "./hub-lese-turn.js";
function sameRead(receipt,trial,brief,number) {
  const summary=trussSummary(brief,trial);
  const envelope=trial.design.bars.map((_,i)=>Math.max(...trial.results.map(r=>Math.abs(r.stressesMPa[i]))));
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  return receipt.round===number && Object.keys(summary).every(k=>receipt[k]===summary[k]) &&
    same(receipt.areasMm2,trial.design.bars.map(b=>b[2])) && same(receipt.memberPeakMPa,envelope) &&
    receipt.cases?.length===trial.results.length && trial.results.every((row,i)=>{
      const item=receipt.cases[i];
      return ["peakMPa","maxMm","energyJ","criticalBar"].every(k=>row[k]===item?.[k]) &&
        same(item.forceN,brief.forcesN[i]) && same(item.additionalLoadsN,brief.additionalLoadsN?.[i]);
    });
}

export function startLeseStudy(options) {
  const {frame,language,brief,signal,current,approvedAt}=options;
  return runStudyVisit({
    frame,signal,protocol:trussLeseStudy.protocol,current,
    begin:{language,brief,approvedAt,observePause:true,...(options.bindScripts && {bindScripts:true})},
    accepts:data=>data.verifiedVersions===true && (!options.bindScripts || data.scriptBindings===true),
    approved:now=>beamApprovalActive(approvedAt,now),pulseDue:elapsed=>elapsed>2000,stopWaitMs:5000,
  },port=>bindLeseStudy(options,port));
}

// No access to a project, file, model transport or agent is delegated to Lese.
// Each direction advances only on the expected read, intent or terminal proof.
export function bindLeseStudy({language,brief,goal,signal,current,approvedAt,connection,partner,invoke,record,pool,
  progress,onAttempt,onPause,status,usage,request,frame:carrier,bindScripts=false},{settle,choose,inactive}) {
  let archive;
  let phase="reserve", stage="build", route, design, results, steps, best;
  let ended=false, paused=false, inspecting=false, checked=false;
  const proofs=[], trials=[];
  const active=()=>!ended && !inactive() && current() && beamApprovalActive(approvedAt);
  const check=()=>{ if (!active()) throw Error("lese:inactive"); };
  const send=choice=>{ check(); choose({choice}); };
  const author=createLeseAuthor({brief,goal,connection,signal,active,record,onAttempt,request,
    partner,verifiedJobs:()=>proofs.length});
  const finish=(outcome,reason,extra={})=>{
    if (ended) return;
    ended=true;
    settle({phase:outcome,reason,jobs:proofs.length,requestId:usage.at(-1)?.requestId,...extra});
  };
  async function waitVisible() {
    while (paused && active()) await new Promise(r=>setTimeout(r,60));
    check();
  }
  const turns=studyTurns({author,carrier,check,waitVisible,send});
  async function script(msg) {
    ensure(phase===(msg.feedback ? "observed" : "script"));
    phase="planning";
    await turns.run(msg,route,stage,trials,()=>{phase="executing";},()=>{phase="observed";});
  }
  function authorize(msg) {
    const receipt=turns.read(msg,stage);
    if (stage==="read") {
      ensure(!msg.intent && sameRead(receipt,trials.at(-1),brief,trials.length));
      stage=trials.length===brief.calls ? "select" : "revise";
      phase="script";
    } else {
      ensure(receipt.stage===stage && receipt.status==="prepared" && receipt.nonce);
      if (stage==="select") {
        ensure(msg.intent.action==="finish" && trials.length===brief.calls);
        best=msg.intent.best;
        phase=bindScripts ? "archive" : "end";
      } else {
        ensure(msg.intent.action==="run" && trials.length<brief.calls);
        design=trussChoice(msg.intent.proposal,brief,trials);
        ensure(design);
        results=[];
        steps=trials.length ? [] : ["project"];
        checked=false;
        for (const _ of brief.forcesN) steps.push("geometry","save","solve","readback");
        phase="working";
      }
    }
    turns.accept();
  }
  function step(msg) {
    ensure(msg.phase===phase && msg.step===steps[0] && msg.caseIndex===results.length);
    ensure(checked);
    const confirmed=phase==="confirmed";
    if (confirmed && msg.step==="readback") {
      const proof=checkTrussProof(msg.proof,design,proofs);
      ensure(route.agents.some(a=>proof.workerId==="rust-agent-rpc@"+a));
      proofs.push(proof);
      results.push(proof);
    } else ensure(msg.proof===undefined);
    if (confirmed) {
      steps.shift();
      if (msg.step==="save") checked=false;
    }
    phase=!steps.length ? "trial" : confirmed ? "working" : "confirmed";
    progress({name:msg.step,confirmed,jobs:proofs.length,trial:trials.length+1,caseIndex:msg.caseIndex});
  }
  async function receive(msg) {
    if (ended) return;
    if (msg?.type==="manual" || signal.aborted) return finish("stopped","manual");
    try {
      check();
      if (msg.type==="pause") {
        ensure(typeof msg.paused==="boolean" && typeof msg.hidden==="boolean");
        paused=msg.paused || msg.hidden;
        onPause(paused,approvedAt+beamMission.lifetimeMs,msg.hidden && !msg.paused);
      } else if (bindScripts && phase==="reserve" && msg.type==="scriptsUnavailable") {
        finish("failed","unconfirmed",{leseIssue:"scriptSupport"});
      } else if (phase==="reserve" && msg.type==="reserve") {
        phase="pairing";
        await waitVisible();
        route=await inspectRoute({offer:msg.offer,peers:msg.peers,pool,author,invoke,check,signal,status(name) {
          inspecting=true;
          status(name);
        }});
        inspecting=false;
        await waitVisible();
        phase="claim";
        send(route.envelope);
      } else if (phase==="claim" && msg.type==="claim") {
        const claim=route.claim(msg.id);
        phase="script";
        status("workbench");
        send(claim);
      } else if (["script","observed"].includes(phase) && msg.type==="script") await script(msg);
      else if (phase==="observed" && msg.type==="authorize") authorize(msg);
      else if (phase==="working" && msg.type==="recheck" && !checked) {
        phase="checking";
        await route.recheck();
        checked=true;
        phase="working";
        send(true);
      }
      else if (["working","confirmed"].includes(phase) && msg.type==="step") step(msg);
      else if (phase==="trial" && msg.type==="trial") {
        const trial={design,results}, summary=trussSummary(brief,trial);
        ensure(results.length===brief.forcesN.length && Object.keys(summary).every(k=>msg[k]===summary[k]));
        trials.push(trial);
        stage="read";
        phase="script";
      } else if (phase==="archive" && msg.type==="archive") {
        const head=proofs.at(-1);
        ensure(sameStudyHead(msg,head));
        const {projectId,modelId,versionId}=head;
        archive={projectId,modelId,versionId};
        phase="saving";
        status("archive");
        send({...archive,programs:author.programs});
      } else if (phase==="saving" && msg.type==="archived") {
        archive=verifyStudyArchive(msg,archive,author.programs,rackProgramStages(brief.calls));
        phase="end";
      } else if (msg.type==="end" && msg.phase!=="done") {
        finish("failed",msg.superseded ? "superseded" : "unconfirmed",
          !msg.superseded && ["archive","saving"].includes(phase) ? {leseIssue:"scripts"} : {});
      } else if (phase==="end" && msg.type==="end" && msg.phase==="done" && !paused) {
        const report=trussReport({language,brief,trials,usage,model:connection.model,protocol:connection.protocol,
          lese:{version:leseVersion,model:connection.model,partner,programs:author.programs,agents:route.agents,...(archive && {archive})}});
        ensure((report.best??0)===best);
        finish("done","done",{best:report.best,feasible:best>0,savedScripts:archive?.scripts.length,
          documents:{report:JSON.stringify(report,null,2)}});
      } else ensure(false);
    } catch (error) {
      if (signal.aborted || ended) return;
      const stopped=planningStop(error,phase,inspecting);
      if (stopped) return finish("failed","unconfirmed",stopped);
      const code=typeof error==="string" ? error : error?.message;
      if (phase==="planning" && error instanceof StudyCorrectionStop && msg.feedback) {
        const {issue,crossing,member,segments}=msg.feedback;
        return finish("failed","unconfirmed",{leseStage:stage,leseIssue:"rejected",
          refusal:trussRejection(language,issue,crossing,member,segments).label,code:"correction:"+error.reason});
      }
      const changed=phase==="checking" || code==="lese:pool" || code==="lese:changed";
      finish("failed",error?.failure ? "proposal" : inspecting ? "runtime" : "unconfirmed",
        {failure:error?.failure,leseStage:inspecting ? "installer" : phase==="pairing" ? "inspect" : stage,
          leseIssue:inspecting ? inspectionIssue(error) : changed ? "pool" : undefined,
          code:typeof code==="string" && /^(study|handoff):[a-z]+$/.test(code) ? code : undefined});
    }
  }
  return {receive,finish};
}
