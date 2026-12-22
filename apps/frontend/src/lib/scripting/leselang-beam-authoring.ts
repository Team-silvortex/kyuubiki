import type { BeamEditor } from "../workbench/beam-editor";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { createBeamSession, type BeamAuthoringHost } from "./beam-authoring-session.ts";
import { beamCheckpointSource, reopenBeamCheckpoint } from "./leselang-beam-checkpoint.ts";

// An explicit, single-project grant for a blank Workbench, never an action dispatcher.
// Only local draft fields are retryable. Once committed, reconcile rather than replay.
export function createBeamAuthoring(host: BeamAuthoringHost, editor: () => BeamEditor, ownsTarget: () => boolean) {
  return createBeamSession(host, editor, ownsTarget, { kind: "script", archive: beamCheckpointSource });
}

export async function resumeBeamAuthoring(host: BeamAuthoringHost, editor: () => BeamEditor, ownsTarget: () => boolean,
  source: string, approvedDigest: string) {
  if (host.surface !== "workbench") throw Error("beam:wrong_surface");
  const restored = await reopenBeamCheckpoint(source, approvedDigest,
    () => host.state() as WorkbenchScriptSnapshot, editor, ownsTarget);
  return createBeamSession(host, editor, ownsTarget,
    { kind: "script", archive: beamCheckpointSource, restored }).handoff();
}
