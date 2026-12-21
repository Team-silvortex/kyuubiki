import { beamMission, checkedFeedback, validRounds, type BeamFeedback, type StudyModelFailure } from "../../../../desktop-shared/src/beam-mission.ts";
import type { Beam1dJobInput } from "../api/fem-1d.ts";
import { restoreLoadCases } from "./load-cases.ts";
import { createCaseSeries, type WithCaseSolver } from "./load-case-series.ts";
import { createBeamSweep } from "./beam-design-series.ts";
import type { BeamDesignReport } from "./beam-design-report.ts";
import type { BeamDesign } from "./beam-design-plan.ts";
import { beamPilotPlan, isPilotSample } from "./beam-pilot.ts";

type Candidate = {
  round: number; id: string; material: string; widthMm: number; thicknessMm: number;
  massG: number; displacementMm: number; stressMPa: number; passed: boolean;
};
type Batch = { round: number; report: BeamDesignReport };
type Trial = Pick<Candidate, "id" | "material" | "widthMm" | "thicknessMm"> & { adverse: boolean };
type Reason = "budget" | "finish" | "repeated" | "stopped" | "proposal" | "unconfirmed" | "mismatch" | "sample";
export type MissionProgress = {
  phase: "planning" | "solving" | "draining" | "done" | "stopped" | "failed";
  round: number; completed: number; total: number; active: number; jobs: number;
  candidates: Candidate[]; workers: Record<string, number>; reason?: Reason;
  latest?: Trial & { forceN: number; displacementMm: number; stressMPa: number };
};
export type BeamMissionRecord = {
  format: "kyuubiki.beam-mission/v1"; sample: string; rounds: number; jobGroup: string;
  batches: Batch[]; progress: MissionProgress; winners: Candidate[];
  modelFailure?: StudyModelFailure;
  modelCalls?: { round: number; ms: number; status?: number; requestId?: string;
    tokens?: { input: number; output: number } }[];
};

const source = { projectId: null, modelId: null, selectedVersionId: null };
// Four lanes can complete out of order. Match the section used by this job,
// never a worker's position in the list or the number of completions.
function trialFor(designs: BeamDesign[], input: Beam1dJobInput): Trial {
  const e = input.elements[0];
  for (const d of designs) {
    for (const section of [d, d.envelope?.adverse]) {
      if (section && section.material.modulusGPa * 1e9 === e.youngs_modulus &&
          section.inertiaM4 === e.moment_of_inertia && section.sectionModulusM3 === e.section_modulus) {
        return { id: d.id, material: d.material.name, widthMm: section.widthMm,
          thicknessMm: section.thicknessMm, adverse: section !== d };
      }
    }
  }
  throw Error("beam_mission:mismatch");
}
const predict = (x: number, y: number) =>
  Number.isFinite(x) && Number.isFinite(y) && y > 0 && Math.abs(x - y) <= Math.max(1e-12, 1e-7 * y);

// This check is specific to the verified, uniform, fixed-free example, never to a user's arbitrary beam.
function crossCheck(input: Beam1dJobInput, u: number, stress: number) {
  const e = input.elements[0], force = Math.abs(input.nodes[2].load_y), length = input.nodes[2].x;
  if (!predict(u, force * length ** 3 / (3 * e.youngs_modulus * e.moment_of_inertia)) ||
      !predict(stress, force * length / e.section_modulus)) throw Error("beam_mission:mismatch");
}

function candidates(batch: Batch) {
  return batch.report.designs.map(d => {
    if (!d.envelope || !d.peakDisplacement || !d.peakStress || d.passed === null) throw Error("beam_mission:mismatch");
    return { round: batch.round, id: d.id, material: d.material.name,
      widthMm: d.widthMm, thicknessMm: d.thicknessMm, massG: d.envelope.maxMassG,
      displacementMm: d.peakDisplacement.value * 1000, stressMPa: d.peakStress.value / 1e6, passed: d.passed };
  });
}

export function toFeedback(values: Candidate[]) {
  if (values.some(d => d.material !== "A" && d.material !== "B")) throw Error("beam_mission:mismatch");
  return checkedFeedback(values.map(d => [d.material === "A" ? 0 : 1,
    Math.round(d.widthMm * 1000), Math.round(d.thicknessMm * 1000), d.massG, d.displacementMm, d.stressMPa]));
}

export function missionSample(data: unknown) {
  const doc = data as Beam1dJobInput & { name: string; kind: string; load_cases: unknown };
  if (doc?.kind !== "beam_1d" || doc.name !== "cantilever-load-sweep") throw Error("beam_mission:sample");
  const model = structuredClone({ nodes: doc.nodes, elements: doc.elements });
  restoreLoadCases("beam_1d", model, doc.load_cases);
  if (!isPilotSample(model)) throw Error("beam_mission:sample");
  return model;
}

