import { beamApprovalActive, beamMission } from "./shared/beam-mission.js";
import { caseLoads, checkTrussBrief, checkTrussProof, trussEnvelopeLabel, trussLeseStudy, trussStudy, trussSummary } from "./shared/truss-study.js";
import { trussCopy } from "./shared/truss-study-copy.js";
import { runStudyVisit } from "./hub-study-channel.js";
import { plannerLedger } from "./hub-study-usage.js";

export function trussReport({ language, brief, trials, usage, model, protocol, lese }) {
  const t = trussCopy(language);
  const versions = trials.flatMap(trial => trial.results);
  if (!versions.length || trials.some(trial => trial.results.length !== brief.forcesN.length) ||
      usage.length < trials.length || usage.length > (lese ? trussLeseStudy.modelLimit(brief.calls) : brief.calls) ||
      usage.some((u,i) => u.round !== i+1 || !Number.isInteger(u.status) || u.status < 200 || u.status >= 300 ||
        !Number.isSafeInteger(u.ms) || u.ms < 0)) throw Error("truss:missing_evidence");
  const duplicate = usage.at(-1).rejected === "repeat";
  const designs = trials.map((trial,i) => ({ ...trial, number:i+1, ...trussSummary(brief,trial) }));
  const best = designs.filter(d => d.pass).sort((a,b) => a.volumeCm3 - b.volumeCm3)[0];
  const metrics = d => d.volumeCm3.toFixed(3) + " cm³ · " + trussEnvelopeLabel(d);
  const {modelCalls,models}=plannerLedger(lese,usage,usage.map(({round,ms,status,tokens,rejected,stage}) =>
    ({round,ms,status,tokens,rejected,...(lese && {stage})})));
  return {
    format:lese ? trussLeseStudy.protocol : trussStudy.protocol,
    ...(lese && {lese}), jobGroup:versions[0].projectId, brief, designs, best:best?.number ?? null,
    progress:{phase:"done",jobs:versions.length,duplicateSkipped:duplicate},
    modelCalls,
    planner:{ model,protocol },
    readout:{ language, title:t.title, caption:duplicate ? t.unchanged : t.complete, details:t.detail, caution:t.caution,
      spec:"L = " + brief.spanMm + " mm · |u| ≤ " + brief.displacementMm + " mm · |σ| ≤ " + brief.stressMPa +
        " MPa" + (brief.loadPointMm ? " · P = (" + brief.loadPointMm.join(", ") + ") mm" : "") +
        (brief.modulusGPa ? " · E = " + brief.modulusGPa + " GPa" : "") +
        " · F (N): " + brief.forcesN.map((v,i) => brief.additionalLoadsN
          ? caseLoads(brief,designs[0].design.loadNode,i).map(([j,x,y])=>"N"+j+" ("+x+", "+y+")").join(" + ")
          : "(" + v.join(", ") + ")").join(" / "),
      facts:[[t.best,best ? "#" + best.number + " · " + metrics(best) : t.noPass],
        [t.calls,models ?? model + " × " + usage.length], [t.jobs,String(versions.length)]],
      notes:designs.map(d => "#" + d.number + " · " + (d.pass ? t.pass : t.fail) + " · " + metrics(d) +
        " · E = " + d.design.modulusGPa + " GPa · P = (" + d.design.nodes[d.design.loadNode].join(", ") + ") mm" +
        " · " + d.results.map(r => "V" + r.version + ": " + r.energyJ.toPrecision(5) + " J").join(" / ")),
    },
  };
}

