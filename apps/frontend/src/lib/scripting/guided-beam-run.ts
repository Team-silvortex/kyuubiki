import {
  beamFields, checkedBeamReading, checkedGuidedDepth, checkedGuidedProof, guidedBeam, isGuidedLoad,
  type BeamReading, type GuidedLoad, type GuidedProof,
} from "../../../../desktop-shared/src/beam-mission.ts";
import type { JobEnvelope } from "../api/fem-shared";
import type { ModelEnvelope, ModelVersionEnvelope } from "../api/project-types";
import { beamMeasurements, matchesRectangularBeam } from "../models/beam-authoring.ts";
import type { Beam1dJobInput } from "../api/fem-1d";
import { createGuidedBeamAuthoring } from "./beam-authoring-session.ts";
import type { createLeseBeamAuthor } from "./lese-beam-author.ts";
import { beamResultReceipt, type BeamEditor } from "../workbench/beam-editor.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

type Host = Parameters<typeof createGuidedBeamAuthoring>[0];
export type FollowStep = typeof guidedBeam.stages[number];
export class SupersededBeamVersion extends Error {
  constructor() { super("beam:checkpoint_superseded"); }
}
export type VerifiedReading = BeamReading & GuidedProof & { workerId: string };
export type FollowProgress = {
  index: number; step: FollowStep; phase: "working" | "confirmed";
  projectId: string; depthMm: number; forceN: GuidedLoad; readings: readonly VerifiedReading[];
};

type Runner = {
  forceN: GuidedLoad;
  host: Host; editor(): BeamEditor;
  valid(): boolean;
  readModel(id: string): Promise<ModelEnvelope>;
  readVersion(id: string): Promise<ModelVersionEnvelope>;
  readJob(id: string): Promise<JobEnvelope>;
  show(progress: FollowProgress): void;
  focus(step: FollowStep): Promise<void>;
  checkpoint(): Promise<void>;
  beforeDispatch(readOnlyCheck?: () => Promise<void>): Promise<void>;
  decide(): Promise<unknown>;
  author?: ReturnType<typeof createLeseBeamAuthor>;
  verifyWorker?(id: string): void;
  recheck?(): Promise<void>;
  archive?(head: VerifiedReading, check: () => Promise<void>): Promise<void>;
  pending(write: "project" | "save" | "solve" | null): void;
};

const base = guidedBeam.input;

// Manual edits have no automation receipt. Display only the live example and
// its matching solver input, never the last frame of the automatic run.
export function currentBeamReadout(projectId: string, state: Pick<BeamEditor, "beam" | "job" | "result"> & {
  projectId: string | null; versionId: string | null;
}) {
  const { beam, job, result, versionId } = state;
  const forceN = beam?.nodes[2]?.load_y;
  const member = beam?.elements[0];
  if (!projectId || projectId !== state.projectId || !member || !Number.isFinite(forceN)) return;
  const depthMm = 2000 * member.moment_of_inertia / member.section_modulus;
  const input = { ...base, depthMm, forceN };
  if (!Number.isFinite(depthMm) || depthMm <= 0 || !matchesRectangularBeam(input, beam)) return;
  const draft = { forceN, depthMm };
  if (!versionId || job?.status !== "completed" || job.has_result === false || !job.job_id || job.project_id !== projectId ||
      job.model_version_id !== versionId) return draft;
  try {
    return { ...draft, jobId: job.job_id, ...beamMeasurements(input, result) };
  } catch { return draft; }
}

function id(raw: unknown): string {
  if (typeof raw !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(raw)) throw Error("beam:id_missing");
  return raw;
}

