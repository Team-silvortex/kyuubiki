import type { JobEnvelope, JobState } from "../api/fem-shared";
import type { Beam1dJobInput } from "../api/fem-1d";
import type { ModelEnvelope, ModelVersionRecord } from "../api/project-types";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { beamMeasurements, matchesRectangularBeam, type RectangularBeam } from "../models/beam-authoring.ts";

export type BeamRestartIO = {
  fetchModel(id: string): Promise<ModelEnvelope>;
  fetchJob(id: string): Promise<JobEnvelope>;
  openVersion(id: string, validate: (v: ModelVersionRecord) => void, scope: {
    isCurrent(): boolean; ownsFeedback(): boolean; onApplied(): void;
  }): Promise<{ ok: boolean }>;
  showResult(job: JobState, result: unknown, modelName: string): void;
};
export type BeamEditor = {
  beam?: Beam1dJobInput; job: JobState | null; result: unknown; history: readonly unknown[];
  restart?: BeamRestartIO;
};

type Checkpoint = {
  projectId: string; modelId: string; versionId: string; jobId: string;
  beam: RectangularBeam; workerId: string; step: string; status: string;
};

const header = "// Kyuubiki beam checkpoint v1 | Lese 0.5.0 | read-only";
const missionPrefix = "// Original mission: ";
const prefix = "// Prefix SHA-256: ";
const equalLine = "      body: choose(when: eq(left: actual, right: ";
const hex = /^[a-f0-9]{64}$/;

export function beamCheckpointSource(mission: string, chain: string, receipt: string) {
  if (typeof mission !== "string" || !mission.trim() || mission.length > 2048 ||
      /[\u0000-\u001f\u007f\u2028\u2029]/.test(mission) || !hex.test(chain)) throw Error("beam:checkpoint_header");
  return [
    header,
    missionPrefix + mission,
    "// Already committed: project -> section -> geometry -> support -> load -> save -> solve -> result. Never repeat these steps.",
    prefix + chain,
    "// Host checks this archive against the live job. Author only the current card, not this check.",
    'fn main() = bind(source: gui.find(name: "receipt"),',
    "  body: bind(snapshot: gui.observe(target: source),",
    '    body: bind(actual: field(value: snapshot, name: "value"),',
    equalLine + JSON.stringify(receipt) + "),",
    '        then: actual, otherwise: "mismatch"))))',
    "",
  ].join("\n");
}

// Treat the file as data, not authority. Only the canonical, read-only v1
// predicate may be exposed to Lese, after checking the separately pinned digest.
async function decode(source: string, approvedDigest: string) {
  if (typeof source !== "string" || source.length > 8192 || !hex.test(approvedDigest)) throw Error("beam:checkpoint_invalid");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  if (actual !== approvedDigest) throw Error("beam:checkpoint_changed");
  try {
    const lines = source.split("\n");
    const text: string = JSON.parse(lines[8].slice(equalLine.length, -2));
    const row: Checkpoint = JSON.parse(text);
    const canonical = beamCheckpointSource(lines[1].slice(missionPrefix.length), lines[3].slice(prefix.length), text);
    const ids = [row.projectId, row.modelId, row.versionId, row.jobId];
    const b = row.beam;
    if (canonical !== source || typeof text !== "string" || row.step !== "result" || row.status !== "completed" ||
        !ids.every(id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id)) ||
        typeof row.workerId !== "string" || !row.workerId.trim() ||
        ![b.spanMm, b.widthMm, b.depthMm, b.modulusGPa].every(x => Number.isFinite(x) && x > 0) ||
        !Number.isFinite(b.forceN) || !b.forceN || (b.clamp !== "left" && b.clamp !== "right")) throw Error();
    return { row, text };
  } catch { throw Error("beam:checkpoint_invalid"); }
}

