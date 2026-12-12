import { editSelectionSets, findSet, resolveSelectionSet, selectionSets, targetByIds,
  type SelectionSet, type SetEdit, type SetKind, type SetMesh } from "@/lib/workbench/selection-sets";
import type { useWorkbenchWorkspaceState } from "./workbench-workspace-state";
import { isSpatialStudy } from "./workbench-admin-context";
import type { ViewTarget } from "./model/workbench-model-inspection";

export type SelectionWorkspace = Pick<ReturnType<typeof useWorkbenchWorkspaceState>,
  "studyKind" | "selectedProjectId" | "selectedModelId" | "selectedVersionId" |
  "selectedElement" | "selectedNode" | "selectedTruss3dNodes" | "hierarchyRange" |
  "setMemberDraftNodes" | "setFocusedFrameElement" | "setFocusedPlaneElement" | "setSelectedTruss3dNodes" |
  "setSelectedNode" | "setSelectedElement" | "setHierarchyRange">;

export function currentTarget(workspace: SelectionWorkspace): ViewTarget | null {
  const { hierarchyRange, selectedNode, selectedElement, selectedTruss3dNodes } = workspace;
  return hierarchyRange ?? (isSpatialStudy(workspace.studyKind) && selectedTruss3dNodes.length > 1
    ? { kind: "node", indices: selectedTruss3dNodes }
    : selectedNode !== null ? { kind: "node", indices: [selectedNode] }
    : selectedElement !== null ? { kind: "member", indices: [selectedElement] } : null);
}

// Direct selection never executes a topology gesture, even for a two-node set.
export function chooseObjects(workspace: SelectionWorkspace, kind: SetKind, indices: number[]) {
  const single = indices.length === 1 ? indices[0] : null;
  const spatialNodes = isSpatialStudy(workspace.studyKind) && kind === "node";
  workspace.setMemberDraftNodes([]);
  workspace.setFocusedFrameElement(null);
  workspace.setFocusedPlaneElement(null);
  workspace.setSelectedTruss3dNodes(spatialNodes ? indices : []);
  workspace.setSelectedNode(spatialNodes ? indices[0] ?? null : kind === "node" ? single : null);
  workspace.setSelectedElement(kind === "member" ? single : null);
  if (indices.length > 1 && !spatialNodes) {
    workspace.setHierarchyRange({ kind, indices, selected: new Set(indices) });
  }
}

const revisions = new WeakMap<object, number>();
let revision = 0;
function scope(mesh: SetMesh, workspace: SelectionWorkspace) {
  if (!revisions.has(mesh)) revisions.set(mesh, ++revision);
  return JSON.stringify([workspace.selectedProjectId, workspace.selectedModelId, workspace.selectedVersionId,
    workspace.studyKind, revisions.get(mesh)]);
}

function summary(set: SelectionSet) {
  return { name: set.name, kind: set.kind, count: set.ids.length, missing: set.missing };
}

export function createSelectionController<T extends SetMesh>(
  mesh: T, workspace: SelectionWorkspace, commit: (next: T, kind: SetKind) => boolean,
) {
  const entries = selectionSets(mesh);
  const target = currentTarget(workspace);
  const token = scope(mesh, workspace);
  function edit(change: SetEdit) {
    const next = editSelectionSets(mesh, change);
    if (next === mesh) return false;
    const kind = "target" in change ? change.target.kind : findSet(mesh, change.name).kind;
    if (!commit(next, kind)) throw new Error("selection_set:stale_model");
    return true;
  }
  function recall(name: string) {
    const resolved = resolveSelectionSet(mesh, name);
    chooseObjects(workspace, resolved.kind, resolved.indices);
    return resolved;
  }
  function inspect(name: string) {
    const set = findSet(mesh, name);
    const rows = set.kind === "node" ? mesh.nodes : mesh.elements;
    const selected = !set.missing && target?.kind === set.kind && target.indices.length === set.ids.length &&
      target.indices.every((index, i) => rows[index]?.id === set.ids[i]);
    return { ...summary(set), selected, token };
  }
  function invoke(action: string, payload: Record<string, unknown>) {
    if (payload.token !== undefined && token !== payload.token) throw new Error("selection_set:stale_model");
    const name = payload.name as string;
    switch (action) {
      case "selection/listSets": return { sets: entries.map(summary), token };
      case "selection/inspectSet": return inspect(name);
      case "selection/recallSet":
        recall(name);
        return { ...summary(findSet(mesh, name)), token };
      case "selection/saveSet": {
        if (payload.replace !== undefined && typeof payload.replace !== "boolean") throw new Error("selection_set:invalid_replace");
        const choice = payload.kind !== undefined || payload.ids !== undefined
          ? targetByIds(mesh, payload.kind as SetKind, payload.ids as string[]) : target;
        if (!choice) throw new Error("selection_set:empty");
        return { changed: edit({ op: payload.replace ? "replace" : "create", name, target: choice }),
          kind: choice.kind, count: choice.indices.length };
      }
      case "selection/renameSet": return { changed: edit({ op: "rename", name, nextName: payload.nextName as string }) };
      case "selection/deleteSet": return { changed: edit({ op: "delete", name }) };
      default: throw new Error("selection_set:unknown_action");
    }
  }
  return { entries, token, edit, recall, invoke,
    selectMembers: (indices: number[]) => chooseObjects(workspace, "member", indices) };
}

export type SelectionController = ReturnType<typeof createSelectionController>;
