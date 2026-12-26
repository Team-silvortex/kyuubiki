import { flushSync } from "react-dom";
import type { WorkbenchWorkspaceState } from "./workbench-workspace-state";
import { applyImportedWorkbenchModel } from "./workbench-model-load";
import type { HarnessEditor } from "@/lib/scripting/harness-editor-session";
import { defaultAxial } from "./workbench-defaults";

// Private to a mounted study view. This is not a script action or a window API.
export function bindHarnessEditor(workspace:WorkbenchWorkspaceState, record:()=>void): HarnessEditor {
  return {
    context:workspace.projectContext,
    history:workspace.undoStack,
    pristine:workspace.axialForm===defaultAxial && !workspace.undoStack.length && !workspace.redoStack.length,
    result:workspace.result,
    job:workspace.job,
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
    importModel(parsed) {
      // Identical import effects to the file picker. Publish the committed
      // editor before the caller verifies it or dispatches a save.
      flushSync(()=>{
        record();
        workspace.resetActiveResult();
        applyImportedWorkbenchModel(parsed,workspace);
        workspace.setSidebarSection("model");
        workspace.setSelectedElement(null);
        workspace.setSelectedNode(null);
      });
    },
  };
}