// Only the original editor holds the grant. A UI takeover does not cancel a
// dispatched solve or restore a saved snapshot. No writes are retried here.
export async function driveBeamEditor(r: Runner) {
  const { forceN } = r;
  if (!isGuidedLoad(forceN)) throw Error("beam:invalid_load");
  const session = r.author ?? createGuidedBeamAuthoring(r.host, r.editor, r.valid);
  const name = "Cantilever " + crypto.randomUUID().slice(0, 8);
  const snapshot = () => r.host.state() as WorkbenchScriptSnapshot;
  const guard = () => { if (!session.isCurrent()) throw Error("beam:context_changed"); };
  let readings: VerifiedReading[] = [];
  let depthMm: number = base.depthMm;
  let modelId = "", projectId = "", versionId = "";

  async function checkSaved(depth: number, version: number) {
    guard();
    const state = snapshot();
    if (projectId !== state.selectedProjectId || modelId !== state.selectedModelId ||
        versionId !== state.selectedVersionId) throw Error("beam:selection_changed");
    const { version: v } = await r.readVersion(versionId);
    guard();
    if (v?.version_id !== versionId || v.version_number !== version || v.project_id !== projectId ||
        v.model_id !== modelId || v.kind !== "beam_1d" ||
        !matchesRectangularBeam({ ...base, forceN, depthMm: depth }, v.payload as Beam1dJobInput)) {
      throw Error("beam:checkpoint_input_mismatch");
    }
    const { model: m } = await r.readModel(modelId);
    guard();
    if (m?.model_id !== modelId || m.latest_version_id !== versionId || m.project_id !== projectId ||
        m.kind !== "beam_1d") throw new SupersededBeamVersion();
  }

  async function readResult(receipt: string) {
    const jobId = id(r.editor().job?.job_id);
    const stored = await r.readJob(jobId);
    guard();
    // The solver receipt embeds a record, not ordered JSON keys. Validate
    // every dimension, then use its original ordering to compare the proof.
    const { beam, tipMm, peakStressMPa, strainEnergyJ } = JSON.parse(receipt);
    const expected = { ...base, depthMm, forceN };
    if (!beam || Object.keys(beam).length !== Object.keys(expected).length ||
        Object.entries(expected).some(([field, value]) => beam[field] !== value) ||
        stored.job?.job_id !== jobId || stored.job.has_result === false ||
        stored.job.job_id === readings[0]?.jobId ||
        beamResultReceipt(projectId, modelId, versionId, beam, stored) !== receipt) {
      throw Error("beam:checkpoint_result_mismatch");
    }
    const reading = checkedBeamReading({ tipMm, peakStressMPa }, depthMm, forceN);
    if (readings.length && (Math.abs(tipMm) > guidedBeam.tipLimit || peakStressMPa > guidedBeam.stressLimit)) {
      throw Error("beam:failed_limits");
    }
    const proof = checkedGuidedProof({ projectId, modelId, versionId, jobId, depthMm, strainEnergyJ },
      reading, depthMm, forceN, readings[0]);
    r.verifyWorker?.(stored.job.worker_id!);
    return { ...reading, ...proof, workerId: stored.job.worker_id! };
  }

  try {
    for (const [index, step] of guidedBeam.stages.entries()) {
      guard();
      await r.focus(step);
      await r.beforeDispatch();
      guard();
      r.show({ index, step, phase: "working", projectId, depthMm, forceN, readings });
      if (step === "decision") {
        const { tipMm, peakStressMPa } = readings[0];
        const reading = { tipMm, peakStressMPa };
        // The guided Hub already checked the reading and proof on the confirmed result step.
        const proposal = r.author ? { depth_mm: await r.author.prepare("resize", reading) } : await r.decide();
        guard();
        depthMm = checkedGuidedDepth(proposal, reading, forceN);
      } else {
        if (r.author && step!=="resize") await r.author.prepare(step);
        const write = step === "project" || step === "save" || step === "solve";
        if (r.author) await r.beforeDispatch(write ? r.recheck : undefined);
        // Only the preflight reads can be repeated. The actual card below is
        // single-use even when a pause or takeover races its acknowledgement.
        if (step === "resize" || (step === "save" && versionId)) {
          await r.beforeDispatch(() => checkSaved(base.depthMm, 1));
        } else if (step === "solve") {
          await r.beforeDispatch(() => checkSaved(depthMm, readings.length + 1));
        }
        guard();
        if (write) r.pending(step);
        // A rejected or lost receipt cannot prove that a dispatched write
        // didn't land. Leave the warning in place until a card is confirmed.
        const receipt = await session.commit(step, beamFields(step, name, depthMm, forceN)).catch(error => {
          // Only an explicit precondition rejection confirms that this write
          // did not append anything. A lost response is still uncertain.
          if (step === "save" && versionId && error?.statusCode === 409 &&
              error.responseMessage === "checkpoint_superseded") {
            r.pending(null);
            throw new SupersededBeamVersion();
          }
          throw error;
        });
        if (write) r.pending(null);
        guard();
        const state = snapshot();
        if (step === "project") projectId = id(state.selectedProjectId);
        if (step === "save") {
          modelId ||= id(state.selectedModelId);
          const next = id(state.selectedVersionId);
          if (next === versionId) throw Error("beam:unchanged_version");
          versionId = next;
          await checkSaved(depthMm, readings.length + 1);
        }
        if (step === "result") {
          const checked = await readResult(receipt);
          // The solve can outlive its source version. Read the head last, not
          // before awaiting the job and then reporting an obsolete success.
          await checkSaved(depthMm, readings.length + 1);
          readings = [...readings, checked];
        }
      }
      guard();
      r.show({ index, step, phase: "confirmed", projectId, depthMm, forceN, readings });
      if (index < guidedBeam.stages.length - 1) await r.checkpoint();
    }
    guard();
    if (readings.length !== 2 || session.next) throw Error("beam:incomplete");
    if (r.author && r.archive) {
      await r.archive(readings[1], () => checkSaved(depthMm,2));
      guard();
    }
    return readings;
  } finally { session.close(); }
}
