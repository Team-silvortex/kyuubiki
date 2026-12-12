"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { isSpatialStudy } from "../workbench-admin-context";
import type { StudyKind } from "../workbench-types";

import type { MeshEdits } from "../workbench-mesh-edits";
import { chooseObjects, currentTarget, type SelectionController } from "../workbench-selection-sets";
import type { ModelRecord } from "@/lib/api/project-types";
import { getModelBatchCopy } from "./workbench-model-batch-copy";
import { hierarchyCopy } from "./hierarchy-copy";
import type { HierarchyRange, ObjectKind } from "./hierarchy-selection";
import type { useWorkbenchWorkspaceState } from "../workbench-workspace-state";

export type NodePage = "geometry" | "load" | "support";
type Destination = NodePage | "material" | "section";
type Selection =
  | { kind: "none" }
  | { kind: "multiple"; count: number; entity: ObjectKind }
  | { kind: "node" | "member"; id: string; index: number };

type SelectionSource = {
  studyKind: StudyKind;
  selectedTruss3dNodes: number[];
  selectedNode: number | null;
  selectedElement: number | null;
  selectedNodeData: { id: string } | null;
  selectedElementData: { id: string } | null;
  selectedTruss3dNodeData: { id: string } | null;
  selectedTruss3dElementData: { id: string } | null;
  selectedFrameNodeData: { id: string } | null;
  selectedFrameElementData: { id: string } | null;
};

function resolveSelection(source: SelectionSource): Selection {
  const { studyKind, selectedNode, selectedElement, selectedTruss3dNodes } = source;
  const space = isSpatialStudy(studyKind);
  if ((studyKind === "beam_1d" || studyKind === "thermal_beam_1d") &&
      selectedElement !== null && selectedNode === null && source.selectedFrameElementData) {
    return { kind: "member", id: source.selectedFrameElementData.id, index: selectedElement };
  }
  const frame = studyKind === "frame_2d" || studyKind === "thermal_frame_2d";
  if (!space && !frame && studyKind !== "truss_2d" && studyKind !== "thermal_truss_2d") return { kind: "none" };
  if (space && selectedTruss3dNodes.length > 1) return { kind: "multiple", entity: "node", count: selectedTruss3dNodes.length };
  const node = space ? source.selectedTruss3dNodeData : frame ? source.selectedFrameNodeData : source.selectedNodeData;
  const member = space ? source.selectedTruss3dElementData : frame ? source.selectedFrameElementData : source.selectedElementData;
  // A new branch selects both endpoints' member and its tip. Edit only the tip.
  if (selectedNode !== null && node) return { kind: "node", id: node.id, index: selectedNode };
  if (selectedElement !== null && member && studyKind !== "spring_3d") return { kind: "member", id: member.id, index: selectedElement };
  return { kind: "none" };
}

export type ViewTarget = { kind: ObjectKind; indices: number[] };
export type ViewCommand = { study: string; scope: string; target: ViewTarget | null };
const RangeContext = createContext<HierarchyRange | null>(null);
const FrameContext = createContext<ViewCommand | null>(null);
export const useHierarchyRange = () => useContext(RangeContext);
export const useFrameCommand = () => useContext(FrameContext);

type Navigation = {
  copy: ReturnType<typeof hierarchyCopy>;
  target: ViewTarget | null;
  sets: SelectionController | undefined;
  cases: NonNullable<MeshEdits>["cases"];
  canBatch: boolean;
  applyMaterial: (id: string, mode: "all" | "selected") => void;
  section: NonNullable<MeshEdits>["section"];
  projectModels: ModelRecord[] | undefined;
  projectId: string | null;
  modelId: string | null;
  geometryBatch: NonNullable<MeshEdits>["batch"];
  language: string;
  notify: (message: string) => void;
  materialBatch: {
    apply: (id: string) => void;
    label: string;
    selection: HierarchyRange;
    library: string;
    openLibrary: () => void;
  } | null;
  choose: (kind: ObjectKind, indices: number[]) => void;
  frame: (target: ViewTarget | null) => void;
  selection: Selection;
  key: string;
  request: Destination | null;
  inspect: (field: Destination) => void;
  finish: () => void;
  openStudio: () => void;
};

const Context = createContext<Navigation | null>(null);
export function useModelInspection() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing Workbench model inspection context");
  return value;
}

export function ModelInspectionProvider({ source, workspace, language, meshEdits, materialsLabel, reveal, openTool, children }: {
  source: SelectionSource;
  meshEdits: MeshEdits;
  workspace: ReturnType<typeof useWorkbenchWorkspaceState>;
  language: string;
  reveal: () => void;
  materialsLabel: string;
  openTool: (page: "studio" | "materials") => void;
  children: ReactNode;
}) {
  const [command, setCommand] = useState<ViewCommand | null>(null);
  const scope = JSON.stringify([source.studyKind, workspace.selectedProjectId, workspace.selectedModelId, workspace.selectedVersionId]);
  if (command && command.scope !== scope) setCommand(null);
  const range = workspace.hierarchyRange;
  const projectModels = workspace.projects.find(item => item.project_id === workspace.selectedProjectId)?.models;
  // A study switch may keep the previous model selected in the library.
  const active = projectModels?.find(model => model.model_id === workspace.selectedModelId && model.kind === source.studyKind);
  const selection: Selection = range
    ? { kind: "multiple", count: range.indices.length, entity: range.kind }
    : resolveSelection(source);
  const target = currentTarget(workspace);

  function choose(kind: ObjectKind, indices: number[]) {
    chooseObjects(workspace, kind, indices);
  }
  const members = meshEdits?.members;
  const materialBatch = members && meshEdits ? {
    selection: members,
    label: getModelBatchCopy(language).apply,
    library: materialsLabel,
    openLibrary: () => openTool("materials"),
    apply(id: string) {
      const changed = meshEdits.apply(id, "selected");
      const copy = getModelBatchCopy(language);
      workspace.setMessage(changed ? `${copy.apply} · ${id} × ${members.indices.length}` : copy.unchanged);
    },
  } : null;
  const key = [scope, selection.kind, "index" in selection ? selection.index : "", "id" in selection ? selection.id : ""].join(":");
  const [intent, setIntent] = useState<{ key: string; field: Destination } | null>(null);
  // A dock can still be loading when the user requests a field. Never replay it on another selection.
  if (intent && intent.key !== key) setIntent(null);
  return <RangeContext.Provider value={range}><FrameContext.Provider value={command}>
    <Context.Provider value={{
    copy: hierarchyCopy(language), target, choose, materialBatch, sets: meshEdits?.sets, cases: meshEdits?.cases,
    section: target?.kind === "member" ? meshEdits?.section ?? null : null,
    projectModels, projectId: workspace.selectedProjectId, modelId: active?.model_id ?? null,
    geometryBatch: meshEdits?.batch ?? null, language, notify: workspace.setMessage,
    applyMaterial(id, mode) {
      if (mode === "selected" && materialBatch) materialBatch.apply(id);
      else meshEdits?.apply(id, mode);
    },
    canBatch: target?.kind === "node" && ["truss_2d", "frame_2d", "truss_3d"].includes(source.studyKind),
    frame(next) { setCommand({ scope, study: source.studyKind, target: next }); },
    selection, key, request: intent?.key === key ? intent.field : null,
    inspect(field) { setIntent({ key, field }); reveal(); },
    finish() { setIntent(null); },
    openStudio: () => openTool("studio"),
    }}>{children}</Context.Provider>
  </FrameContext.Provider></RangeContext.Provider>;
}
