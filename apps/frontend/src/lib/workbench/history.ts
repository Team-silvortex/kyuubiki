import type {
  Beam1dJobInput,
  Frame2dJobInput,
  HeatBar1dJobInput,
  HeatPlaneQuad2dJobInput,
  HeatPlaneTriangle2dJobInput,
  ThermalBeam1dJobInput,
  ThermalBar1dJobInput,
  ThermalFrame2dJobInput,
  ThermalTruss2dJobInput,
  ThermalTruss3dJobInput,
  Spring1dJobInput,
  Spring2dJobInput,
  Spring3dJobInput,
  Torsion1dJobInput,
  Truss2dJobInput,
  Truss3dJobInput,
} from "@/lib/api";
import type { ParametricPanelConfig, ParametricTrussConfig } from "@/lib/models";
import type { AxialFormState as WorkbenchAxialFormState, PlaneStudyJobInput, StudyKind as WorkbenchStudyKind } from "@/lib/models/modeler-types";

export type { WorkbenchAxialFormState, WorkbenchStudyKind };
export type WorkbenchSidebarSection = "study" | "model" | "workflow" | "store" | "library" | "system";

export type WorkbenchSnapshot = {
  savedModelContext?: { projectId: string | null; modelId: string | null };
  studyKind: WorkbenchStudyKind;
  axialForm: WorkbenchAxialFormState;
  heatBarModel: HeatBar1dJobInput;
  heatPlaneModel: HeatPlaneTriangle2dJobInput | HeatPlaneQuad2dJobInput;
  thermalBarModel: ThermalBar1dJobInput;
  thermalBeamModel: ThermalBeam1dJobInput;
  thermalFrameModel: ThermalFrame2dJobInput;
  thermalTrussModel: ThermalTruss2dJobInput;
  trussModel: Truss2dJobInput;
  thermalTruss3dModel: ThermalTruss3dJobInput;
  truss3dModel: Truss3dJobInput;
  planeModel: PlaneStudyJobInput;
  frameModel: Frame2dJobInput;
  beamModel: Beam1dJobInput;
  torsionModel: Torsion1dJobInput;
  springModel: Spring1dJobInput;
  spring2dModel: Spring2dJobInput;
  spring3dModel: Spring3dJobInput;
  parametric: ParametricTrussConfig;
  panelParametric: ParametricPanelConfig;
  activeMaterial: string;
  loadedModelName: string;
  sidebarSection: WorkbenchSidebarSection;
  selectedNode: number | null;
  selectedElement: number | null;
  selectedTruss3dNodes?: number[];
  memberDraftNodes: number[];
};

export type HistoryEntry = {
  label: string;
  snapshot: WorkbenchSnapshot;
};

export type AssistantTransactionEntry = {
  id: string;
  summary: string;
  createdAt: string;
  snapshot: WorkbenchSnapshot;
  executedActions: string[];
};

let assistantTransactionSequence = 0;

type EditableSnapshot = Omit<WorkbenchSnapshot, "savedModelContext">;
type SnapshotSetters = {
  [K in keyof EditableSnapshot as `set${Capitalize<K>}`]: (value: Required<EditableSnapshot>[K]) => void;
};

export function buildWorkbenchSnapshot(snapshot: WorkbenchSnapshot): WorkbenchSnapshot {
  return {
    ...snapshot,
    ...(snapshot.savedModelContext ? { savedModelContext: { ...snapshot.savedModelContext } } : {}),
    ...(snapshot.selectedTruss3dNodes ? { selectedTruss3dNodes: [...snapshot.selectedTruss3dNodes] } : {}),
    memberDraftNodes: [...snapshot.memberDraftNodes],
  };
}

