"use client";

import { compatiblePlaneField } from "./workbench-result-field-priority";
import { rangeAfterMeshEdit, type HierarchyRange } from "./model/hierarchy-selection";
import { materialModelKey } from "./model/material-model-key";
import { useEffect, useLayoutEffect, useRef, useState, type SetStateAction } from "react";
import { useWorkbenchStudyInputs, type WorkbenchStudyInputs } from "./workbench-study-inputs";
import { useWorkbenchProjectState } from "./workbench-project-state";
import { useWorkbenchResultState } from "./workbench-result-state";
import { createWorkbenchFeedback, withWorkbenchFeedbackInvalidation } from "./workbench-feedback";
import type { WorkbenchAlertItem } from "./workbench-alert-state";
import type { WorkbenchNoticeItem } from "@/components/workbench/workbench-notice-state";
import type { PlaneResultField } from "./workbench-defaults";
import type { ViewportRenderStrategy } from "@/components/workbench/workbench-render-diagnostics";
import {
  type BeamResultField,
  type FrameResultField,
  type LibraryPanelTab,
  type ModelPanelTab,
  type ModelToolsPage,
  type SidebarSection,
  type StudyKind,
  type StudyPanelTab,
  type SystemDataTab,
  type SystemPanelTab,
} from "@/components/workbench/workbench-types";
import type { HistoryEntry } from "@/lib/workbench/history";

function useWorkspaceSelection(inputs: WorkbenchStudyInputs, project: ReturnType<typeof useWorkbenchProjectState>) {
  const {
    studyKind, trussModel, frameModel, truss3dModel, thermalTrussModel, thermalFrameModel, thermalTruss3dModel,
    planeModel, axialForm, heatPlaneModel, beamModel, thermalBeamModel, thermalBarModel, heatBarModel,
    springModel, spring2dModel, spring3dModel, torsionModel,
  } = inputs;
  const { selectedProjectId, selectedModelId, selectedVersionId } = project;
  const [draggingNode, setDraggingNode] = useState<number | null>(null);
  const [truss3dLinkMode, setTruss3dLinkMode] = useState(false);
  const [selectedTruss3dNodes, setSelectedTruss3dNodes] = useState<number[]>([]);
  const [selectedNode, setNode] = useState<number | null>(null);
  const [selectedElement, setElement] = useState<number | null>(null);
  const [hierarchyRange, setHierarchyRange] = useState<HierarchyRange | null>(null);
  // Single picks from the viewport, scripts and history supersede a tree range, even on re-pick.
  const [setSelectedNode] = useState(() => (value: SetStateAction<number | null>) => {
    setHierarchyRange(null);
    setNode(value);
  });
  const [setSelectedElement] = useState(() => (value: SetStateAction<number | null>) => {
    setHierarchyRange(null);
    setElement(value);
  });
  const materialKey = materialModelKey(studyKind);
  const mesh = materialKey ? {
    trussModel, frameModel, truss3dModel, thermalTrussModel, thermalFrameModel, thermalTruss3dModel, planeModel,
  }[materialKey] : studyKind === "beam_1d" ? beamModel : studyKind === "thermal_beam_1d" ? thermalBeamModel : null;
  const previousMesh = useRef(mesh);
  useLayoutEffect(() => {
    setHierarchyRange(null);
  }, [studyKind, selectedProjectId, selectedModelId, selectedVersionId]);
  useLayoutEffect(() => {
    const before = previousMesh.current;
    previousMesh.current = mesh;
    setHierarchyRange(range => rangeAfterMeshEdit(range, before, mesh));
  }, [mesh, axialForm, planeModel, heatPlaneModel, beamModel, thermalBeamModel, thermalBarModel,
    heatBarModel, springModel, spring2dModel, spring3dModel, torsionModel]);
  const [memberDraftNodes, setMemberDraftNodes] = useState<number[]>([]);
  return {
    draggingNode, setDraggingNode,
    truss3dLinkMode, setTruss3dLinkMode,
    hierarchyRange, setHierarchyRange,
    selectedTruss3dNodes, setSelectedTruss3dNodes,
    selectedNode, setSelectedNode,
    selectedElement, setSelectedElement,
    memberDraftNodes, setMemberDraftNodes,
  };
}

