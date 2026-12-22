import type { Beam1dResult } from "@/lib/api/fem-1d";
import type { JobEnvelope } from "@/lib/api/fem-shared";
import { isWorkflowJobStatusContractValid } from "@/lib/api/job-status";
import { loadCaseResult } from "./load-case-result";
import type { LoadCase } from "@/lib/workbench/load-cases";
import { designProjection, planBeamDesigns, type BeamDesign, type BeamDesignPlan } from "@/lib/workbench/beam-design-plan";
import { beamPilotGrid } from "@/lib/workbench/beam-pilot";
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
    design.widthMm === winner.widthMm && design.thicknessMm === winner.thicknessMm &&
    design.envelope.maxMassG === winner.massG);
  const row = design.results.find(r => r.scenario === "adverse" && r.status === "completed" &&
    r.maxDisplacement === design.peakDisplacement?.value && r.maxStress === design.peakStress?.value);
  match(row?.passed && row.jobId && /^[A-Za-z0-9_-]{1,192}$/.test(row.jobId) && row.workerId &&
    row.tipForceN === -3.3 && row.maxDisplacement * 1000 === winner.displacementMm &&
    row.maxStress / 1e6 === winner.stressMPa);
  return { jobId: row.jobId, workerId: row.workerId, forceN: row.tipForceN, section: design.envelope.adverse,
    displacement: row.maxDisplacement, stress: row.maxStress, designId: design.id, plan: batch.report.plan };
}

function samePlan(a: BeamDesignPlan, b: BeamDesignPlan) {
  const axis = (l: number[], r: number[]) => l.length === r.length && l.every((x, i) => x === r[i]);
  const u = a.uncertainty, v = b.uncertainty;
  return a.maxDisplacementMm === b.maxDisplacementMm && a.maxStressMPa === b.maxStressMPa &&
    axis(a.widthsMm, b.widthsMm) && axis(a.thicknessesMm, b.thicknessesMm) &&
    a.materials.length === b.materials.length && b.materials.every((m, i) => a.materials[i]?.name === m.name &&
      a.materials[i].densityKgM3 === m.densityKgM3 && a.materials[i].modulusGPa === m.modulusGPa) &&
    u && v && u.widthMm === v.widthMm && u.thicknessMm === v.thicknessMm &&
    u.loadPct === v.loadPct && axis(u.modulusPct, v.modulusPct);
}

// These are deterministic inputs reconstructed in the same editor, not
// floating-point solver outputs. A one-micrometre edit can change the winner.
type Section = NonNullable<BeamDesign["envelope"]>["adverse"];
function sameSection(a: Section, b: Section) {
  return a.widthMm === b.widthMm && a.thicknessMm === b.thicknessMm && a.massG === b.massG &&
    a.inertiaM4 === b.inertiaM4 && a.sectionModulusM3 === b.sectionModulusM3 &&
    a.material.name === b.material.name && a.material.modulusGPa === b.material.modulusGPa &&
    a.material.densityKgM3 === b.material.densityKgM3;
}

// The file reopens the three nominal cases, not just the single adverse
// job we read back. Check the full set before either operation can succeed.
function sameNominalCases(actual: readonly LoadCase[], expected: readonly LoadCase[]) {
  return actual.length === expected.length && expected.every((entry, i) => {
    const row = actual[i];
    return row?.name === entry.name && row.missing === 0 && !row.member_loads?.length &&
      row.conditions.length === entry.conditions.length && entry.conditions.every(condition => {
        const n = row.conditions.find(node => node.id === condition.id);
        return n?.load_y === condition.load_y && n.moment_z === condition.moment_z &&
          n.fix_y === condition.fix_y && n.fix_rz === condition.fix_rz;
      });
  });
}

export function checkedBeamSelection(record: BeamMissionRecord, sample: unknown) {
  const ref = governingJob(record);
  const beam = missionSample(sample);
  const batch = record.batches[record.winners[0].round - 1];
  const { plan } = beamPilotGrid(batch.points, batch.round === 1 && record.stratified);
  match(samePlan(ref.plan, plan));
  const grid = planBeamDesigns(beam, plan);
  match(batch.report.lengthMm === grid.lengthMm && sameNominalCases(batch.report.loadCases, grid.cases));
  const i = grid.designs.findIndex(d => d.id === ref.designId);
  const j = grid.scenarios.findIndex(s => s.kind === "adverse" && s.tipForceN === ref.forceN);
  const expected = grid.designs[i], captured = batch.report.designs[i];
  match(j >= 0 && expected?.envelope && captured?.id === ref.designId && captured.envelope &&
    sameSection(captured, expected) && sameSection(ref.section, expected.envelope.adverse) &&
    captured.envelope.upperWidthMm === expected.envelope.upperWidthMm &&
    captured.envelope.upperThicknessMm === expected.envelope.upperThicknessMm &&
    captured.envelope.upperModulusGPa === expected.envelope.upperModulusGPa &&
    captured.envelope.maxMassG === expected.envelope.maxMassG);
  match(captured.results.length === grid.scenarios.length && grid.scenarios.every((scenario, index) => {
    const row = captured.results[index];
    return row?.status === "completed" && row.passed && row.name === scenario.entry.name &&
      row.scenario === scenario.kind && row.tipForceN === scenario.tipForceN;
  }));
  return { ref, beam, grid, design: expected, designIndex: i, scenarioIndex: j };
}

export function verifyGoverningJob(record: BeamMissionRecord, sample: unknown, reply: JobEnvelope<Beam1dResult>) {
  const { ref, beam, grid, designIndex, scenarioIndex } = checkedBeamSelection(record, sample);
  const { job, result } = reply;
  match(job?.job_id === ref.jobId && job.project_id === record.jobGroup && job.worker_id === ref.workerId &&
    job.model_version_id == null && job.status === "completed" && result && job.has_result !== false &&
    isWorkflowJobStatusContractValid({ status: job.status, progress: job.progress, statusDetail: job.status_detail }));
  const input = designProjection(beam, grid).inputAt(designIndex * grid.scenarios.length + scenarioIndex);
  const checked = loadCaseResult("beam_1d", input, ref.jobId, result);
  const tip = result.nodes[2].uy;
  match(sameCaseNumber(checked.displacement, ref.displacement) && sameCaseNumber(checked.stress, ref.stress) &&
    sameCaseNumber(-tip, ref.displacement));
  const e = result.input.elements[0];
  return { jobId: ref.jobId, widthMm: ref.section.widthMm, thicknessMm: ref.section.thicknessMm,
    forceN: result.input.nodes[2].load_y, modulusGPa: e.youngs_modulus / 1e9,
    inertiaMm4: e.moment_of_inertia * 1e12, tipMm: tip * 1e3, stressMPa: checked.stress / 1e6 };
}
