"use client";

import { defaultWorkbenchServices } from "./workbench-controller-services";
import type { WorkbenchRootState } from "./workbench-root-state";
import {
  useWorkbenchResultWindowController,
} from "@/components/workbench/workbench-result-window-controller";
import { useWorkbenchSessionComposition } from "@/components/workbench/workbench-session-composition";
import { useWorkbenchStudyResultDerived } from "@/components/workbench/workbench-study-result-derived";
import { useWorkbenchMainComposition } from "@/components/workbench/workbench-main-composition";
import {
  isAxialResult,
  isBeam1dResult,
  isElectrostaticPlaneQuad2dResult,
  isElectrostaticPlaneTriangle2dResult,
  isFrame2dResult,
  isHeatBar1dResult,
  isHeatPlaneQuad2dResult,
  isHeatPlaneTriangle2dResult,
  isSpring1dResult,
  isSpring2dResult,
  isSpring3dResult,
  isThermalBar1dResult,
  isThermalBeam1dResult,
  isThermalFrame2dResult,
  isThermalTruss2dResult,
  isThermalTruss3dResult,
  isTorsion1dResult,
  isTruss3dResult,
  isTrussResult,
} from "@/components/workbench/workbench-result-helpers";
import { round } from "@/components/workbench/workbench-truss-helpers";
import { formatMilliseconds, formatTime } from "@/lib/workbench/helpers";

