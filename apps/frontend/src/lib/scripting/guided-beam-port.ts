import { guidedBeam, leseBeam, isGuidedLoad, type GuidedLoad } from "../../../../desktop-shared/src/beam-mission.ts";
import { requireBlankBeam } from "./beam-authoring-session.ts";
import type { BeamEditor } from "../workbench/beam-editor";
import { driveBeamEditor, SupersededBeamVersion, type FollowProgress, type FollowStep } from "./guided-beam-run.ts";
import { isEditorStudy, mountEditorStudy, type EditorStudyState, type EditorStudyView } from "./editor-study-port.ts";

export type FollowState = EditorStudyState<FollowProgress>;

export function isBeamEditor(host: Window) {
  return isEditorStudy(host, guidedBeam.path) || isEditorStudy(host, leseBeam.path);
}

export function mountGuidedBeam(host: Window, view: EditorStudyView<FollowProgress,BeamEditor> & {
  preview?(force: GuidedLoad | undefined): void;
}) {
  const scripted = isEditorStudy(host, leseBeam.path);
  return mountEditorStudy(host, view, {
    ...(scripted ? leseBeam : guidedBeam),
    scriptBindings: scripted,
    parse(grant) {
      if (!isGuidedLoad(grant.forceN)) throw Error("beam:invalid_load");
      if (grant.bindScripts !== undefined && (!scripted || grant.bindScripts !== true)) throw Error("beam:binding");
      if (scripted) view.preview?.(grant.forceN);
      return { forceN: grant.forceN, bind: grant.bindScripts === true };
    },
    async drive({forceN,bind}, controls) {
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
      if (scripted) requireBlankBeam(gui,controls.editor,valid);
      const visit = scripted ? await (await import("./beam-study-visit.ts")).openBeamVisit(controls,forceN,bind) : undefined;
      try {
        await driveBeamEditor({
        ...controls, forceN, focus, ...visit,
        show(next) {
          progress = next;
          if (next.step === "geometry" && next.phase === "confirmed") view.preview?.(undefined);
          controls.show(next);
          const row = next.readings.at(-1);
          const reading = next.step === "result" && next.phase === "confirmed" && row
            ? { tipMm: row.tipMm, peakStressMPa: row.peakStressMPa } : undefined;
          const proof = reading && row ? { projectId: row.projectId, modelId: row.modelId, versionId: row.versionId,
            jobId: row.jobId, depthMm: row.depthMm, strainEnergyJ: row.strainEnergyJ } : undefined;
          send({ type: "step", index: next.index, phase: next.phase, reading, proof,
            ...(scripted && proof ? { workerId:row?.workerId } : {}) });
        },
        checkpoint: () => controls.checkpoint(progress?.step === "result" ? 1650 : 950),
        });
      } catch (error) {
        if (error instanceof SupersededBeamVersion && valid() && progress?.projectId &&
            progress.projectId === snapshot().selectedProjectId) controls.superseded();
        throw error;
      } finally { visit?.close(); }
    },
  });
}