export function canRetainWorkbenchSnapshotBinding(
  snapshot: WorkbenchSnapshot,
  current: { projectId: string | null; modelId: string | null; studyKind: WorkbenchStudyKind },
) {
  return snapshot.savedModelContext != null && snapshot.savedModelContext.projectId === current.projectId &&
    snapshot.savedModelContext.modelId === current.modelId && snapshot.studyKind === current.studyKind;
}

export function restoreWorkbenchSnapshot(
  snapshot: WorkbenchSnapshot,
  setters: SnapshotSetters,
  onRestored?: () => void,
) {
  setters.setStudyKind(snapshot.studyKind);
  setters.setAxialForm(snapshot.axialForm);
  setters.setHeatBarModel(snapshot.heatBarModel);
  setters.setHeatPlaneModel(snapshot.heatPlaneModel);
  setters.setThermalBarModel(snapshot.thermalBarModel);
  setters.setThermalBeamModel(snapshot.thermalBeamModel);
  setters.setThermalFrameModel(snapshot.thermalFrameModel);
  setters.setThermalTrussModel(snapshot.thermalTrussModel);
  setters.setTrussModel(snapshot.trussModel);
  setters.setThermalTruss3dModel(snapshot.thermalTruss3dModel);
  setters.setTruss3dModel(snapshot.truss3dModel);
  setters.setPlaneModel(snapshot.planeModel);
  setters.setFrameModel(snapshot.frameModel);
  setters.setBeamModel(snapshot.beamModel);
  setters.setTorsionModel(snapshot.torsionModel);
  setters.setSpringModel(snapshot.springModel);
  setters.setSpring2dModel(snapshot.spring2dModel);
  setters.setSpring3dModel(snapshot.spring3dModel);
  setters.setParametric(snapshot.parametric);
  setters.setPanelParametric(snapshot.panelParametric);
  setters.setActiveMaterial(snapshot.activeMaterial);
  setters.setLoadedModelName(snapshot.loadedModelName);
  setters.setSidebarSection(snapshot.sidebarSection);
  setters.setSelectedNode(snapshot.selectedNode);
  setters.setSelectedElement(snapshot.selectedElement);
  setters.setSelectedTruss3dNodes?.((snapshot.selectedTruss3dNodes ?? []).filter((index) =>
    Number.isInteger(index) && index >= 0 && index < (snapshot.truss3dModel?.nodes.length ?? 0)));
  setters.setMemberDraftNodes(snapshot.memberDraftNodes);
  onRestored?.();
}

export function pushHistoryEntry(
  current: HistoryEntry[],
  label: string,
  snapshot: WorkbenchSnapshot,
  maxEntries = 40,
) {
  const capacity = Number.isFinite(maxEntries) ? Math.max(0, Math.floor(maxEntries)) : 40;
  if (capacity === 0) return [];
  const entry = { label, snapshot: buildWorkbenchSnapshot(snapshot) };
  if (capacity === 1) return [entry];
  return [...current.slice(-(capacity - 1)), entry];
}

export function stepHistory(
  source: HistoryEntry[],
  target: HistoryEntry[],
  currentSnapshot: WorkbenchSnapshot,
  maxEntries = 40,
) {
  const entry = source.at(-1) ?? null;
  if (!entry) {
    return {
      entry: null,
      nextSource: source,
      nextTarget: target,
    };
  }

  return {
    entry,
    nextSource: source.slice(0, -1),
    nextTarget: pushHistoryEntry(target, entry.label, currentSnapshot, maxEntries),
  };
}

export function createAssistantTransactionEntry(
  summary: string,
  executedActions: string[],
  snapshot: WorkbenchSnapshot,
): AssistantTransactionEntry {
  assistantTransactionSequence = (assistantTransactionSequence + 1) % Number.MAX_SAFE_INTEGER;
  return {
    id: `assistant-${Date.now()}-${assistantTransactionSequence.toString(36)}`,
    summary,
    createdAt: new Date().toISOString(),
    snapshot: buildWorkbenchSnapshot(snapshot),
    executedActions: [...executedActions],
  };
}
