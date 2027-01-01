import { leseVersion } from "./shared/lese-primer.js";
import { beamApprovalActive,beamMission,checkedBeamIntent,checkedBeamReading,checkedGuidedProof,inspectBeamIntent,
  guidedBeam,isGuidedLoad,leseBeam } from "./shared/beam-mission.js";
import { sameStudyHead,studyScripts } from "./shared/lese-study-assets.js";
import { studyAuthor, StudyCorrectionStop, planningStop } from "./hub-lese-author.js";
import { beamAuthorMessages } from "./hub-lese-beam-card.js";
import { inspectRoute, inspectionIssue } from "./hub-lese-route.js";
import { matchesRejection,studyTurns,verifyStudyArchive } from "./hub-lese-turn.js";
import { runStudyVisit } from "./hub-study-channel.js";
import { versionReport } from "./hub-guided-beam.js";

const ensure=ok=>{ if (!ok) throw Error("beam:unconfirmed"); };
const writes=new Set(["project","save","solve"]);
const readingOf=({tipMm,peakStressMPa})=>({tipMm,peakStressMPa});
const matches=(actual,required)=>actual && Object.keys(required).every(k=>actual[k]===required[k]);

export function startLeseBeam(options) {
  const {frame,language,signal,current,approvedAt,forceN}=options;
  if (!isGuidedLoad(forceN)) throw Error("beam:invalid_load");
  return runStudyVisit({
    frame, signal, protocol:leseBeam.protocol, current,
    begin:{language,forceN,approvedAt,observePause:true,...(options.bindScripts && {bindScripts:true})},
    accepts:data=>data.verifiedVersions===true && (!options.bindScripts || data.scriptBindings===true),
    approved:now=>beamApprovalActive(approvedAt,now),pulseDue:elapsed=>elapsed>2000,stopWaitMs:5000,
  },port=>bindLeseBeam(options,port));
}

