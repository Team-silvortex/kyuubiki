"use client";

import { solidFaceControlsState } from "@/lib/workbench/solid-face-workspace";
import type { WorkbenchAssistantSession } from "@/lib/workbench/assistant-session";
import { isStructuralPanel } from "@/lib/models/panel-input-kind";
import type { buildWorkbenchFlowComposition } from "./workbench-flow-composition";

import { useLayoutEffect, useMemo, useRef } from "react";
import { createPanelCheckSession } from "@/lib/models/panel-check-session";
import { createPanelEdgeBinding, panelSide, type PanelEdgeEdit } from "@/lib/models/panel-edge";
import { useWorkbenchAssistantController } from "@/components/workbench/workbench-assistant-controller";
import { createWorkbenchPrimaryActionsController } from "@/components/workbench/workbench-primary-actions-controller";
import { createWorkbenchScriptInvoker } from "@/components/workbench/workbench-script-invoker";
import { useWorkbenchScriptCommitBoundary, type WorkbenchScriptInvoker } from "@/components/workbench/workbench-script-commit-boundary";
import { buildWorkbenchUxGuardrailSummary } from "@/components/workbench/workbench-ux-guardrails";
import { serializeCurrentModel } from "@/lib/workbench/helpers";
import { createWorkbenchModelBatchController } from "./workbench-model-batch-controller";
import { useLoadCaseController } from "./workbench-load-cases";