export function beamResultReceipt(projectId: string, modelId: string, versionId: string,
  beam: RectangularBeam, { job, result }: JobEnvelope) {
  if (!job || !job.job_id || !job.worker_id || job.status !== "completed" ||
      job.project_id !== projectId || job.model_version_id !== versionId) throw Error("beam:job_version_mismatch");
  return JSON.stringify({ step: "result", status: "completed", projectId, modelId, versionId,
    beam, jobId: job.job_id, workerId: job.worker_id, ...beamMeasurements(beam, result) });
}

export async function reopenBeamCheckpoint(
  source: string, approvedDigest: string, state: () => WorkbenchScriptSnapshot,
  editor: () => BeamEditor, owns: () => boolean,
) {
  const initial = editor(), io = initial.restart, original = state();
  const idle = () => {
    const s = state(), e = editor();
    return owns() && s.frontendRuntimeMode === "orchestrated_gui" && s.projectCatalogLoaded &&
      !s.projectCatalogReadFailed && s.selectedProjectId === original.selectedProjectId &&
      !s.selectedModelId && !s.selectedVersionId && s.studyKind === original.studyKind &&
      e.history === initial.history && !e.history.length && !e.beam && !e.job && !e.result;
  };
  if (!io || !idle()) throw Error("beam:clean_editor_required");
  const { row, text } = await decode(source, approvedDigest);
  const { projectId, modelId, versionId, jobId, beam } = row;
  if (!idle() || original.selectedProjectId !== projectId) throw Error("beam:wrong_project");

  async function checkHead(expected: string) {
    if (!owns()) throw Error("beam:context_changed");
    const { model } = await io!.fetchModel(modelId);
    if (!owns() || model?.model_id !== modelId || model.project_id !== projectId ||
        model.kind !== "beam_1d" || model.latest_version_id !== expected) throw Error("beam:checkpoint_superseded");
    return model;
  }
  const model = await checkHead(versionId);
  if (!idle()) throw Error("beam:context_changed");
  const saved = await io.fetchJob(jobId);
  if (!idle()) throw Error("beam:context_changed");
  if (!model.name?.trim() || saved.job?.job_id !== jobId ||
      beamResultReceipt(projectId, modelId, versionId, beam, saved) !== text) throw Error("beam:checkpoint_result_mismatch");

  // Use the library's version loader (history navigation detaches the model).
  // Publish the original result only after the editor really loaded that version.
  let applied = false, checked = false;
  const scope = {
    isCurrent: () => applied ? owns() : !!idle(),
    ownsFeedback: () => applied ? owns() : !!idle(),
    onApplied: () => { applied = true; },
  };
  const opened = await io.openVersion(versionId, v => {
    if (!idle() || v?.project_id !== projectId || v.model_id !== modelId || v.version_id !== versionId ||
        v.kind !== "beam_1d" || v.version_number !== 1 ||
        !matchesRectangularBeam(beam, v.payload as Beam1dJobInput)) throw Error("beam:checkpoint_input_mismatch");
    checked = true;
  }, scope);
  if (!opened.ok || !checked || !applied) throw Error("beam:version_not_opened");

  async function published(ready: () => boolean) {
    const deadline = performance.now() + 3000;
    while (owns()) {
      if (ready()) return;
      if (performance.now() >= deadline) break;
      await new Promise(resolve => setTimeout(resolve, 12));
    }
    throw Error("beam:context_changed");
  }
  const loaded = () => {
    const s = state();
    return owns() && s.frontendRuntimeMode === "orchestrated_gui" && s.studyKind === "beam_1d" &&
      s.selectedProjectId === projectId && s.selectedModelId === modelId && s.selectedVersionId === versionId &&
      matchesRectangularBeam(beam, editor().beam);
  };
  await published(loaded);
  const loadedEditor = editor();
  const unchanged = () => loaded() && editor().beam === loadedEditor.beam && editor().history === loadedEditor.history;
  await checkHead(versionId);
  if (!unchanged() || editor().job || editor().result) throw Error("beam:context_changed");
  io.showResult(saved.job, saved.result, model.name);
  await published(() => unchanged() && state().loadedModelName === model.name &&
    editor().job?.job_id === jobId && !!editor().result);
  return { name: model.name, beam, text, checkHead };
}
