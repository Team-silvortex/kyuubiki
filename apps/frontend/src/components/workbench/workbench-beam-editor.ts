import type { BeamRestartIO } from "@/lib/workbench/beam-editor";
import type { WorkbenchWorkspaceState } from "./workbench-workspace-state";
import { isBeam1dResult } from "./workbench-result-helpers";

type BeamWorkspace = Pick<WorkbenchWorkspaceState,
  "studyKind" | "trussModel" | "beamModel" | "undoStack" | "result" | "job" |
  "projectContext" | "resetActiveResult" | "replaceActiveResult" | "setLoadedModelName"
>;

export function bindWorkbenchBeamEditor(workspace: BeamWorkspace, reads: Omit<BeamRestartIO, "showResult">) {
  const restart: BeamRestartIO = {
    ...reads,
    showResult(job, result, modelName) {
      if (!isBeam1dResult(result)) throw new Error("beam:checkpoint_result_mismatch");
      workspace.setLoadedModelName(modelName);
      workspace.replaceActiveResult(job, result);
    },
  };

  return {
    editor: {
      truss: workspace.studyKind === "truss_2d" ? workspace.trussModel : undefined,
      beam: workspace.studyKind === "beam_1d" ? workspace.beamModel : undefined,
      history: workspace.undoStack, job: workspace.job, result: workspace.result, restart,
    },
    invalidateSelection(reason: "uncertain" | "superseded") {
      workspace.projectContext.begin();
      // A superseded solve can be unpinned. An unconfirmed write still needs reconciliation.
      if (reason === "superseded") workspace.resetActiveResult();
    },
  };
}
