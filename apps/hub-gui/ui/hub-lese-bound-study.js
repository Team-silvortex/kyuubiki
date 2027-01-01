import { leseVersion } from "./shared/lese-primer.js";
import { beamApprovalActive, beamMission } from "./shared/beam-mission.js";
import { sameStudyHead } from "./shared/lese-study-assets.js";
import { studyAuthor, StudyCorrectionStop, planningStop } from "./hub-lese-author.js";
import { studyTurns, verifyStudyArchive } from "./hub-lese-turn.js";
import { inspectRoute, inspectionIssue } from "./hub-lese-route.js";
import { runStudyVisit } from "./hub-study-channel.js";

const ensure=ok=>{ if (!ok) throw Error("study:unconfirmed"); };

export function startBoundStudy(profile,options) {
  const {mission}=profile;
  const {frame,signal,approvedAt,current,language,goal,bindScripts}=options;
  profile.checkGoal(goal);
  return runStudyVisit({
    frame, signal, current, protocol:mission.protocol,
    begin:{language,goal,approvedAt,observePause:true,...(bindScripts && {bindScripts:true})},
    accepts:data=>data.verifiedVersions===true && (!bindScripts || data.scriptBindings===true),
    approved:now=>beamApprovalActive(approvedAt,now),pulseDue:elapsed=>elapsed>2000,stopWaitMs:5000,
  },port=>bindStudy(profile,options,port));
}

export function bindStudy(profile,{language,goal,approvedAt,signal,current,connection,partner,pool,invoke,record,
  progress,onAttempt,onPause,status,usage,request,frame:carrier,bindScripts=false},{settle,choose,inactive}) {
  const {mission,kind,messages}=profile;
  const ledger=profile.ledger(goal,progress);
  let phase="reserve", route, archive, inspecting=false, ended=false, paused=false;
  const active=()=>!ended && !inactive() && current() && beamApprovalActive(approvedAt);
  const check=()=>ensure(active());
  const send=choice=>{ check(); choose({choice}); };
  const waitVisible=async()=>{
    while (paused && active()) await new Promise(r=>setTimeout(r,60));
    check();
  };
  const author=studyAuthor({connection,brief:goal,signal,active,record,onAttempt,request,
    partner,verifiedJobs:ledger.count},messages,mission.modelLimit,mission.reuse,mission.programs);
  const turns=studyTurns({author,carrier,check,waitVisible,send});
  function finish(phase,reason,extra={}) {
    if (ended) return;
    ended=true;
    settle({phase,reason,jobs:ledger.count(),requestId:usage.at(-1)?.requestId,...extra});
  }
  async function receive(msg) {
    if (ended) return;
    if (msg?.type==="manual" || signal.aborted) return finish("stopped","manual");
    try {
      check();
      if (msg.type==="pause") {
        ensure(typeof msg.paused==="boolean" && typeof msg.hidden==="boolean");
        paused=msg.paused||msg.hidden;
        onPause(paused,approvedAt+beamMission.lifetimeMs,msg.hidden && !msg.paused);
      } else if (phase==="reserve" && msg.type==="scriptsUnavailable" && bindScripts) {
        finish("failed","unconfirmed",{leseIssue:"scriptSupport"});
      } else if (phase==="reserve" && msg.type==="reserve") {
        phase="pairing";
        await waitVisible();
        route=await inspectRoute({kind,offer:msg.offer,peers:msg.peers,pool,author,invoke,check,signal,
          status(name){ inspecting=true; status(name); }});
        inspecting=false;
        await waitVisible();
        phase="claim";
        send(route.envelope);
      } else if (phase==="claim" && msg.type==="claim") {
        const envelope=route.claim(msg.id);
        phase="script";
        status("workbench");
        send(envelope);
      } else if (msg.type==="script" && phase===(msg.feedback ? "observed" : "script")) {
        ensure(ledger.canRun());
        phase="planning";
        await turns.run(msg,route,ledger.stage(),ledger.facts(),
          ()=>{phase="executing";},()=>{phase="observed";},ledger.reject);
      } else if (phase==="observed" && msg.type==="authorize") {
        ledger.accept(turns.read(msg,ledger.stage()),msg.row,route.agents);
        phase=ledger.complete() ? (bindScripts ? "archive" : "end") : "script";
        turns.accept();
      } else if (phase==="script" && msg.type==="recheck") {
        phase="checking";
        await route.recheck();
        ledger.recheck();
        phase="script";
        send(true);
      } else if (phase==="archive" && msg.type==="archive") {
        const head=ledger.head();
        ensure(sameStudyHead(msg,head));
        const {projectId,modelId,versionId}=head;
        archive={projectId,modelId,versionId};
        phase="saving";
        status("archive");
        send({...archive,programs:author.programs});
      } else if (phase==="saving" && msg.type==="archived") {
        archive=verifyStudyArchive(msg,archive,author.programs,mission.programs,profile.binding);
        phase="end";
      } else if (msg.type==="end" && msg.phase!=="done") {
        finish("failed",msg.superseded ? "superseded" : "unconfirmed",
          !msg.superseded && ["archive","saving"].includes(phase) ? {leseIssue:"scripts"} : {leseStage:ledger.stage()});
      } else if (phase==="end" && msg.type==="end" && msg.phase==="done" && !paused) {
        ensure(ledger.complete() && (!bindScripts || archive?.revision===1));
        const report=profile.report(language,goal,ledger.records(),usage,{version:leseVersion,model:connection.model,partner,
          protocol:connection.protocol,programs:author.programs,agents:route.agents,...(archive && {archive})});
        finish("done","done",{documents:{report},savedScripts:archive?.scripts.length});
      } else ensure(false);
    } catch (error) {
      if (ended || signal.aborted) return;
      const stopped=planningStop(error,phase,inspecting);
      if (stopped) return finish("failed","unconfirmed",stopped);
      finish("failed",error?.failure ? "proposal" : inspecting ? "runtime" : "unconfirmed",{
        failure:error?.failure,leseStage:inspecting ? "installer" : phase==="pairing" ? "inspect" : ledger.stage(),
        leseIssue:phase==="checking" ? "pool" : inspecting ? inspectionIssue(error) :
          error instanceof StudyCorrectionStop ? "rejected" : undefined,
        code:error instanceof StudyCorrectionStop ? msg.feedback?.issue : undefined,
      });
    }
  }
  return {receive,finish};
}
