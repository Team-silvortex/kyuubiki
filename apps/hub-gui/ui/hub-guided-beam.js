import { studyUsage } from "./hub-study-usage.js";
import { beamApprovalActive, beamMission, checkedBeamReading, checkedGuidedDepth, checkedGuidedProof,
  guidedBeam, leseBeam, isGuidedLoad } from "./shared/beam-mission.js";
import { guidedCopy } from "./shared/beam-guided-copy.js";
import { runStudyFrame } from "./hub-study-channel.js";

// A snapshot of two confirmed versions, never a claim about later manual
// edits. The host builds the document, not the provider or the iframe.
export function versionReport(language, forceN, versions, usage, script) {
  const t = guidedCopy(language);
  const { widthMm, spanMm, modulusGPa, clamp } = guidedBeam.input;
  const { tipLimit: tipMm, stressLimit: stressMPa } = guidedBeam;
  const [v1, v2] = versions;
  if (script ? usage.length < leseBeam.programs.length || usage.length > leseBeam.modelLimit : usage.length !== 1)
    throw Error("beam:missing_call");
  const {modelCalls,ms,counts} = studyUsage(usage,script ?
    ["clamp_end","load_end","changed_input","sizing","syntax","readback"] : undefined);
  const facts = versions.flatMap(({ version, depthMm, tipMm, peakStressMPa, strainEnergyJ, jobId }) => [
    ["V" + version + " · " + t.section, widthMm + " × " + depthMm + " mm"],
    ["V" + version + " · " + t.result, "Uy = " + tipMm.toFixed(6) + " mm · σ = " +
      peakStressMPa.toFixed(6) + " MPa · U = " + (strainEnergyJ * 1000).toFixed(6) + " mJ"],
    ["V" + version + " · " + t.solve, jobId],
  ]);
  const spec = "L = " + spanMm + " mm · E = " + modulusGPa + " GPa · Fy = " + forceN +
    " N · |Uy| ≤ " + tipMm + " mm · σ ≤ " + stressMPa + " MPa";
  return JSON.stringify({
    format: script ? leseBeam.protocol : guidedBeam.protocol, sample: "cantilever-editor", jobGroup: v1.projectId,
    ...(script && {lese:script}),
    input: { spanMm, widthMm, modulusGPa, clamp, forceN }, limits: { tipMm, stressMPa },
    progress: { phase: "done", jobs: 2 }, versions, modelCalls,
    readout: {
      language, title: t.done, caption: t.follow, facts, spec, details: t.result, caution: t.archive,
      notes: [...(script ? ["Lese "+script.version+" · "+script.model+" × "+modelCalls.length,
        ...versions.map(v=>"V"+v.version+" · "+v.workerId)] : []),
        t.decision + " · " + v1.depthMm + " → " + v2.depthMm + " mm · " + ms + " ms" +
        (counts ? " · ↑ " + counts.input + " ↓ " + counts.output + " tokens" : "")],
    },
  }, null, 2);
}

// No generic action gateway. The editor can ask once for a number, only after
// the first checked job, over the private port of the approved frame.
export function startGuidedSession({ frame, language, forceN, signal, current, decide, progress, onPause, usage, approvedAt }) {
  if (!isGuidedLoad(forceN)) throw Error("beam:invalid_load");
  return runStudyFrame({
    frame, signal, protocol: guidedBeam.protocol, current,
    path: guidedBeam.path + "&desktopLanguage=" + encodeURIComponent(language),
    begin: { language, forceN, approvedAt, ...(onPause && { observePause: true }) },
    accepts: data => data.verifiedVersions === true,
    approved: now => beamApprovalActive(approvedAt, now),
    pulseDue: elapsed => elapsed > 2000, stopWaitMs: 5000,
  }, ({ settle, fail, choose, inactive }) => {
    let asked = false, choice, issue;
    let step = -1, confirmed = true, jobs = 0, first;
    let paused = false, hidden = false;
    const versions = [];
    function finish(phase, reason, documents) {
      settle({ phase, reason, jobs, feasible: phase === "done", documents, failure: issue,
        requestId: issue && usage.at(-1)?.requestId }, reason === "expired" ? { expired: true } : {});
    }
    async function receive(msg) {
      if (msg?.type === "manual") return finish("stopped", "stopped");
      if (signal.aborted) {
        if (msg?.type === "end") finish("stopped", "stopped");
        return;
      }
      if (!current()) return finish("stopped", "stopped");
      if (msg?.type === "end") {
        if (msg.phase === "failed") {
          if (msg.superseded === true) return finish("failed", "superseded");
          const reason = !asked && step === -1 ? "runtime" : issue ? "proposal" : "unconfirmed";
          return finish("failed", reason);
        }
        if (msg.phase !== "done" || jobs !== 2 || !choice || issue || !confirmed ||
            step !== guidedBeam.stages.length - 1) return fail();
        return finish("done", "finish", { report: versionReport(language, forceN, versions, usage) });
      }
      if (msg?.type === "pause") {
        const obscured = msg.hidden === undefined ? false : msg.hidden;
        if (!onPause || typeof msg.paused !== "boolean" || typeof obscured !== "boolean" ||
            (paused === msg.paused && hidden === obscured)) return fail();
        paused = msg.paused;
        hidden = obscured;
        onPause(paused || hidden, approvedAt + beamMission.lifetimeMs, hidden && !paused);
        return;
      }
      if (msg?.type === "step") {
        // An in-flight step may finish while paused, but cannot advance the cursor again.
        if ((paused || hidden) && confirmed) return fail();
        if (issue || msg.index !== step + Number(confirmed) || msg.index >= guidedBeam.stages.length ||
            msg.phase !== (confirmed ? "working" : "confirmed")) return fail();
        step = msg.index;
        confirmed = !confirmed;
        const name = guidedBeam.stages[step];
        if (name === "decision" && confirmed && !choice) return fail();
        if (name === "result" && confirmed) {
          const depth = jobs ? choice?.depth_mm : guidedBeam.input.depthMm;
          const reading = checkedBeamReading(msg.reading, depth, forceN);
          const proof = checkedGuidedProof(msg.proof, reading, depth, forceN, versions[0]);
          if (!jobs) first = reading;
          else if (Math.abs(reading.tipMm) > guidedBeam.tipLimit || reading.peakStressMPa > guidedBeam.stressLimit) return fail();
          versions.push({ version: ++jobs, ...proof, ...reading });
        }
        progress({ step, name, jobs, confirmed });
        return;
      }
      if (msg?.type !== "decide" || paused || hidden || asked || jobs !== 1 || confirmed ||
          guidedBeam.stages[step] !== "decision") return fail();
      asked = true;
      let proposal;
      try { proposal = await decide({ round: 1, feedback: first }); }
      catch (e) {
        if (inactive()) return;
        issue = e.failure;
        return finish("failed", "proposal");
      }
      if (inactive()) return;
      choice = { depth_mm: checkedGuidedDepth(proposal, first, forceN) };
      choose({ choice });
    }
    return { receive, finish };
  });
}
