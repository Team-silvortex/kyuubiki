import { beamApprovalActive, beamMission, BeamPlanError, validRounds } from "./shared/beam-mission.js";
import { readStudyFailure } from "./shared/study-model-evidence.js";
import { studyFailureText } from "./shared/beam-study-diagnostics.js";
import { missionLabels } from "./hub-research-copy.js";
import { runStudyFrame } from "./hub-study-channel.js";

// Bind the independently read job to the governing row, not the last reply
// from a parallel lane. Positive deflection is not a valid downward result.
function agreesWithWinner(record) {
  const best = record.winners[0];
  const saved = record.savedJob;
  const batch = record.batches[best.round - 1];
  const design = batch?.report.designs.find(d => d.id === best.id);
  const adverse = design?.envelope?.adverse;
  const close = (a, b) => Number.isFinite(a) && Number.isFinite(b) &&
    Math.abs(a - b) <= Math.max(1e-10, Math.abs(b) * 1e-7);
  return batch?.round === best.round && batch.report.status === "completed" && design?.passed &&
    design.material.name === best.material && design.widthMm === best.widthMm && design.thicknessMm === best.thicknessMm &&
    typeof saved.jobId === "string" && /^[A-Za-z0-9_-]{1,192}$/.test(saved.jobId) &&
    saved.forceN === -3.3 && saved.widthMm === adverse.widthMm && saved.thicknessMm === adverse.thicknessMm &&
    close(saved.modulusGPa, adverse.material.modulusGPa) && close(saved.inertiaMm4, adverse.inertiaM4 * 1e12) &&
    close(-saved.tipMm, best.displacementMm) && close(saved.stressMPa, best.stressMPa) &&
    design.results.some(r => r.status === "completed" && r.passed && r.scenario === "adverse" &&
      r.tipForceN === saved.forceN && r.jobId === saved.jobId &&
      close(r.maxDisplacement * 1000, best.displacementMm) && close(r.maxStress / 1e6, best.stressMPa));
}

// Data, not a save request. Only Hub may offer a native chooser, and only
// after a matching receipt. An interrupted run may export evidence, not a winner.
export function studyDocuments(data, usage, language, failure) {
  const { record, design, jobs, phase, reason, feasible } = data;
  if (!record && phase !== "done" && !design && jobs === 0) return;
  if (record?.format !== beamMission.protocol || record.sample !== "cantilever-load-sweep" ||
      record.progress?.jobs !== jobs || record.progress.phase !== phase || record.progress.reason !== reason ||
      !Array.isArray(record.winners) || !Array.isArray(record.batches) ||
      (record.winners.length > 0) !== feasible || feasible !== (typeof design === "string") ||
      (!!record.savedJob !== feasible) ||
      (feasible && (phase !== "done" || design.length > 65_536 || !record.winners.every(d => d?.passed === true) ||
        !agreesWithWinner(record)))) {
    throw Error("study:invalid_documents");
  }
  const labels = missionLabels(language);
  const readout = { ...record.readout, spec: labels.spec + (record.stratified ? " " + labels.bands : "") +
    (record.compactReview ? " " + labels.compact : "") };
  const modelFailure = phase === "failed" && reason === "proposal" ? readStudyFailure(failure) : undefined;
  if (modelFailure) {
    const { title, action, evidence } = studyFailureText(modelFailure, language, record.compactReview && record.progress.round > 1);
    readout.title = title;
    // A bad refinement cancels the recommendation, not earlier checked plans.
    readout.notes = [evidence, action, ...readout.notes];
  }
  const report = JSON.stringify({ ...record, readout, modelCalls: usage, modelFailure }, null, 2);
  if (report.length > 2_097_152) throw Error("study:large_report");
  return { report, design: feasible ? design : undefined };
}

export function startResearchSession({ frame, language, rounds, signal, decide, progress, usage = [],
  stratified = false, compactReview = false, approvedAt }) {
  if (!validRounds(rounds) || (compactReview && rounds < 2)) throw Error("beam_mission:limit");
  return runStudyFrame({
    frame, signal, protocol: beamMission.protocol, path: beamMission.path,
    begin: { rounds, language, stratified, compactReview, approvedAt },
    // A mixed installation must stop before billing, not after the sweep.
    accepts: data => data.verifyWinner === true && (!compactReview || data.compactReview === true),
    approved: now => beamApprovalActive(approvedAt, now),
    pulseDue: elapsed => elapsed >= 3000, stopWaitMs: 80_000, drain: true,
  }, ({ settle, fail, choose, inactive }) => {
    let calls = 0, pending = false, issue = null, checked = 0;
    function finish(phase, reason, jobs = checked, feasible = false, documents, failure) {
      // Only this receipt commits the winner in the editor. Stop wins the race.
      settle({ phase, reason, jobs, feasible, documents, failure, requestId: failure && usage.at(-1)?.requestId },
        { jobs, usage, failure });
    }
    const count = value => Number.isInteger(value) && value >= 0 && value <= rounds * beamMission.jobsPerRound;
    async function receive(data) {
      if (data?.type === "end") {
        if (!count(data.jobs) || data.jobs < checked || !["done", "failed", "stopped"].includes(data.phase)) return fail();
        if (signal.aborted && data.phase === "done") return finish("stopped", "stopped", data.jobs);
        if (data.phase === "done" && (!calls || pending || !data.jobs || issue ||
            data.jobs !== checked || data.jobs > calls * beamMission.jobsPerRound ||
            !["finish", "budget", "repeated"].includes(data.reason))) return fail();
        try {
          if (data.record && (!!data.record.stratified !== stratified ||
              !!data.record.compactReview !== compactReview)) return fail();
          const failure = data.phase === "failed" && data.reason === "proposal" ? issue : undefined;
          const documents = studyDocuments(data, usage, language, failure);
          return finish(data.phase, data.reason, data.jobs, data.feasible === true, documents, failure);
        } catch {
          return fail();
        }
      }
      if (signal.aborted) return;
      if (data?.type === "progress") {
        if (!validRounds(data.round) || data.round > rounds || !count(data.completed) || !count(data.total) ||
            !["planning", "solving", "draining"].includes(data.phase) ||
            data.total > beamMission.jobsPerRound || data.completed > data.total ||
            !count(data.jobs) || data.jobs < checked || data.jobs > calls * beamMission.jobsPerRound ||
            !count(data.active) || data.active > beamMission.lanes) return fail();
        checked = data.jobs;
        progress(data);
        return;
      }
      if (data?.type !== "next" || pending || issue || data.round !== calls + 1 || calls >= rounds) return fail();
      pending = true;
      calls++;
      let choice;
      try {
        choice = await decide({ round: calls, feedback: data.feedback });
      } catch (error) {
        if (inactive()) return;
        if (!(error instanceof BeamPlanError) || !error.failure) return fail();
        issue = error.failure;
      } finally {
        pending = false;
      }
      choose({ round: calls, choice });
    }
    return { receive, finish };
  });
}
