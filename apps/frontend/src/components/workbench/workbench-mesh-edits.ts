import type { Dispatch, SetStateAction } from "react";
import { applyMeshProperties, type MeshPatch, type MeshTarget, type PropertyMesh } from "@/lib/workbench/mesh-property-commands";
import { applyMaterialToModel, type MaterialModel } from "@/lib/workbench/material-commands";
import type { MemberFamily, SectionMesh } from "@/lib/workbench/section-profiles";
import { editSection, type SectionEdit } from "@/lib/workbench/section-library";
import type { SetMesh } from "@/lib/workbench/selection-sets";
import { createSelectionController, type SelectionWorkspace } from "./workbench-selection-sets";
import type { useWorkbenchWorkspaceState } from "./workbench-workspace-state";

const materialModels = {
  truss_2d: "trussModel", thermal_truss_2d: "thermalTrussModel",
  truss_3d: "truss3dModel", thermal_truss_3d: "thermalTruss3dModel",
  frame_2d: "frameModel", thermal_frame_2d: "thermalFrameModel",
  plane_triangle_2d: "planeModel", plane_quad_2d: "planeModel",
} as const;

export function materialModelKey(study: string) {
  return Object.hasOwn(materialModels, study) ? materialModels[study as keyof typeof materialModels] : null;
}

type Workspace = SelectionWorkspace & Pick<ReturnType<typeof useWorkbenchWorkspaceState>,
  | "trussModel" | "setTrussModel" | "thermalTrussModel" | "setThermalTrussModel"
  | "truss3dModel" | "setTruss3dModel" | "thermalTruss3dModel" | "setThermalTruss3dModel"
  | "frameModel" | "setFrameModel" | "thermalFrameModel" | "setThermalFrameModel"
  | "beamModel" | "setBeamModel" | "thermalBeamModel" | "setThermalBeamModel"
  | "planeModel" | "setPlaneModel">;

// Both the material library and the inspector edit the authoring mesh, never a
// sorted result table or the subset of geometry currently drawn by the viewport.
export function createMeshEdits(workspace: Workspace, beforeEdit: (kind: MeshTarget["kind"], metadataOnly: boolean) => void) {
  const range = workspace.hierarchyRange;
  const members = range?.kind === "member" ? range : null;
  const selection = range ? members?.selected ?? null : workspace.selectedElement;
  const spatial = workspace.studyKind === "truss_3d" || workspace.studyKind === "thermal_truss_3d";
  const target: MeshTarget | null = range ?? (spatial && workspace.selectedTruss3dNodes.length > 1
    ? { kind: "node", indices: workspace.selectedTruss3dNodes } : null);

  function commands<T extends SectionMesh & SetMesh>(model: T, setModel: Dispatch<SetStateAction<T>>, family: MemberFamily | null) {
    let committed = false;
    function commit(next: T, kind: MeshTarget["kind"], metadataOnly = false) {
      if (committed || next === model) return false;
      committed = true;
      beforeEdit(kind, metadataOnly);
      // The functional path also preserves declared panel-edge conditions.
      setModel(current => current === model ? next : current);
      return true;
    }
    const identity = members?.indices ?? (typeof selection === "number" ? selection : null);
    const indices = typeof identity === "number" ? [identity] : identity ?? [];
    const section = family && identity !== null && indices.length > 0 && target?.kind !== "node" ? {
      family, model, identity,
      count: indices.length,
      sample: indices.slice(0, 3).map(i => model.elements[i]?.id ?? "#" + i).join(", ") + (indices.length > 3 ? " …" : ""),
      edit(change: SectionEdit) {
        return commit(editSection(model, indices, family, change), "member");
      },
    } : null;
    const sets = createSelectionController(model, workspace, (next, kind) => commit(next, kind, true));
    return { commit, section, sets };
  }

  function bind<T extends MaterialModel & PropertyMesh>(
    model: T, setModel: Dispatch<SetStateAction<T>>, family: MemberFamily | null,
  ) {
    const { commit, section, sets } = commands(model, setModel, family);
    const rows = target?.kind === "node" ? model.nodes : model.elements;
    return {
      members, section, sets,
      batch: target ? {
        model, target,
        sample: target.indices.slice(0, 3).map(i => rows[i]?.id ?? "#" + i).join(", ") +
          (target.indices.length > 3 ? " …" : ""),
        edit(patch: MeshPatch, translate: boolean) {
          return commit(applyMeshProperties(model, target, patch, translate), target.kind);
        },
      } : null,
      apply(materialId: string, mode: "selected" | "all") {
        return commit(applyMaterialToModel(model, materialId, mode, selection), "member");
      },
    };
  }

  if (workspace.studyKind === "beam_1d" || workspace.studyKind === "thermal_beam_1d") {
    const { section, sets } = workspace.studyKind === "beam_1d"
      ? commands(workspace.beamModel, workspace.setBeamModel, "beam")
      : commands(workspace.thermalBeamModel, workspace.setThermalBeamModel, "thermalBeam");
    return { section, sets, members: null, batch: null, apply: () => false };
  }
  switch (materialModelKey(workspace.studyKind)) {
    case "trussModel": return bind(workspace.trussModel, workspace.setTrussModel, "truss");
    case "thermalTrussModel": return bind(workspace.thermalTrussModel, workspace.setThermalTrussModel, "truss");
    case "truss3dModel": return bind(workspace.truss3dModel, workspace.setTruss3dModel, "truss");
    case "thermalTruss3dModel": return bind(workspace.thermalTruss3dModel, workspace.setThermalTruss3dModel, "truss");
    case "frameModel": return bind(workspace.frameModel, workspace.setFrameModel, "frame");
    case "thermalFrameModel": return bind(workspace.thermalFrameModel, workspace.setThermalFrameModel, "thermalFrame");
    case "planeModel": return bind(workspace.planeModel, workspace.setPlaneModel, null);
    default: return null;
  }
}

export type MeshEdits = (NonNullable<ReturnType<typeof createMeshEdits>> & {
  cases?: import("./workbench-load-cases").LoadCaseController;
}) | null;