export function useWorkbenchWorkspaceState(params: {
  defaultLoadedModelName: string;
  defaultMessage: string;
  defaultProjectLabel: string;
}) {
  const [feedback] = useState(createWorkbenchFeedback);
  useEffect(() => { feedback.mount(); return () => feedback.dispose(); }, [feedback]);
  const inputs = useWorkbenchStudyInputs(feedback);
  const project = useWorkbenchProjectState(feedback, params);
  // Track editor inputs by identity, not by serializing large meshes on every render.
  // Camera, selection, progress and catalog refreshes do not change the draft.
  const { projectContext } = project;
  useLayoutEffect(() => {
    projectContext.draftChanged();
  }, [projectContext, project.loadedModelName, inputs.studyKind, inputs.activeMaterial, inputs.axialForm,
    inputs.heatBarModel, inputs.heatPlaneModel, inputs.thermalBarModel, inputs.thermalBeamModel,
    inputs.thermalFrameModel, inputs.thermalTrussModel, inputs.trussModel, inputs.thermalTruss3dModel,
    inputs.truss3dModel, inputs.planeModel, inputs.frameModel, inputs.beamModel, inputs.torsionModel,
    inputs.springModel, inputs.spring2dModel, inputs.spring3dModel, inputs.parametric, inputs.panelParametric]);
  // Only status published by the active solve expires with its result. A
  // later save notice or an unrelated error still belongs to the workspace.
  const [notice, setNotice] = useState({ text: params.defaultMessage, study: false });
  const [setMessage] = useState(() => (value: SetStateAction<string>, source?: "study") => {
    feedback.invalidate();
    setNotice(previous => ({
      text: typeof value === "function" ? value(previous.text) : value,
      study: source === "study",
    }));
  });
  const [clearStudyMessage] = useState(() => () => {
    setNotice(previous => previous.study ? { text: "", study: false } : previous);
  });
  const results = useWorkbenchResultState(clearStudyMessage);
  const selection = useWorkspaceSelection(inputs, project);
  const [requestedPlaneField, setPlaneResultField] = useState<PlaneResultField>("von_mises");
  const planeResultField = compatiblePlaneField(inputs.studyKind, requestedPlaneField);
  const [frameResultField, setFrameResultField] = useState<FrameResultField>("max_combined_stress");
  const [beamResultField, setBeamResultField] = useState<BeamResultField>("max_bending_stress");
  const [planeHotspotLimit, setPlaneHotspotLimit] = useState(5);
  const [renderStrategy, setRenderStrategy] = useState<ViewportRenderStrategy>("auto");
  const [focusedPlaneElement, setFocusedPlaneElement] = useState<number | null>(null);
  const [focusedFrameElement, setFocusedFrameElement] = useState<number | null>(null);
  const [canvasViewportWidth, setCanvasViewportWidth] = useState(980);

  const [importNotice, setImportNotice] = useState<WorkbenchNoticeItem | null>(null);
  const [systemAlerts, setSystemAlerts] = useState<WorkbenchAlertItem[]>([]);
  const [hiddenMaterials, setHiddenMaterials] = useState<Record<StudyKind, string[]>>({
    axial_bar_1d: [],
    heat_bar_1d: [],
    electrostatic_plane_triangle_2d: [],
    electrostatic_plane_quad_2d: [],
    heat_plane_triangle_2d: [],
    heat_plane_quad_2d: [],
    thermal_bar_1d: [],
    thermal_beam_1d: [],
    thermal_frame_2d: [],
    thermal_truss_2d: [],
    thermal_truss_3d: [],
    thermal_plane_triangle_2d: [],
    thermal_plane_quad_2d: [],
    spring_1d: [],
    spring_2d: [],
    spring_3d: [],
    beam_1d: [],
    torsion_1d: [],
    truss_2d: [],
    truss_3d: [],
    plane_triangle_2d: [],
    plane_quad_2d: [],
    frame_2d: [],
  });
  const [sidebarSection, setRawSidebarSection] = useState<SidebarSection>("model");
  const [setSidebarSection] = useState(() => withWorkbenchFeedbackInvalidation(feedback, setRawSidebarSection));
  const [studyTab, setStudyTab] = useState<StudyPanelTab>("summary");
  const [modelTab, setModelTab] = useState<ModelPanelTab>("tools");
  const [modelToolsPage, setModelToolsPage] = useState<ModelToolsPage>("overview");
  const [libraryTab, setLibraryTab] = useState<LibraryPanelTab>("jobs");
  const [systemDataTab, setRawSystemDataTab] = useState<SystemDataTab>("jobs");
  const [setSystemDataTab] = useState(() => withWorkbenchFeedbackInvalidation(feedback, setRawSystemDataTab));
  const [systemPanelTab, setRawSystemPanelTab] = useState<SystemPanelTab>("overview");
  const [setSystemPanelTab] = useState(() => withWorkbenchFeedbackInvalidation(feedback, setRawSystemPanelTab));
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);

  return {
    feedback,
    ...inputs,
    ...project,
    ...results,
    ...selection,
    canvasViewportWidth, setCanvasViewportWidth,
    planeResultField, setPlaneResultField,
    frameResultField, setFrameResultField,
    beamResultField, setBeamResultField,
    planeHotspotLimit, setPlaneHotspotLimit,
    renderStrategy, setRenderStrategy,
    focusedPlaneElement, setFocusedPlaneElement,
    focusedFrameElement, setFocusedFrameElement,
    message: notice.text, setMessage,
    importNotice, setImportNotice,
    systemAlerts, setSystemAlerts,
    hiddenMaterials, setHiddenMaterials,
    sidebarSection, setSidebarSection,
    studyTab, setStudyTab,
    modelTab, setModelTab,
    modelToolsPage, setModelToolsPage,
    libraryTab, setLibraryTab,
    systemDataTab, setSystemDataTab,
    systemPanelTab, setSystemPanelTab,
    undoStack, setUndoStack,
    redoStack, setRedoStack,
  };
}

export type WorkbenchWorkspaceState = ReturnType<typeof useWorkbenchWorkspaceState>;