export function startTrussSession({frame,language,brief,signal,current,decide,progress,onPause,usage,approvedAt,model,protocol}) {
  checkTrussBrief(brief);
  const authorized = () => current() && beamApprovalActive(approvedAt);
  return runStudyVisit({
    frame, signal, protocol:trussStudy.protocol, current,
    begin:{language,brief,approvedAt,observePause:true}, accepts:data => data.verifiedVersions === true,
    approved:now => beamApprovalActive(approvedAt,now), pulseDue:elapsed => elapsed > 2000, stopWaitMs:5000,
  }, ({settle,fail,choose,inactive}) => {
    const proofs = [], trials = [];
    let phase = "decide", nextCall = 0, waiting = false, stopped = false;
    let design, results, steps, reason, failure;
    const finish = (outcome, why, extra = {}) => {
      stopped = true;
      settle({phase:outcome, reason:why, jobs:proofs.length, failure,
        requestId:usage.at(-1)?.requestId, ...extra});
    };
    async function beforeCall() {
      while (waiting && !stopped && !inactive() && authorized()) await new Promise(resolve => setTimeout(resolve,60));
      if (stopped || inactive() || !authorized()) throw Error("truss:stale");
    }
    async function plan() {
      if (phase !== "decide" || nextCall >= brief.calls || waiting) return fail();
      phase = "planning";
      const decision = await decide(trials,beforeCall);
      if (stopped || inactive()) return;
      if (decision.failure || decision.rejected || !decision.call) {
        failure = decision.failure;
        reason = failure ? "proposal" : "rejected";
        return finish("failed",reason,{rejected:decision.rejected});
      }
      await beforeCall();
      if (decision.call <= nextCall || decision.call > brief.calls || usage.length !== decision.call) return fail();
      nextCall = decision.call;
      design = decision.design;
      if (design) {
        results = [];
        steps = trials.length ? [] : ["project"];
        for (const _ of brief.forcesN) steps.push("geometry","save","solve","readback");
        phase = "working";
      } else {
        if (!trials.length) return fail();
        phase = "end";
      }
      choose({choice:{call:nextCall,proposal:design && !trials.length ? design :
        {areasMm2:design ? design.bars.map(b => b[2]) : []}}});
    }
    async function receive(msg) {
      if (msg?.type === "manual") return finish("stopped","manual");
      if (inactive()) return finish("stopped","stopped");
      if (!authorized()) return fail();
      if (msg?.type === "pause") {
        if (typeof msg.paused !== "boolean" || typeof msg.hidden !== "boolean") return fail();
        waiting = msg.paused || msg.hidden;
        onPause(waiting,approvedAt+beamMission.lifetimeMs,msg.hidden && !msg.paused);
        return;
      }
      if (msg?.type === "decide") {
        try { await plan(); }
        catch {
          // Cancelling the model can reject before the editor acknowledges stop.
          // The channel still owns that handshake and its disconnect timeout.
          if (!inactive()) fail();
        }
        return;
      }
      if (msg?.type === "step") {
        if (!["working","confirmed"].includes(phase) || (waiting && phase === "working") ||
            msg.phase !== phase || msg.step !== steps[0] || msg.caseIndex !== results.length) return fail();
        const confirmed = phase === "confirmed";
        if (msg.step === "readback" && confirmed) {
          const proof = checkTrussProof(msg.proof,design,proofs);
          proofs.push(proof);
          results.push(proof);
        } else if (msg.proof !== undefined) return fail();
        if (confirmed) steps.shift();
        phase = !steps.length ? "trial" : confirmed ? "working" : "confirmed";
        progress({name:msg.step,confirmed,jobs:proofs.length,trial:trials.length+1,caseIndex:msg.caseIndex});
        return;
      }
      if (msg?.type === "trial") {
        if (phase !== "trial" || results.length !== brief.forcesN.length) return fail();
        const trial = {design,results};
        const summary = trussSummary(brief,trial);
        if (!Object.keys(summary).every(key => msg[key] === summary[key])) return fail();
        trials.push(trial);
        phase = nextCall === brief.calls ? "end" : "decide";
        return;
      }
      if (msg?.type !== "end") return fail();
      if (msg.phase !== "done") return finish("failed",msg.superseded ? "superseded" : "unconfirmed");
      if (phase !== "end" || !trials.length || waiting) return fail();
      const report = trussReport({language,brief,trials,usage,model,protocol});
      finish("done","done",{feasible:report.best !== null,best:report.best,duplicateSkipped:report.progress.duplicateSkipped,
        documents:{report:JSON.stringify(report,null,2)}});
    }
    return {receive,finish};
  });
}
