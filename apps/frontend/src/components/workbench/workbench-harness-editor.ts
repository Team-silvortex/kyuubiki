import { flushSync } from "react-dom";
import type { WorkbenchWorkspaceState } from "./workbench-workspace-state";
import { applyImportedWorkbenchModel } from "./workbench-model-load";
import type { HarnessEditor } from "@/lib/scripting/harness-editor-session";
import { defaultAxial } from "./workbench-defaults";
import type { useWorkbenchShellState } from "./workbench-shell-state";
import { formatJobMessage } from "./workbench-result-helpers";

type StudyShell = Pick<ReturnType<typeof useWorkbenchShellState>,
  "t" | "setTruss3dViewPreset" | "setTruss3dResetRequestVersion">;

// Private to a mounted study view. This is not a script action or a window API.
export function bindHarnessEditor(workspace:WorkbenchWorkspaceState, record:()=>void, shell:StudyShell): HarnessEditor {
  const copy=shell.t;
  return {
    context:workspace.projectContext,
    history:workspace.undoStack,
    pristine:workspace.axialForm===defaultAxial && !workspace.undoStack.length && !workspace.redoStack.length,
    result:workspace.result,
    job:workspace.job,
    resetActiveResult:workspace.resetActiveResult,
    mesh() {
      const models:Record<string,unknown> = {
        beam_1d:workspace.beamModel, thermal_beam_1d:workspace.thermalBeamModel,
        heat_bar_1d:workspace.heatBarModel, thermal_bar_1d:workspace.thermalBarModel,
        truss_2d:workspace.trussModel, truss_3d:workspace.truss3dModel,
        thermal_truss_2d:workspace.thermalTrussModel, thermal_truss_3d:workspace.thermalTruss3dModel,
        spring_1d:workspace.springModel, spring_2d:workspace.spring2dModel, spring_3d:workspace.spring3dModel,
        torsion_1d:workspace.torsionModel,
      };
      return models[workspace.studyKind];
    },
    importModel(parsed,saved) {
      // Identical import effects to the file picker. Publish the committed
      // editor before the caller verifies it or dispatches a save.
      flushSync(()=>{
        record();
        applyImportedWorkbenchModel(parsed,workspace);
        if (saved) {
          workspace.setSelectedModelId(saved.version.model_id);
          workspace.setSelectedVersionId(saved.version.version_id);
          workspace.setModelVersions([saved.version]);
          workspace.replaceActiveResult(saved.job,saved.result);
          workspace.setMessage(formatJobMessage(saved.job,copy.versionLoaded,copy), "study");
        } else workspace.resetActiveResult();
        workspace.setSidebarSection("model");
        // A focus and projection belong to the inspected trial, not to the
        // next draft or an earlier result being handed back to the operator.
        if (parsed.kind==="truss_3d") {
          shell.setTruss3dViewPreset("iso");
          shell.setTruss3dResetRequestVersion(n=>n+1);
        }
        workspace.setSelectedTruss3dNodes([]);
        workspace.setSelectedElement(null);
        workspace.setSelectedNode(null);
      });
    },
  };
}