export function useWorkbenchFlowControllers(props: ReturnType<typeof buildWorkbenchFlowComposition>, assistantSession: WorkbenchAssistantSession) {
  const batchModelController = createWorkbenchModelBatchController({
    selectMembers: props.selectionController?.selectMembers,
    studyKind: props.studyKind, trussModel: props.trussModel, truss3dModel: props.truss3dModel,
    frameModel: props.frameModel, selectedNode: props.selectedNode,
    beam: { model: props.beamModel, set: props.setBeamModel },
    selectedTruss3dNodes: props.selectedTruss3dNodes ?? [],
    planarNodeRange: props.planarNodeRange,
    setTrussModel: props.setTrussModel, setTruss3dModel: props.setTruss3dModel, setFrameModel: props.setFrameModel,
    setSelectedNode: props.setSelectedNode, setSelectedElement: props.setSelectedElement,
    setSelectedTruss3dNodes: props.setSelectedTruss3dNodes, setMemberDraftNodes: props.setMemberDraftNodes,
    recordHistory: props.recordHistory, resetActiveResult: props.resetActiveResult, historyLabel: props.t.editNodeAction,
  });
  const primaryActionsController = createWorkbenchPrimaryActionsController({
    refreshResults: props.refreshResults,
    resetActiveResult: props.resetActiveResult,
    projectContext: props.projectContext,
    t: props.t,
    setMessage: props.setMessage,
    feedback: props.feedback,
    recordHistory: props.recordHistory,
    setAxialForm: props.setAxialForm,
    setParametric: props.setParametric,
    setPanelParametric: props.setPanelParametric,
    startTransition: props.startTransition,
    adminDataBackendService: props.adminDataBackendService,
    adminRecordMutations: props.adminRecordMutations,
    cancelJob: props.cancelJob,
    resultRefreshSeqRef: props.resultRefreshSeqRef,
    setResultReadPending: props.setResultReadPending,
    setRuntimeRecovery: props.setRuntimeRecovery,
    setResultRecords: props.setResultRecords,
    setSelectedAdminResultJobId: props.setSelectedAdminResultJobId,
    directMeshEndpointsText: props.directMeshEndpointsText,
    directMeshSelectionMode: props.directMeshSelectionMode,
    frontendRuntimeMode: props.frontendRuntimeMode,
    jobPollTokenRef: props.jobPollTokenRef,
    selectedProjectId: props.selectedProjectId,
    selectedVersionId: props.selectedVersionId,
    setDirectMeshExecution: props.setDirectMeshExecution,
    setJob: props.setJob,
    setResult: props.setResult,
    setSystemAlerts: props.setSystemAlerts,
    studyKind: props.studyKind,
    axialForm: props.axialForm,
    beamModel: props.beamModel,
    frameModel: props.frameModel,
    heatBarModel: props.heatBarModel,
    heatPlaneModel: props.heatPlaneModel,
    planeModel: props.planeModel,
    springModel: props.springModel,
    spring2dModel: props.spring2dModel,
    spring3dModel: props.spring3dModel,
    thermalBarModel: props.thermalBarModel,
    thermalBeamModel: props.thermalBeamModel,
    thermalFrameModel: props.thermalFrameModel,
    thermalTrussModel: props.thermalTrussModel,
    thermalTruss3dModel: props.thermalTruss3dModel,
    torsionModel: props.torsionModel,
    trussModel: props.trussModel,
    truss3dModel: props.truss3dModel,
    trussDiagnostics: props.trussDiagnostics,
    refreshJobHistory: props.refreshJobHistory,
    removeConfirmedJobRecord: props.removeConfirmedJobRecord,
    setSidebarSection: props.setSidebarSection,
    setWorkflowPanelTab: props.setWorkflowPanelTab,
    setSelectedWorkflowId: props.setSelectedWorkflowId,
    setWorkflowRuns: props.setWorkflowRuns,
    openWorkspaceStudy: props.openWorkspaceStudy,
    setStudyKind: props.setStudyKind,
    setHeatBarModel: props.setHeatBarModel,
    setHeatPlaneModel: props.setHeatPlaneModel,
    setThermalBarModel: props.setThermalBarModel,
    setThermalBeamModel: props.setThermalBeamModel,
    setThermalFrameModel: props.setThermalFrameModel,
    setThermalTrussModel: props.setThermalTrussModel,
    setThermalTruss3dModel: props.setThermalTruss3dModel,
    setSpringModel: props.setSpringModel,
    setSpring2dModel: props.setSpring2dModel,
    setSpring3dModel: props.setSpring3dModel,
    setTrussModel: props.setTrussModel,
    setTruss3dModel: props.setTruss3dModel,
    setPlaneModel: props.setPlaneModel,
    setFrameModel: props.setFrameModel,
    setBeamModel: props.setBeamModel,
    setTorsionModel: props.setTorsionModel,
    setPlaneResultField: props.setPlaneResultField,
    setLoadedModelName: props.setLoadedModelName,
    setSelectedModelId: props.setSelectedModelId,
    setSelectedVersionId: props.setSelectedVersionId,
    setModelVersions: props.setModelVersions,
    setActiveMaterial: props.setActiveMaterial,
    setSelectedNode: props.setSelectedNode,
    setSelectedElement: props.setSelectedElement,
    setMemberDraftNodes: props.setMemberDraftNodes,
    activeMaterial: props.activeMaterial,
    round: props.round,
    parametric: props.parametric,
    panelParametric: props.panelParametric,
    loadedModelName: props.loadedModelName,
    selectedAdminJobId: props.selectedAdminJobId,
    language: props.language,
    adminJobRecordSource: props.adminJobRecordSource,
    adminJobDraftSource: props.adminJobDraftSource,
    adminResultRecordSource: props.adminResultRecordSource,
    adminResultDraftSource: props.adminResultDraftSource,
    adminJobMessage: props.adminJobMessage,
    adminJobProjectId: props.adminJobProjectId,
    adminJobModelVersionId: props.adminJobModelVersionId,
    adminJobCaseId: props.adminJobCaseId,
    adminResultDraft: props.adminResultDraft,
    selectedAdminResultJobId: props.selectedAdminResultJobId,
    downloadTextFile: props.downloadTextFile,
    adminDataEffects: props.adminDataEffects,
  });

  const cases = useLoadCaseController(batchModelController, primaryActionsController.withCaseSolver,
    props.selectionController?.token, primaryActionsController.panelCheckScope, {
      projectId: props.selectedProjectId ?? null, modelId: props.selectedModelId ?? null,
      selectedVersionId: props.selectedVersionId ?? null,
    });
  const panelSession = useMemo(() => props.studyKind === "plane_triangle_2d" || props.studyKind === "plane_quad_2d"
    ? createPanelCheckSession(props.studyKind, props.panelParametric) : null,
  [props.studyKind, props.panelParametric, props.planeModel, primaryActionsController.panelCheckScope]);
  useLayoutEffect(() => panelSession?.attach(), [panelSession]);
  const structural = props.studyKind === "plane_triangle_2d" || props.studyKind === "plane_quad_2d";
  const edgeBinding = useMemo(() => structural && isStructuralPanel(props.planeModel)
    ? createPanelEdgeBinding(props.planeModel) : null,
    [structural, props.studyKind, props.planeModel, primaryActionsController.panelCheckScope]);
  useLayoutEffect(() => edgeBinding?.attach(), [edgeBinding]);
  const panelEdgeAction = (action: string, payload: Record<string, unknown>) => {
    if (!edgeBinding) throw new Error("Expected a structural panel study.");
    const edge = panelSide(payload.edge);
    if (action === "model/inspectPanelEdge" && Object.keys(payload).length === 1) return edgeBinding.inspect(edge);
    if (action === "model/inspectPanelEdge" && Object.keys(payload).length === 2 &&
      typeof payload.atM === "number" && Number.isFinite(payload.atM)) return edgeBinding.inspect(edge, payload.atM);
    if (action !== "model/applyPanelEdge" || Object.keys(payload).length !== 3) throw new Error("Invalid panel edge request.");
    return edgeBinding.apply(edge, payload.edgeToken, payload.edit as PanelEdgeEdit, model => {
      props.recordHistory(props.t.editNodeAction);
      props.resetActiveResult();
      props.setPlaneModel(model);
    });
  };

  const assistantController = useWorkbenchAssistantController({
    t: props.t,
    language: props.language,
    studyKind: props.studyKind,
    frontendRuntimeMode: props.frontendRuntimeMode,
    selectedProjectId: props.selectedProjectId,
    directMeshEndpointsCount: props.directMeshEndpoints.length,
    hasHealth: Boolean(props.health),
    jobIsActive: props.jobIsActive,
    isTruss: props.isTruss,
    isTruss3d: props.isTruss3d,
    immersiveViewport: props.immersiveViewport,
    hasAnyResult: props.hasAnyResult,
    trussDiagnostics: props.trussDiagnostics,
    openProjects: () => {
      props.setSidebarSection("library");
      props.setLibraryTab("projects");
    },
    openSystemConfig: () => {
      props.setSidebarSection("system");
      props.setSystemPanelTab("config");
    },
    refreshHealth: () => {
      void props.refreshHealth();
    },
    cancelCurrentJob: props.cancelCurrentJob,
    applyTrussSuggestion: props.applyTrussSuggestion,
    openSample: primaryActionsController.openSample,
    openWorkspaceStudy: props.openWorkspaceStudy,
    runAnalysis: primaryActionsController.runAnalysis,
    downloadResultCsv: props.downloadResultCsv,
    toggleImmersiveViewport: () => {
      void props.toggleImmersiveViewport().catch(() => undefined);
    },
    assistantApiBaseUrl: props.assistantApiBaseUrl,
    assistantApiKey: props.assistantApiKey,
    assistantModel: props.assistantModel,
    assistantPlanProvider: props.assistantPlanProvider,
    getScriptSnapshot: props.getScriptSnapshot,
  });

  // A dialog can outlive the editor that opened it. Returning to a former
  // address must not revalidate its approval, even in a manual session.
  const cancelRoute = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const route = new AbortController();
    cancelRoute.current = route;
    return () => route.abort();
  }, [props.directMeshEndpointsText, props.directMeshApiToken, props.frontendRuntimeMode, props.selectedProjectId]);
  const invokeScriptAction: WorkbenchScriptInvoker = useWorkbenchScriptCommitBoundary(createWorkbenchScriptInvoker({
    cancelRoute,
    cases,
    selectionController: props.selectionController,
    batchModelController,
    invokeNestedAction: (...args: Parameters<WorkbenchScriptInvoker>) => invokeScriptAction(...args),
    projects: props.projects,
    modelVersions: props.modelVersions,
    language: props.language,
    frontendRuntimeMode: props.frontendRuntimeMode,
    directMeshEndpointsText: props.directMeshEndpointsText,
    uxGuardrailSummary: buildWorkbenchUxGuardrailSummary({
      frontendRuntimeMode: props.frontendRuntimeMode === "direct_mesh_gui" ? "direct_mesh_gui" : "orchestrated_gui",
      healthStatus: props.health?.status,
      protocolOnline: Boolean(props.health?.protocol),
      watchdogOnline: Boolean(props.health?.watchdog),
      controlPlaneApiToken: props.controlPlaneApiToken ?? "",
      clusterApiToken: props.clusterApiToken ?? "",
      directMeshApiToken: props.directMeshApiToken ?? "",
      directMeshEndpointsText: props.directMeshEndpointsText ?? "",
      selectedProjectId: props.selectedProjectId ?? null,
      selectedVersionId: props.selectedVersionId ?? null,
      languagePackCount: props.languagePackCount ?? 0,
    }),
    recordSecurityAuditEvent: props.recordSecurityAuditEvent,
    appendScriptActionLog: props.appendScriptActionLog,
    studyKind: props.studyKind,
    studyKindResetHandlers: props.studyKindResetHandlers,
    setStudyKind: props.setStudyKind,
    setSidebarSection: props.setSidebarSection,
    handleSidebarSectionChange: props.handleSidebarSectionChange,
    recordHistory: props.recordHistory,
    changeStudyTypeLabel: props.t.changeStudyType,
    setStudyTab: props.setStudyTab,
    setModelTab: props.setModelTab,
    setModelToolsPage: props.setModelToolsPage,
    setLibraryTab: props.setLibraryTab,
    setWorkflowPanelTab: props.setWorkflowPanelTab,
    setSystemPanelTab: props.setSystemPanelTab,
    setAssistantWindowOpen: props.setAssistantWindowOpen,
    setSystemDataTab: props.setSystemDataTab,
    handleLanguageChange: props.handleLanguageChange,
    setTheme: props.setTheme,
    setFrontendRuntimeMode: props.setFrontendRuntimeMode,
    setDirectMeshEndpointsText: props.setDirectMeshEndpointsText,
    setDirectMeshSelectionMode: props.setDirectMeshSelectionMode,
    refreshHealth: props.refreshHealth,
    refreshJobHistory: props.refreshJobHistory,
    refreshResults: props.refreshResults,
    refreshProjects: props.refreshProjects,
    projectContext: props.projectContext,
    removeConfirmedLibraryRecord: props.removeConfirmedLibraryRecord,
    refreshSecurityEvents: props.refreshSecurityEvents,
    selectedProjectId: props.selectedProjectId,
    selectedModelId: props.selectedModelId,
    selectedVersionId: props.selectedVersionId,
    projectNameDraft: props.projectNameDraft,
    projectDescriptionDraft: props.projectDescriptionDraft,
    loadedModelName: props.loadedModelName,
    activeMaterial: props.activeMaterial,
    setSelectedProjectId: props.setSelectedProjectId,
    setProjectNameDraft: props.setProjectNameDraft,
    setProjectDescriptionDraft: props.setProjectDescriptionDraft,
    setSelectedModelId: props.setSelectedModelId,
    setSelectedVersionId: props.setSelectedVersionId,
    setModelVersions: props.setModelVersions,
    setLoadedModelName: props.setLoadedModelName,
    setActiveMaterial: props.setActiveMaterial,
    refreshVersions: props.refreshVersions,
    downloadProjectBundleJson: props.downloadProjectBundleJson,
    downloadProjectBundleZip: props.downloadProjectBundleZip,
    generateModel: primaryActionsController.generateModel,
    generatePanelModel: primaryActionsController.generatePanelModel,
    panelEdgeAction,
    runPanelCheck: async (action: string, { wait = true, ...payload }: Record<string, unknown>) => {
      if (!panelSession) throw new Error("Expected a structural panel study.");
      if (typeof wait !== "boolean") throw new Error("Expected boolean wait.");
      const completion = panelSession.invoke(action, payload, primaryActionsController.checkPanelConvergence);
      if (wait) return completion;
      // A short-lived language grant acknowledges admission; terminal failure lives in the shared snapshot.
      void completion.catch(() => {});
      return structuredClone(panelSession.getSnapshot());
    },
    serializeCurrentModel: () =>
      serializeCurrentModel(
        props.studyKind,
        props.loadedModelName,
        props.activeMaterial,
        props.axialForm,
        props.heatBarModel,
        props.heatPlaneModel,
        props.thermalBarModel,
        props.thermalBeamModel,
        props.thermalFrameModel,
        props.thermalTrussModel,
        props.trussModel,
        props.thermalTruss3dModel,
        props.truss3dModel,
        props.planeModel,
        props.frameModel,
        props.beamModel,
        props.torsionModel,
        props.springModel,
        props.spring2dModel,
        props.spring3dModel,
        props.parametric,
        props.round,
      ),
    projectLibraryBackendService: props.projectLibraryBackendService,
    projectRequiredLabel: props.t.projectRequired,
    defaultProjectLabel: props.t.defaultProject,
    projectCreatedLabel: props.t.projectCreated,
    projectUpdatedLabel: props.t.projectUpdated,
    projectDeletedLabel: props.t.projectDeleted,
    noSavedModelsLabel: props.t.noSavedModels,
    noVersionsLabel: props.t.noVersions,
    modelCreatedLabel: props.t.modelCreated,
    modelSavedLabel: props.t.modelSaved,
    modelDeletedLabel: props.t.modelDeletedStored,
    versionRenamedLabel: props.t.versionRenamed,
    versionDeletedLabel: props.t.versionDeleted,
    setMessage: props.setMessage,
    storeBackendService: props.storeBackendService,
    downloadTextFile: props.downloadTextFile,
    setParametric: props.setParametric,
    setPanelParametric: props.setPanelParametric,
    setTrussModel: props.setTrussModel,
    setTruss3dModel: props.setTruss3dModel,
    setPlaneModel: props.setPlaneModel,
    setFrameModel: props.setFrameModel,
    setBeamModel: props.setBeamModel,
    setSelectedNode: props.setSelectedNode,
    setSelectedElement: props.setSelectedElement,
    setSelectedTruss3dNodes: props.setSelectedTruss3dNodes,
    setMemberDraftNodes: props.setMemberDraftNodes,
    setTruss3dLinkMode: props.setTruss3dLinkMode,
    setTruss3dFocusRequestVersion: props.setTruss3dFocusRequestVersion,
    setTruss3dResetRequestVersion: props.setTruss3dResetRequestVersion,
    setTruss3dShowGrid: props.setTruss3dShowGrid,
    setTruss3dShowLabels: props.setTruss3dShowLabels,
    setTruss3dShowNodes: props.setTruss3dShowNodes,
    setImmersiveToolDrawerOpen: props.setImmersiveToolDrawerOpen,
    setImmersiveHelpDrawerOpen: props.setImmersiveHelpDrawerOpen,
    setImmersiveToolTab: props.setImmersiveToolTab,
    setTruss3dBoxSelectMode: props.setTruss3dBoxSelectMode,
    immersiveViewport: props.immersiveViewport,
    importActionLabel: props.t.importAction,
    editParametricLabel: props.t.editParametric,
    resolveTruss2dJobInput: props.resolveTruss2dJobInput,
    resolveTruss3dJobInput: props.resolveTruss3dJobInput,
    resolvePlaneQuad2dJobInput: props.resolvePlaneQuad2dJobInput,
    resolvePlaneTriangle2dJobInput: props.resolvePlaneTriangle2dJobInput,
    ensureFrameModelMaterials: props.ensureFrameModelMaterials,
    ensureBeamModelMaterials: props.ensureBeamModelMaterials,
    resetActiveResult: props.resetActiveResult,
    projectElectrostaticToHeatStudy: props.projectElectrostaticToHeatStudy,
    projectHeatToThermoStudy: props.projectHeatToThermoStudy,
    toggleImmersiveViewport: props.toggleImmersiveViewport,
    handleUndo: props.handleUndo,
    handleRedo: props.handleRedo,
    runAnalysis: primaryActionsController.runAnalysis,
    cancelCurrentJob: props.cancelCurrentJob,
    setTruss3dViewPreset: props.setTruss3dViewPreset,
    setTruss3dProjectionMode: props.setTruss3dProjectionMode,
    getScriptSnapshot: props.getScriptSnapshot,
    setAdminFilterProjectId: props.setAdminFilterProjectId,
    setAdminFilterModelVersionId: props.setAdminFilterModelVersionId,
    setSelectedAdminJobId: props.setSelectedAdminJobId,
    setSelectedAdminResultJobId: props.setSelectedAdminResultJobId,
    openLinkedContext: props.openLinkedContext,
    openModelVersionById: props.openModelVersionById,
    downloadDatabaseSnapshot: props.downloadDatabaseSnapshot,
  }), assistantSession);

  const solidProject = { ctx: props.projectContext, id: props.selectedProjectId, mode: props.frontendRuntimeMode };
  return {
    cases, batchModelController, assistantController, invokeScriptAction,
    readAutomationSnapshot: () => ({
      ...props.getScriptSnapshot(),
      ...solidFaceControlsState(solidProject),
      panelEdgeModelId: edgeBinding?.id ?? null,
      selectionModelToken: props.selectionController?.token ?? null,
      loadCaseBatch: cases?.series.summary() ?? null,
      beamDesignBatch: cases?.design?.sweep.summary() ?? null,
      panelConvergence: panelSession?.getSnapshot() ?? null,
    }),
    primaryActionsController: { ...primaryActionsController, panelSession, edgeBinding, panelEdgeAction, solidProject },
  };
}
