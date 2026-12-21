import type { Beam1dResult } from "@/lib/api/fem-1d";
import type { JobEnvelope } from "@/lib/api/fem-shared";
import { isWorkflowJobStatusContractValid } from "@/lib/api/job-status";
import { loadCaseResult } from "../workbench-load-case-result";
import { designProjection, planBeamDesigns } from "@/lib/workbench/beam-design-plan";
import { missionSample, type BeamMissionRecord } from "@/lib/workbench/beam-mission-run";
import { sameCaseNumber } from "@/lib/workbench/load-case-fields";

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("beam_mission:receipt_mismatch");
}

// Only this uniform cantilever has one common governing case for both peaks.
// Derive its job from the settled batch, never from the last finished lane.
export function governingJob(record: BeamMissionRecord) {
  const winner = record.winners[0];
  match(record.progress.phase === "done" && winner?.passed && /^beam-study-[0-9a-f-]{36}$/.test(record.jobGroup));
  const batch = record.batches[winner.round - 1];
  match(batch?.round === winner.round && batch.report.status === "completed");
  const design = batch.report.designs.find(d => d.id === winner.id);
  match(design?.passed && design.envelope && design.material.name === winner.material &&
    design.widthMm === winner.widthMm && design.thicknessMm === winner.thicknessMm);
  const row = design.results.find(r => r.scenario === "adverse" && r.status === "completed" &&
    r.maxDisplacement === design.peakDisplacement?.value && r.maxStress === design.peakStress?.value);
  match(row?.passed && row.jobId && /^[A-Za-z0-9_-]{1,192}$/.test(row.jobId) && row.workerId &&
    row.tipForceN === -3.3 && row.maxDisplacement * 1000 === winner.displacementMm &&
    row.maxStress / 1e6 === winner.stressMPa);
  return { jobId: row.jobId, workerId: row.workerId, forceN: row.tipForceN, section: design.envelope.adverse,
    displacement: row.maxDisplacement, stress: row.maxStress, designId: design.id, plan: batch.report.plan };
}

export function verifyGoverningJob(record: BeamMissionRecord, sample: unknown, reply: JobEnvelope<Beam1dResult>) {
  const ref = governingJob(record);
  const { job, result } = reply;
  match(job?.job_id === ref.jobId && job.project_id === record.jobGroup && job.worker_id === ref.workerId &&
    job.model_version_id == null && job.status === "completed" && result && job.has_result !== false &&
    isWorkflowJobStatusContractValid({ status: job.status, progress: job.progress, statusDetail: job.status_detail }));
  const beam = missionSample(sample);
  const grid = planBeamDesigns(beam, ref.plan);
  const i = grid.designs.findIndex(d => d.id === ref.designId);
  const j = grid.scenarios.findIndex(s => s.kind === "adverse" && s.tipForceN === ref.forceN);
  match(i >= 0 && j >= 0);
  const input = designProjection(beam, grid).inputAt(i * grid.scenarios.length + j);
  const checked = loadCaseResult("beam_1d", input, ref.jobId, result);
  const tip = result.nodes[2].uy;
  match(sameCaseNumber(checked.displacement, ref.displacement) && sameCaseNumber(checked.stress, ref.stress) &&
    sameCaseNumber(-tip, ref.displacement));
  const e = result.input.elements[0];
  return { jobId: ref.jobId, widthMm: ref.section.widthMm, thicknessMm: ref.section.thicknessMm,
    forceN: result.input.nodes[2].load_y, modulusGPa: e.youngs_modulus / 1e9,
    inertiaMm4: e.moment_of_inertia * 1e12, tipMm: tip * 1e3, stressMPa: checked.stress / 1e6 };
}
