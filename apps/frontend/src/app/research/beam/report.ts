import { exportStudyModel } from "@/lib/models/modeler-export";
import { designModel } from "@/lib/workbench/beam-design-plan";
import { missionSample, type BeamMissionRecord, type MissionProgress } from "@/lib/workbench/beam-mission-run";
import { beamMissionCopy, type MissionLabels } from "./copy";
import { governingJob } from "@/components/workbench/model/beam-mission-receipt";

export function exportWinner(record: BeamMissionRecord, sample: unknown) {
  const best = record.winners[0];
  const batch = record.batches[best.round - 1].report;
  const design = batch.designs.find(d => d.id === best.id)!;
  const beam = designModel(missionSample(sample), design, batch.loadCases);
  const name = "Beam-" + best.round + "-" + best.id + "-" + best.material;
  return exportStudyModel("beam_1d", { name, beam, material: "custom", youngsModulusGpa: design.material.modulusGPa });
}

type Candidate = MissionProgress["candidates"][number];

// Compare one changed dimension only. Never infer a result at an untested size.
function nearby(best: Candidate, group: Candidate[]) {
  return group.filter(d => !d.passed && d.material === best.material && d.massG < best.massG &&
    (d.widthMm === best.widthMm || d.thicknessMm === best.thicknessMm))
    .sort((a, b) => b.massG - a.massG)[0];
}

export function explanation(record: BeamMissionRecord, t: MissionLabels) {
  const best = record.winners[0];
  const group = record.progress.candidates;
  if (!best) {
    if (record.progress.phase !== "done") return { notes: [] };
    const displacement = group.filter(d => d.displacementMm > 1).length;
    const stress = group.filter(d => d.stressMPa > 15).length;
    return { notes: [t.limits(displacement, stress)] };
  }
  const material = record.batches[best.round - 1].report.plan.materials.find(m => m.name === best.material)!;
  const notes = [t.material + " " + best.material + " · " + material.modulusGPa + " GPa · " +
    material.densityKgM3 + " kg/m³" + t.rank];
  const other = nearby(best, group);
  if (other) {
    const dimension = best.widthMm === other.widthMm ? t.thickness : t.width;
    const change = Math.round(1000 * (best.widthMm - other.widthMm + best.thicknessMm - other.thicknessMm));
    notes.push(t.reduction(dimension, change, ((best.massG - other.massG) * 1000).toFixed(3)) +
      (other.displacementMm > 1 ? t.deflectionExceeded(other.displacementMm.toFixed(6)) :
        t.stressExceeded(other.stressMPa.toFixed(3))));
  }
  return { notes, caution: t.caution(((1 - best.displacementMm) * 1000).toFixed(4)) };
}

type Readout = {
  language: string; title: string; caption: string; facts: [string, string][];
  notes: string[]; caution?: string; details: string;
};

// Use the same localized explanation for screen and paper. This is display data,
// never model text, markup, a job input or the authority to commit a result.
export function studyReadout(record: BeamMissionRecord, language: string): Readout {
  const t = beamMissionCopy(language);
  const { progress: p, winners } = record;
  const best = winners[0];
  const { notes, caution } = explanation(record, t);
  const title = p.phase === "stopped" ? t.stopped : p.phase === "failed" ?
    p.reason === "proposal" ? t.proposal : p.reason === "mismatch" ? t.mismatch : t.unconfirmed :
    best ? t.passed : t.none;
  const facts: Readout["facts"] = [[t.jobs, String(p.jobs)]];
  if (best) {
    const { section, forceN, jobId } = governingJob(record);
    facts.push([t.material, best.material + " · " + best.round + " / " + best.id],
      [t.size, best.widthMm + " × " + best.thicknessMm + " mm"],
      [t.mass, "≤ " + best.massG.toFixed(6) + " g"],
      [t.displacement, best.displacementMm.toFixed(6) + " mm"], [t.stress, best.stressMPa.toFixed(3) + " MPa"],
      [t.adverseInput, section.widthMm + " × " + section.thicknessMm + " mm · " +
        section.material.modulusGPa + " GPa · " + forceN + " N"], [t.jobId, jobId]);
    if (winners.length > 1) notes.push(winners.length + t.tied);
  }
  if (p.phase === "done") {
    notes.unshift(t.counts(p.candidates.filter(d => d.passed).length, p.candidates.length));
    if (p.reason === "budget" || p.reason === "finish" || p.reason === "repeated") notes.push(t[p.reason]);
  }
  return { language, title, caption: t.beam + " · 200 mm", facts, notes, caution, details: t.details };
}
