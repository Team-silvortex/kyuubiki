import { guidedBeam, isGuidedLoad } from "../../../../desktop-shared/src/beam-mission.ts";
import type { BeamEditor } from "../workbench/beam-editor";
import { driveBeamEditor, SupersededBeamVersion, type FollowProgress, type FollowStep } from "./guided-beam-run.ts";
import { isEditorStudy, mountEditorStudy, type EditorStudyState, type EditorStudyView } from "./editor-study-port.ts";

export type FollowState = EditorStudyState<FollowProgress>;

export function isBeamEditor(host: Window) {
  return isEditorStudy(host, guidedBeam.path);
}

export function mountGuidedBeam(host: Window, view: EditorStudyView<FollowProgress,BeamEditor>) {
  return mountEditorStudy(host, view, {
    ...guidedBeam,
    parse(grant) {
      if (!isGuidedLoad(grant.forceN)) throw Error("beam:invalid_load");
      return grant.forceN;
    },
    async drive(forceN, controls) {
      const { host: gui, requireActive, snapshot, send, valid } = controls;
      let progress: FollowProgress | undefined;
      async function focus(step: FollowStep) {
        requireActive();
        const invoke = async (id: string, values: Record<string, unknown>) => {
          requireActive();
          const result = await gui!.invoke(id, values) as { ok: boolean };
          requireActive();
          if (!result?.ok) throw Error("beam:navigation");
        };
        if (step === "project") {
          if (snapshot().sidebarSection !== "model") await invoke("nav/setSidebarSection", { section: "model" });
          await invoke("nav/setTabs", { modelTab: "tools", modelToolsPage: "study" });
        } else if (step === "geometry" || step === "resize") {
          await invoke("nav/setTabs", { modelTab: "tree" });
          if (step === "resize") {
            await invoke("selection/set", { elementIndex: 0 });
            view.revealInspector(false);
          }
        } else if (step === "support" || step === "load") {
          await invoke("selection/set", { nodeIndex: step === "support" ? 0 : 2 });
          view.revealInspector(false);
        } else if (step === "result") {
          await invoke("selection/set", { nodeIndex: 2 });
          view.revealInspector(true);
        }
      }
      await driveBeamEditor({
        ...controls, forceN, focus,
        show(next) {
          progress = next;
          controls.show(next);
          const row = next.readings.at(-1);
          const reading = next.step === "result" && next.phase === "confirmed" && row
            ? { tipMm: row.tipMm, peakStressMPa: row.peakStressMPa } : undefined;
          const proof = reading && row ? { projectId: row.projectId, modelId: row.modelId, versionId: row.versionId,
            jobId: row.jobId, depthMm: row.depthMm, strainEnergyJ: row.strainEnergyJ } : undefined;
          send({ type: "step", index: next.index, phase: next.phase, reading, proof });
        },
        checkpoint: () => controls.checkpoint(progress?.step === "result" ? 1650 : 950),
      }).catch(error => {
        if (error instanceof SupersededBeamVersion && valid() && progress?.projectId &&
            progress.projectId === snapshot().selectedProjectId) controls.superseded();
        throw error;
      });
    },
  });
}
