import { exportStudyModel } from "@/lib/models/modeler-export";
import { designModel } from "@/lib/workbench/beam-design-plan";
import type { BeamMissionRecord, MissionProgress } from "@/lib/workbench/beam-mission-run";
import { beamMissionCopy, type MissionLabels } from "./copy";
import { checkedBeamSelection, governingJob } from "@/lib/workbench/beam-mission-receipt";
import { beamDesignCopy } from "@/components/workbench/model/beam-design-copy";

export function exportWinner(record: BeamMissionRecord, sample: unknown) {
  const best = record.winners[0];
  const { beam: model, design, grid } = checkedBeamSelection(record, sample);
  const beam = designModel(model, design, grid.cases);
  const name = "Beam-" + best.round + "-" + best.id + "-" + best.material;
  return exportStudyModel("beam_1d", { name, beam, material: "custom", youngsModulusGpa: design.material.modulusGPa });
}

type Candidate = MissionProgress["candidates"][number];

// Count tested nominal dimensions, not scenarios, materials or repeated solves.
export function sampledDimensions(group: Candidate[], t: MissionLabels) {
  const axis = (key: "widthMm" | "thicknessMm", label: string) => {
    const values = [...new Set(group.map(d => d[key]))].sort((a, b) => a - b);
    const span = values.length <= 4 ? values.join(" / ") : values[0] + " … " + values.at(-1);
    return label + " (n=" + values.length + "): " + span + " mm";
  };
  return group.length ? axis("widthMm", t.width) + " · " + axis("thicknessMm", t.thickness) : "";
}

// Compare one changed dimension only. Never infer a result at an untested size.
function nearby(best: Candidate, group: Candidate[]) {
  return group.filter(d => !d.passed && d.material === best.material && d.massG < best.massG &&
    (d.widthMm === best.widthMm || d.thicknessMm === best.thicknessMm))
    .sort((a, b) => b.massG - a.massG)[0];
}

// Compare only completed FEM rows. A reserve probe is a sampling strategy,
// not a guarantee that every design in its Cartesian grid has 5% headroom.
function reserveComparison(record: BeamMissionRecord, best: Candidate, t: MissionLabels) {
  const tested = record.batches.some(b => b.probe === "reserve" && b.report.status === "completed");
  const label = t.utilizationTarget + " ≤ 95% · " + (tested ? t.reserveTested : t.reserveFiltered) + ": ";
  const option = record.progress.candidates.filter(d => d.passed && d.displacementMm <= 0.95 && d.stressMPa <= 14.25)
    .sort((a, b) => a.massG - b.massG)[0];
  if (!option) return label + t.none;
  return label + [option.round, option.id, option.material, option.widthMm + " × " + option.thicknessMm + " mm",
    "≤ " + option.massG.toFixed(6) + " g (+" + (option.massG - best.massG).toFixed(6) + " g)",
    option.displacementMm.toFixed(6) + " mm", option.stressMPa.toFixed(3) + " MPa"].join(" · ");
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
  if (record.untestedLighterGrid) notes.push(t.notTested);
  if (record.compactReview && record.progress.phase === "done") notes.push(reserveComparison(record, best, t));
  return { notes, caution: t.caution(((1 - best.displacementMm) * 1000).toFixed(4)) };
}

type Readout = {
  language: string; title: string; caption: string; facts: [string, string][];
  notes: string[]; caution?: string; details: string;
};

export function proposalLine(points: NonNullable<MissionProgress["points"]>, round: number, t: MissionLabels,
  probe?: MissionProgress["probe"]) {
  const pairs = Object.values(points).map(p => p.width_um / 1000 + " × " + p.thickness_um / 1000);
  const origin = probe ? "AI · " + t.utilizationTarget + (probe === "boundary" ? " 100%" : " 95%") : "AI";
  return origin + " · " + t.batch + " " + round + " · " + t.seeds + " · " +
    t.width + " × " + t.thickness + " (mm): " + pairs.join(" / ");
}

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
    const design = record.batches[best.round - 1].report.designs.find(d => d.id === best.id)!;
    const loads = design.results.filter(r => r.scenario === "nominal").map(r => r.tipForceN);
    facts.push([t.material, best.material + " · " + best.round + " / " + best.id],
      [t.size, best.widthMm + " × " + best.thicknessMm + " mm"],
      [beamDesignCopy(language).nominal + " · JSON", design.material.modulusGPa + " GPa · " + loads.join(" / ") + " N"],
      [t.mass, "≤ " + best.massG.toFixed(6) + " g"],
      [t.displacement, best.displacementMm.toFixed(6) + " mm"], [t.stress, best.stressMPa.toFixed(3) + " MPa"],
      [t.adverseInput, section.widthMm + " × " + section.thicknessMm + " mm · " +
        section.material.modulusGPa + " GPa · " + forceN + " N"], [t.jobId, jobId]);
    if (winners.length > 1) notes.push(winners.length + t.tied);
    const saved = record.savedJob;
    if (saved) {
      facts.push([t.verified, "Uy = " + saved.tipMm.toFixed(6) + " mm · I = " + saved.inertiaMm4.toFixed(6) + " mm⁴"]);
    }
  }
  if (p.phase === "done") {
    const counts = t.counts(p.candidates.filter(d => d.passed).length, p.candidates.length);
    notes.unshift([counts, sampledDimensions(p.candidates, t)].filter(Boolean).join(" · "));
    if (p.reason === "budget" || p.reason === "finish" || p.reason === "repeated") notes.push(t[p.reason]);
  }
  for (const { points, round, probe } of record.batches) notes.push(proposalLine(points, round, t, probe));
  return { language, title, caption: t.beam + " · 200 mm", facts, notes, caution, details: t.details };
}