// The model proposes a depth with its resize program, not an unbound number.
// The same prepared receipt must survive both decision and resize. V2 reuses
// three sources but must issue new observations on fresh one-use controls.
export function bindLeseBeam({language,signal,current,approvedAt,forceN,connection,partner,invoke,record,pool,
  progress,onAttempt,onPause,status,usage,request,frame:carrier,bindScripts=false},{settle,choose,inactive}) {
  let phase="reserve", index=0, depth=guidedBeam.input.depthMm, result, route, archive, refusal;
  let ended=false, paused=false, inspecting=false;
  const versions=[];
  const step=()=>guidedBeam.stages[index];
  const stage=()=>step()==="decision" ? "resize" : step();
  const active=()=>!ended && !inactive() && current() && beamApprovalActive(approvedAt);
  const check=()=>ensure(active());
  const send=choice=>{ check(); choose({choice}); };
  const author=studyAuthor({connection,brief:forceN,signal,active,record,onAttempt,request,
    partner,verifiedJobs:()=>versions.length},beamAuthorMessages,leseBeam.modelLimit,leseBeam.reuse,leseBeam.programs);
  const waitVisible=async()=>{
    while (paused && active()) await new Promise(resolve=>setTimeout(resolve,60));
    check();
  };
  const turns=studyTurns({author,carrier,check,waitVisible,send});
  function finish(phase,reason,extra={}) {
    if (ended) return;
    ended=true;
    settle({phase,reason,jobs:versions.length,feasible:phase==="done",requestId:usage.at(-1)?.requestId,...extra});
  }
  function validRejection(observed,feedback) {
    if (!feedback || Object.keys(feedback).length!==1) return false;
    if (["syntax","readback"].includes(feedback.issue)) {
      if (!matchesRejection(observed,feedback)) return false;
      refusal=feedback.issue;
      return true;
    }
    if (stage()==="result" || !feedback.issue) return false;
    const intent=JSON.parse(observed);
    if (intent?.status!=="prepared" || intent.step!==stage()) return false;
    const {issue}=inspectBeamIntent(stage(),intent,forceN,versions[0] && readingOf(versions[0]));
    if (!issue || issue!==feedback.issue) return false;
    refusal=issue;
    return true;
  }
  function authorize(msg) {
    const value=turns.read(msg,stage());
    if (stage()==="result") {
      ensure(value.step==="result" && value.status==="completed" && !result &&
        route.agents.some(id=>value.workerId==="rust-agent-rpc@"+id));
      const beam={...guidedBeam.input,forceN,depthMm:depth};
      ensure(matches(value.beam,beam) && Object.keys(value.beam).length===Object.keys(beam).length);
      result=value;
    } else {
      const chosen=checkedBeamIntent(stage(),value,forceN,versions[0] && readingOf(versions[0]));
      if (step()==="decision") depth=chosen;
    }
    phase=writes.has(step()) ? "recheck" : "confirm";
    refusal=undefined;
    turns.accept();
  }
  function stepMessage(msg) {
    const confirmed=msg.phase==="confirmed";
    const name=step();
    ensure(msg.index===index && name && (confirmed ? phase==="confirm" :
      msg.phase==="working" && phase==="next" && !paused));
    if (confirmed && name==="result") {
      const reading=checkedBeamReading(msg.reading,depth,forceN);
      const proof=checkedGuidedProof(msg.proof,reading,depth,forceN,versions[0]);
      ensure(result && result.workerId===msg.workerId && matches(result,reading) &&
        matches({...result,depthMm:result.beam.depthMm},proof));
      if (versions.length) ensure(Math.abs(reading.tipMm)<=guidedBeam.tipLimit &&
        reading.peakStressMPa<=guidedBeam.stressLimit);
      versions.push({version:versions.length+1,...reading,...proof,workerId:msg.workerId});
      result=undefined;
    } else ensure(msg.reading===undefined && msg.proof===undefined && msg.workerId===undefined);
    progress({step:index,name,jobs:versions.length,confirmed});
    if (!confirmed) {
      phase=name==="resize" ? "confirm" : "script";
      return;
    }
    index++;
    phase=step() ? "next" : bindScripts ? "archive" : "end";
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
        route=await inspectRoute({kind:"beam",offer:msg.offer,peers:msg.peers,pool,author,invoke,check,signal,
          status(name){ inspecting=true; status(name); }});
        inspecting=false;
        await waitVisible();
        phase="claim";
        send(route.envelope);
      } else if (phase==="claim" && msg.type==="claim") {
        const claim=route.claim(msg.id);
        phase="next";
        status("workbench");
        send(claim);
      } else if (msg.type==="step") stepMessage(msg);
      else if (msg.type==="script" && phase===(msg.feedback ? "observed" : "script")) {
        phase="planning";
        await turns.run(msg,route,stage(),versions,()=>{phase="executing";},()=>{phase="observed";},validRejection);
      } else if (phase==="observed" && msg.type==="authorize") authorize(msg);
      else if ((phase==="recheck" || phase==="confirm") && writes.has(step()) && msg.type==="recheck") {
        phase="checking";
        await route.recheck();
        phase="confirm";
        send(true);
      } else if (phase==="archive" && msg.type==="archive") {
        const head=versions[1];
        ensure(sameStudyHead(msg,head));
        const {projectId,modelId,versionId}=head;
        archive={projectId,modelId,versionId};
        phase="saving";
        status("archive");
        send({...archive,programs:author.programs});
      } else if (phase==="saving" && msg.type==="archived") {
        archive=verifyStudyArchive(msg,archive,author.programs,leseBeam.programs);
        phase="end";
      } else if (msg.type==="end" && msg.phase!=="done") {
        finish("failed",msg.superseded ? "superseded" : "unconfirmed",
          !msg.superseded && ["archive","saving"].includes(phase) ? {leseIssue:"scripts"} : {leseStage:stage()});
      } else if (phase==="end" && msg.type==="end" && msg.phase==="done" && !paused) {
        ensure(versions.length===2 && (!bindScripts || archive?.revision===1));
        studyScripts(author.programs,leseBeam.programs);
        const report=versionReport(language,forceN,versions,usage,{version:leseVersion,model:connection.model,partner,
          protocol:connection.protocol,programs:author.programs,agents:route.agents,...(archive && {archive})});
        finish("done","done",{documents:{report},savedScripts:archive?.scripts.length});
      } else ensure(false);
    } catch (error) {
      if (ended || signal.aborted) return;
      const stopped=planningStop(error,phase,inspecting);
      if (stopped) return finish("failed","unconfirmed",stopped);
      const exhausted=phase==="planning" && error instanceof StudyCorrectionStop;
      finish("failed",error?.failure ? "proposal" : inspecting ? "runtime" : "unconfirmed",{
        failure:error?.failure,leseStage:inspecting ? "installer" : phase==="pairing" ? "inspect" : stage(),
        leseIssue:phase==="checking" ? "pool" : inspecting ? inspectionIssue(error) : exhausted && refusal ? "rejected" : undefined,
        code:exhausted ? refusal : undefined,
      });
    }
  }
  return {receive,finish};
}