export function useWorkbenchCoreComposition(root: WorkbenchRootState, services = defaultWorkbenchServices) {
  const { workspaceState: workspace, shellState: shell } = root;

  const resultWindowMaxTotal = workspace.resultWindow
    ? Math.max(workspace.resultWindow.totalNodes, workspace.resultWindow.totalElements)
    : 0;

  const { handleCanvasStageScroll } = useWorkbenchResultWindowController({
    canvasStageRef: root.runtimeGuards.canvasStageRef,
    canvasViewportWidth: workspace.canvasViewportWidth,
    frontendRuntimeMode: shell.frontendRuntimeMode,
    guards: {
      isAxialResult,
      isTrussResult,
      isHeatBar1dResult,
      isElectrostaticPlaneQuad2dResult,
      isElectrostaticPlaneTriangle2dResult,
      isHeatPlaneQuad2dResult,
      isHeatPlaneTriangle2dResult,
      isThermalBar1dResult,
      isThermalBeam1dResult,
      isThermalFrame2dResult,
      isThermalTruss2dResult,
      isThermalTruss3dResult,
      isTruss3dResult,
      isSpring1dResult,
      isSpring2dResult,
      isSpring3dResult,
      isBeam1dResult,
      isTorsion1dResult,
      isFrame2dResult,
    },
    jobId: workspace.job?.job_id ?? null,
    requestTimedOutLabel: shell.t.requestTimedOut,
    pageFailedLabel: `${shell.t.resultWindow} · ${shell.t.auditStatusOptions.failed}`,
    pageRangeLabel: `${shell.t.resultWindow} · ${shell.t.pageRange}`,
    result: workspace.result,
    resultWindow: workspace.resultWindow,
    resultWindowLimit: workspace.resultWindowLimit,
    renderStrategy: workspace.renderStrategy,
    resultWindowMaxTotal,
    resultWindowOffset: workspace.resultWindowOffset,
    setCanvasViewportWidth: workspace.setCanvasViewportWidth,
    setMessage: workspace.setMessage,
    setSystemAlerts: workspace.setSystemAlerts,
    setResultWindow: workspace.setResultWindow,
    setResultWindowLimit: workspace.setResultWindowLimit,
    setResultWindowOffset: workspace.setResultWindowOffset,
    studyKind: workspace.studyKind,
  });

  const session = useWorkbenchSessionComposition(root, services);
  const {
    jobHistoryController, adminSecurityState,
    deferredProjectModels, deferredModelVersions, deferredJobHistory, deferredResultRecords,
  } = session;

  const studyResultDerived = useWorkbenchStudyResultDerived({
    studyKind: workspace.studyKind,
    result: workspace.result,
    job: workspace.job,
    resultWindow: workspace.resultWindow,
    t: shell.t,
    selectedNode: workspace.selectedNode,
    selectedTruss3dNodes: workspace.selectedTruss3dNodes,
    selectedElement: workspace.selectedElement,
    axialForm: workspace.axialForm,
    heatBarModel: workspace.heatBarModel,
    heatPlaneModel: workspace.heatPlaneModel,
    thermalBarModel: workspace.thermalBarModel,
    thermalBeamModel: workspace.thermalBeamModel,
    thermalFrameModel: workspace.thermalFrameModel,
    thermalTrussModel: workspace.thermalTrussModel,
    thermalTruss3dModel: workspace.thermalTruss3dModel,
    springModel: workspace.springModel,
    spring2dModel: workspace.spring2dModel,
    spring3dModel: workspace.spring3dModel,
    trussModel: workspace.trussModel,
    truss3dModel: workspace.truss3dModel,
    planeModel: workspace.planeModel,
    frameModel: workspace.frameModel,
    beamModel: workspace.beamModel,
    torsionModel: workspace.torsionModel,
    beamResultField: workspace.beamResultField,
    frameResultField: workspace.frameResultField,
    planeResultField: workspace.planeResultField,
    planeHotspotLimit: workspace.planeHotspotLimit,
    renderStrategy: workspace.renderStrategy,
    language: shell.language,
    loadedModelName: workspace.loadedModelName,
    downloadTextFile: services.downloadTextFile,
    setMessage: workspace.setMessage,
    health: root.health,
    frontendRuntimeMode: shell.frontendRuntimeMode,
    directMeshSelectionMode: shell.directMeshSelectionMode,
    directMeshExecution: shell.directMeshExecution,
    directMeshApiToken: shell.directMeshApiToken,
    protocolAgents: root.protocolAgents,
    hiddenMaterials: workspace.hiddenMaterials,
    deferredJobHistory,
    deferredResultRecords,
    deferredProjectModels,
    deferredModelVersions,
    jobHistory: jobHistoryController.jobHistory,
    adminFilterProjectId: adminSecurityState.adminFilterProjectId,
    adminFilterModelVersionId: adminSecurityState.adminFilterModelVersionId,
    projects: workspace.projects,
    securityEventRecords: adminSecurityState.securityEventRecords,
    securityEventWindowFilter: adminSecurityState.securityEventWindowFilter,
    formatTime,
    formatMilliseconds,
    round,
    resultWindowLimit: workspace.resultWindowLimit,
    resultWindowMaxTotal,
    directMeshEndpointsText: shell.directMeshEndpointsText,
    immersiveViewport: shell.immersiveViewport,
    immersiveToolDrawerOpen: shell.immersiveToolDrawerOpen,
    immersiveHelpDrawerOpen: shell.immersiveHelpDrawerOpen,
    showShortcutHints: shell.showShortcutHints,
  });

  const { resultExportEffects } = studyResultDerived;
  const downloadResultJson = async () => {
    const { downloadWorkbenchResultJson } = await import(
      "@/components/workbench/workbench-result-export-controller"
    );
    downloadWorkbenchResultJson(resultExportEffects);
  };
  const downloadResultCsv = async () => {
    const { downloadWorkbenchResultCsv } = await import(
      "@/components/workbench/workbench-result-export-controller"
    );
    downloadWorkbenchResultCsv(resultExportEffects);
  };
  const downloadPlaneHotspotSummary = async () => {
    const { downloadWorkbenchPlaneHotspotSummary } = await import(
      "@/components/workbench/workbench-result-export-controller"
    );
    downloadWorkbenchPlaneHotspotSummary(resultExportEffects);
  };
  const downloadFrameHotspotSummary = async () => {
    const { downloadWorkbenchFrameHotspotSummary } = await import(
      "@/components/workbench/workbench-result-export-controller"
    );
    downloadWorkbenchFrameHotspotSummary(resultExportEffects);
  };
  const downloadFrameForceSummary = async () => {
    const { downloadWorkbenchFrameForceSummary } = await import(
      "@/components/workbench/workbench-result-export-controller"
    );
    downloadWorkbenchFrameForceSummary(resultExportEffects);
  };

  return useWorkbenchMainComposition({
    root, services, session, studyResultDerived, resultWindowMaxTotal, handleCanvasStageScroll,
    downloads: {
      downloadResultJson, downloadResultCsv, downloadPlaneHotspotSummary,
      downloadFrameHotspotSummary, downloadFrameForceSummary,
    },
  });
}