export async function runBeamMission(options: {
  model: Beam1dJobInput; rounds: number; signal: AbortSignal; withSolver: WithCaseSolver;
  decide: (round: number, feedback: BeamFeedback | undefined) => Promise<unknown>;
  observe: (progress: MissionProgress) => void;
}): Promise<BeamMissionRecord> {
  const { rounds, signal, model } = options;
  if (!validRounds(rounds) || !isPilotSample(model)) throw Error("beam_mission:sample");
  // Orchestra would otherwise allocate a different project_id on every POST.
  // This is a job group only, not a project in the user's library.
  const jobGroup = "beam-study-" + crypto.randomUUID();
  const parent = createCaseSeries("beam_1d", model);
  const detach = parent.attach();
  const sweep = createBeamSweep(parent);
  const batches: Batch[] = [];
  const jobs = new Set<string>(), tested = new Map<string, Candidate>();
  const workers = new Map<string, number>();
  const key = (d: Pick<Candidate, "material" | "widthMm" | "thicknessMm">) =>
    [d.material, d.widthMm, d.thicknessMm].join(":");
  let progress: MissionProgress = { phase: "planning", round: 1, completed: 0, total: 0, active: 0,
    jobs: 0, candidates: [], workers: {} };
  let latest: MissionProgress["latest"];
  let designs: BeamDesign[] = [];
  const emit = (change: Partial<MissionProgress>) => {
    progress = { ...progress, ...change, latest, jobs: jobs.size, workers: Object.fromEntries(workers) };
    options.observe(progress);
  };
  const end = (reason: Reason): BeamMissionRecord => {
    const done = reason === "finish" || reason === "budget" || reason === "repeated";
    const winners = done ? progress.candidates.filter(d => d.passed) : [];
    const min = Math.min(...winners.map(w => w.massG));
    const previous = batches.at(-1)?.report;
    emit({ phase: done ? "done" : reason === "stopped" ? "stopped" : "failed", active: 0, reason,
      ...(done && previous && { completed: previous.completed, total: previous.total }) });
    return { format: beamMission.protocol, sample: "cantilever-load-sweep", rounds, jobGroup, batches, progress,
      winners: winners.filter(w => w.massG === min) };
  };
  const drain = () => {
    if (sweep.busy()) sweep.stop(sweep.summary().runId);
  };
  const unsubscribe = sweep.subscribe(() => {
    const state = sweep.getSnapshot();
    if (state) emit({ phase: signal.aborted || state.status === "stopping" ? "draining" : "solving",
      completed: state.rows.length, active: state.active.length });
  });
  const checked: WithCaseSolver = (current, run) => options.withSolver(current, solve => run(async input => {
    if (signal.aborted || !current()) throw Error("beam_mission:stopped");
    const trial = trialFor(designs, input as Beam1dJobInput);
    const result = await solve({ ...input, project_id: jobGroup });
    if (!result.jobId || jobs.has(result.jobId)) throw Error("beam_mission:mismatch");
    crossCheck(input as Beam1dJobInput, result.displacement, result.stress);
    latest = { ...trial, forceN: Math.abs(input.nodes[2].load_y), displacementMm: result.displacement * 1000,
      stressMPa: result.stress / 1e6 };
    jobs.add(result.jobId);
    const id = result.workerId || "?";
    workers.set(id, (workers.get(id) ?? 0) + 1);
    return result;
  }));
  signal.addEventListener("abort", drain);
  try {
    let feedback: BeamFeedback | undefined;
    for (let round = 1; round <= rounds; round++) {
      if (signal.aborted) return end("stopped");
      emit({ round, phase: "planning", total: 0, completed: 0, active: 0 });
      if (signal.aborted) return end("stopped");
      const choice = await options.decide(round, feedback);
      if (signal.aborted) return end("stopped");
      if (round > 1 && (choice as {finish?: unknown})?.finish === true && Object.keys(choice as object).length === 1) {
        return end("finish");
      }
      const plan = beamPilotPlan(choice);
      if (!isPilotSample(model)) return end("sample");
      const grid = sweep.plan(plan);
      if (grid.jobs > beamMission.jobsPerRound || grid.lengthMm !== 200) return end("proposal");
      if (grid.designs.every(d => tested.has(key({ ...d, material: d.material.name })))) return end("repeated");
      designs = grid.designs;
      latest = undefined;
      emit({ phase: "solving", total: grid.jobs });
      if (signal.aborted) return end("stopped");
      const state = await sweep.start(checked, plan, beamMission.lanes).catch(error => {
        // A sibling may have completed while the failed lane was draining. Keep
        // those receipts, but never rank a failed round or replay uncertain jobs.
        const partial = sweep.getSnapshot();
        if (partial?.status === "failed") batches.push({ round, report: sweep.report(partial.runId, source) });
        throw error;
      });
      const report = sweep.report(state.runId, source);
      batches.push({ round, report });
      if (signal.aborted || state.status === "stopped") return end("stopped");
      if (report.status !== "completed" || report.completed !== grid.jobs) return end("unconfirmed");
      const values = candidates({ round, report });
      feedback = toFeedback(values);
      for (const d of values) if (!tested.has(key(d))) tested.set(key(d), d);
      emit({ candidates: [...tested.values()].sort((a, b) => Number(b.passed) - Number(a.passed) || a.massG - b.massG) });
    }
    return end(signal.aborted ? "stopped" : "budget");
  } catch (error) {
    if (signal.aborted && batches.at(-1)?.report.status !== "failed") return end("stopped");
    if (progress.phase === "planning") return end("proposal");
    const message = error instanceof Error ? error.message : "";
    return end(/mismatch|wrong_study|invalid_result/.test(message) ? "mismatch" : "unconfirmed");
  } finally {
    signal.removeEventListener("abort", drain);
    unsubscribe();
    sweep.dispose();
    detach();
  }
}
