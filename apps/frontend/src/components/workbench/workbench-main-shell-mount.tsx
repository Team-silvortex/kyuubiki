"use client";

import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import {
  type WorkbenchUiChunkId,
} from "@/components/workbench/workbench-ui-streaming";
import { buildWorkbenchUiChunkRuntimeAttrs } from "@/components/workbench/workbench-ui-streaming-runtime";
import { scheduleWorkbenchSidebarChunkPrefetch } from "@/components/workbench/workbench-sidebar-chunk-loader";
import type { SidebarSection } from "@/components/workbench/workbench-types";
import { installWorkbenchPwdtBrowserBridge } from "@/lib/scripting/workbench-script-runtime";
import { installWorkbenchGuiHost } from "@/lib/scripting/workbench-gui-host";
import { listenForProjectHandoff } from "@/lib/scripting/workbench-project-handoff";
import { WorkbenchPanelResizeHandle } from "./workbench-panel-resize-handle";

const WorkbenchAssistantFloat = lazy(() =>
  import("@/components/workbench/workbench-assistant-float").then((module) => ({
    default: module.WorkbenchAssistantFloat,
  })),
);
const WorkbenchConsoleMount = lazy(() =>
  import("@/components/workbench/workbench-console-mount").then((module) => ({
    default: module.WorkbenchConsoleMount,
  })),
);
const WorkbenchInspectorMount = lazy(() =>
  import("@/components/workbench/workbench-inspector-mount").then((module) => ({
    default: module.WorkbenchInspectorMount,
  })),
);
const WorkbenchMainViewportPanelMount = lazy(() =>
  import("@/components/workbench/workbench-main-viewport-panel-mount").then((module) => ({
    default: module.WorkbenchMainViewportPanelMount,
  })),
);

type WorkbenchMainShellMountProps = Record<string, any>;

export function WorkbenchMainShellMount(props: WorkbenchMainShellMountProps) {
  const getScriptSnapshotRef = useRef(props.getScriptSnapshot);
  const beamEditor = useRef(props.beamEditor);
  beamEditor.current = props.beamEditor;
  const invokeScriptActionRef = useRef(props.invokeScriptAction);
  const revealToolsRef = useRef(props.onRevealTools);
  revealToolsRef.current = props.onRevealTools;
  getScriptSnapshotRef.current = props.getScriptSnapshot;
  invokeScriptActionRef.current = props.invokeScriptAction;
  const bridgeReady = typeof props.getScriptSnapshot === "function" && typeof props.invokeScriptAction === "function";

  useEffect(() => {
    if (!bridgeReady) return undefined;
    const { host, dispose } = installWorkbenchGuiHost({
      getSnapshot: () => getScriptSnapshotRef.current(),
      getBeamEditor: () => beamEditor.current,
      invokeAction: async (action, payload, source, note) => {
        const response = await invokeScriptActionRef.current(action, payload, source, note);
        // Selecting the current module again does not trigger a section-change effect.
        if (action === "nav/setSidebarSection" || action === "nav/setTabs") revealToolsRef.current?.();
        return response;
      },
    });
    const detachPwdt = installWorkbenchPwdtBrowserBridge({
      getSnapshot: host.state,
      invokeAction: (id, payload) => host.invoke(id, payload),
    });
    const stopHandoff = listenForProjectHandoff(window, host);
    return () => { stopHandoff(); detachPwdt(); dispose(); };
  }, [bridgeReady]);

  useEffect(
    () => scheduleWorkbenchSidebarChunkPrefetch(props.sidebarSection as SidebarSection),
    [props.sidebarSection],
  );

  return (
    <>
      <span
        data-workbench-state="loaded-model"
        style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}
      >
        {props.loadedModelName}
      </span>
      {workspaceChunk(
        props.sidebarSection,
        "overlay.assistant",
        <WorkbenchAssistantFloat
        t={props.t}
        assistantWindowOpen={props.assistantWindowOpen}
        setAssistantWindowOpen={props.setAssistantWindowOpen}
        sidebarSection={props.sidebarSection}
        workflowSurfaceTab={props.workflowPanelTab}
        jobStatus={props.job?.status}
        hasAnyResult={props.hasAnyResult}
        frontendRuntimeMode={props.frontendRuntimeMode}
        studyKind={props.studyKind}
        language={props.language}
        assistantApiKey={props.assistantApiKey}
        assistantApiBaseUrl={props.assistantApiBaseUrl}
        assistantModel={props.assistantModel}
        assistantCards={props.assistantCards}
        assistantMode={props.assistantMode}
        assistantPromptPresets={props.assistantPromptPresets}
        assistantTransactions={props.assistantTransactions}
        executeAssistantPlan={props.executeAssistantPlan}
        invokeScriptAction={props.invokeScriptAction}
        setAssistantApiKey={props.setAssistantApiKey}
        setAssistantApiBaseUrl={props.setAssistantApiBaseUrl}
        setAssistantModel={props.setAssistantModel}
        setAssistantMode={props.setAssistantMode}
        requestLlmAssistantPlan={props.requestLlmAssistantPlan}
          rollbackAssistantTransaction={props.rollbackAssistantTransaction}
        />,
      )}

      <main className="workspace-main">
        {workspaceChunk(
          props.sidebarSection,
          "workspace.viewport",
          <WorkbenchMainViewportPanelMount
          isPending={props.isPending}
          job={props.job}
          runPreview={props.runPreview}
          jobIsActive={props.jobIsActive}
          hasAnyResult={props.hasAnyResult}
          onInspectResult={async () => {
            if (props.immersiveViewport) await props.handleToggleImmersiveViewport();
            props.onRevealInspector?.();
          }}
          batchModelController={props.batchModelController}
          modelBatchDraftCache={props.modelBatchDraftCache}
          immersiveStudyContent={props.immersiveStudyContent}
          immersiveModelStorage={props.immersiveModelStorage}
          language={props.language}
          viewportPanelRef={props.viewportPanelRef}
          canvasStageRef={props.canvasStageRef}
          viewportPixelWidth={props.viewportPixelWidth}
          immersiveViewport={props.immersiveViewport}
          title={props.sidebarSection === "model" ? props.t.sections.model : props.t.viewport}
          sidebarSection={props.sidebarSection}
          modelTab={props.modelTab}
          modelToolsPage={props.modelToolsPage}
          jobStatus={props.job?.status}
          t={props.t}
          isTruss3d={props.isTruss3d}
          immersiveToolDrawerOpen={props.immersiveToolDrawerOpen}
          immersiveHelpDrawerOpen={props.immersiveHelpDrawerOpen}
          handleSidebarSectionChange={props.handleSidebarSectionChange}
          setModelTab={(tab: string) => {
            props.onRevealTools?.();
            props.setModelTab(tab);
          }}
          setModelToolsPage={props.setModelToolsPage}
          handleToggleImmersiveToolDrawer={props.handleToggleImmersiveToolDrawer}
          handleToggleImmersiveHelpDrawer={props.handleToggleImmersiveHelpDrawer}
          handleToggleImmersiveViewport={props.handleToggleImmersiveViewport}
          hasViewportDock={props.hasViewportDock}
          showShortcutHints={props.showShortcutHints}
          showViewportToolStrip={props.showViewportToolStrip}
          immersiveToolTab={props.immersiveToolTab}
          truss3dViewPreset={props.truss3dViewPreset}
          selectedNode={props.selectedNode}
          selectedElement={props.selectedElement}
          selectedTruss3dNodes={props.selectedTruss3dNodes}
          selectedTruss3dNodeData={props.selectedTruss3dNodeData}
          truss3dLinkMode={props.truss3dLinkMode}
          truss3dProjectionMode={props.truss3dProjectionMode}
          truss3dShowGrid={props.truss3dShowGrid}
          truss3dShowLabels={props.truss3dShowLabels}
          truss3dShowNodes={props.truss3dShowNodes}
          truss3dBoxSelectMode={props.truss3dBoxSelectMode}
          truss3dNudgeStep={props.truss3dNudgeStep}
          truss3dBatchLoadX={props.truss3dBatchLoadX}
          truss3dBatchLoadY={props.truss3dBatchLoadY}
          truss3dBatchLoadZ={props.truss3dBatchLoadZ}
          undoStack={props.undoStack}
          redoStack={props.redoStack}
          spatialModel={props.studyKind === "spring_3d" ? props.spring3dModel
            : props.studyKind === "thermal_truss_3d" ? props.thermalTruss3dModel : props.truss3dModel}
          setImmersiveToolTab={props.setImmersiveToolTab}
          handleTruss3dViewPresetChange={props.handleTruss3dViewPresetChange}
          handleTruss3dFocusViewport={props.handleTruss3dFocusViewport}
          setTruss3dFocusRequestVersion={props.setTruss3dFocusRequestVersion}
          handleTruss3dProjectionModeChange={props.handleTruss3dProjectionModeChange}
          setTruss3dShowGrid={props.setTruss3dShowGrid}
          setTruss3dShowLabels={props.setTruss3dShowLabels}
          setTruss3dShowNodes={props.setTruss3dShowNodes}
          handleTruss3dBoxSelectModeChange={props.handleTruss3dBoxSelectModeChange}
          handleTruss3dResetViewport={props.handleTruss3dResetViewport}
          addTruss3dNode={props.addTruss3dNode}
          deleteSelectedTruss3dNode={props.deleteSelectedTruss3dNode}
          handleToggleTruss3dLinkMode={props.handleToggleTruss3dLinkMode}
          toggleTruss3dMemberFromDraft={props.toggleTruss3dMemberFromDraft}
          deleteSelectedTruss3dElement={props.deleteSelectedTruss3dElement}
          cloneSelectedTruss3dNodes={props.cloneSelectedTruss3dNodes}
          handleUndo={props.handleUndo}
          handleRedo={props.handleRedo}
          updateSelectedTruss3dNode={props.updateSelectedTruss3dNode}
          nudgeSelectedTruss3dNodes={props.nudgeSelectedTruss3dNodes}
          setTruss3dNudgeStep={props.setTruss3dNudgeStep}
          updateSelectedTruss3dNodes={props.updateSelectedTruss3dNodes}
          setTruss3dBatchLoadX={props.setTruss3dBatchLoadX}
          setTruss3dBatchLoadY={props.setTruss3dBatchLoadY}
          setTruss3dBatchLoadZ={props.setTruss3dBatchLoadZ}
          applySelectedTruss3dLoads={props.applySelectedTruss3dLoads}
          activeResultWindow={props.activeResultWindow}
          resultWindowStart={props.resultWindowStart}
          resultWindowEnd={props.resultWindowEnd}
          activeResultWindowLimit={props.activeResultWindowLimit}
          resultWindowOffset={props.resultWindowOffset}
          resultWindowMaxTotal={props.resultWindowMaxTotal}
          resultWindowJumps={props.resultWindowJumps}
          isPlane={props.isPlane}
          isHeatPlane={props.isHeatPlane}
          isHeatPlaneTriangle={props.isHeatPlaneTriangle}
          isThermalPlaneTriangle={props.isThermalPlaneTriangle}
          isThermalPlaneQuad={props.isThermalPlaneQuad}
          isFrameLike={props.isFrameLike}
          isThermalFrame={props.isThermalFrame}
          isBeam={props.isBeam}
          isTorsion={props.isTorsion}
          studyKind={props.studyKind}
          planeResult={props.planeResult}
          activeFrameLikeResult={props.activeFrameLikeResult}
          activeBeamLikeResult={props.activeBeamLikeResult}
          torsionResult={props.torsionResult}
          planeResultField={props.planeResultField}
          frameResultField={props.frameResultField}
          beamResultField={props.beamResultField}
          renderStrategy={props.renderStrategy}
          setPlaneResultField={props.setPlaneResultField}
          setFrameResultField={props.setFrameResultField}
          setBeamResultField={props.setBeamResultField}
          setRenderStrategy={props.setRenderStrategy}
          setResultWindowOffset={props.setResultWindowOffset}
          clampChunkOffset={props.clampChunkOffset}
          shouldStretchSpaceViewport={props.shouldStretchSpaceViewport}
          onCanvasStageScroll={props.handleCanvasStageScroll}
          isSpring2d={props.isSpring2d}
          isSpring1d={props.isSpring1d}
          isHeatBar={props.isHeatBar}
          isThermalBar={props.isThermalBar}
          isThermalBeam={props.isThermalBeam}
          isThermalTruss2d={props.isThermalTruss2d}
          isFrame={props.isFrame}
          isSpring={props.isSpring}
          isSpring3d={props.isSpring3d}
          isThermalTruss3d={props.isThermalTruss3d}
          isTruss={props.isTruss}
          isThermal={props.isThermal}
          hiddenMaterialIds={props.hiddenMaterialIds}
          frameLegendText={props.frameLegendText}
          truss3dLegendText={props.truss3dLegendText}
          planeLegendText={props.planeLegendText}
          axialNodes={props.axialNodes}
          axialLength={props.axialLength}
          axialScale={props.axialScale}
          displayTrussNodes={props.displayTrussNodes}
          displayTrussElements={props.displayTrussElements}
          displayTruss3dNodes={props.displayTruss3dNodes}
          displayTruss3dElements={props.displayTruss3dElements}
          planeNodes={props.planeNodes}
          planeElements={props.planeElements}
          trussElementColors={props.trussElementColors}
          truss3dElementColors={props.truss3dElementColors}
          planeElementColors={props.planeElementColors}
          trussBounds={props.trussBounds}
          planeBounds={props.planeBounds}
          trussResult={props.trussResult}
          truss3dResult={props.truss3dResult}
          thermalTrussResult={props.thermalTrussResult}
          heatBarResult={props.heatBarResult}
          thermalBarResult={props.thermalBarResult}
          thermalTruss3dResult={props.thermalTruss3dResult}
          springResult={props.springResult}
          spring2dResult={props.spring2dResult}
          spring3dResult={props.spring3dResult}
          heatPlaneQuadResult={props.heatPlaneQuadResult}
          heatPlaneTriangleResult={props.heatPlaneTriangleResult}
          activeLineResultField={props.activeLineResultField}
          frameResultFieldMax={props.frameResultFieldMax}
          focusedFrameElement={props.focusedFrameElement}
          trussStability={props.trussStability}
          trussDiagnostics={props.trussDiagnostics}
          memberDraftNodes={props.memberDraftNodes}
          stopDraggingNode={props.stopDraggingNode}
          handleTrussPointerMove={props.handleTrussPointerMove}
          setSelectedElement={props.setSelectedElement}
          setSelectedNode={props.setSelectedNode}
          setMemberDraftNodes={props.setMemberDraftNodes}
          setFocusedFrameElement={props.setFocusedFrameElement}
          startTrussNodeDrag={props.startTrussNodeDrag}
          planeResultFieldMax={props.planeResultFieldMax}
          selectedPlaneNodeData={props.selectedPlaneNodeData}
          focusedPlaneElement={props.focusedPlaneElement}
          handleTruss3dNodePick={props.handleTruss3dNodePick}
          setSelectedTruss3dNodes={props.setSelectedTruss3dNodes}
          updateTruss3dNodePosition={props.updateTruss3dNodePosition}
          recordHistory={props.recordHistory}
          drag3dHistoryCapturedRef={props.drag3dHistoryCapturedRef}
          truss3dFocusRequestVersion={props.truss3dFocusRequestVersion}
          truss3dResetRequestVersion={props.truss3dResetRequestVersion}
          handleTruss3dNodesBoxSelect={props.handleTruss3dNodesBoxSelect}
          handleTruss3dShowGridChange={props.handleTruss3dShowGridChange}
          handleTruss3dShowLabelsChange={props.handleTruss3dShowLabelsChange}
          handleTruss3dShowNodesChange={props.handleTruss3dShowNodesChange}
          librarySampleRows={props.librarySampleRows}
          libraryModelRows={props.libraryModelRows}
          libraryJobRows={props.libraryJobRows}
          selectedProjectModels={props.selectedProjectModels}
          openSample={props.openSample}
          openSavedModel={props.openSavedModel}
          openHistoryJob={props.openHistoryJob}
          />,
        )}

        {workspaceChunk(
          props.sidebarSection,
          "workspace.console",
          <WorkbenchConsoleMount
          language={props.language}
          sidebarSection={props.sidebarSection}
          message={props.message}
          importNotice={props.importNotice}
          setImportNotice={props.setImportNotice}
          runtimeRecovery={props.runtimeRecovery}
          systemAlerts={props.systemAlerts}
          setSystemAlerts={props.setSystemAlerts}
          trussDiagnostics={props.trussDiagnostics}
          t={props.t}
          isPlane={props.isPlane}
          isBeam={props.isBeam}
          isTorsion={props.isTorsion}
          isFrameLike={props.isFrameLike}
          isHeatBar={props.isHeatBar}
          isThermalBar={props.isThermalBar}
          isSpring1d={props.isSpring1d}
          isSpring={props.isSpring}
          isSpring2d={props.isSpring2d}
          isSpring3d={props.isSpring3d}
          isHeatPlane={props.isHeatPlane}
          isThermal={props.isThermal}
          isThermalTruss3d={props.isThermalTruss3d}
          isTruss={props.isTruss}
          isTruss3d={props.isTruss3d}
          isAxial={props.isAxial}
          selectedNodeIssues={props.selectedNodeIssues}
          selectedNodeData={props.selectedNodeData}
          selectedPlaneNodeData={props.selectedPlaneNodeData}
          selectedBeamNodeData={props.selectedBeamNodeData}
          selectedTorsionNodeData={props.selectedTorsionNodeData}
          selectedFrameNodeData={props.selectedFrameNodeData}
          selectedThermalNodeData={props.selectedThermalNodeData}
          selectedTruss3dNodeData={props.selectedTruss3dNodeData}
          spring3dModel={props.spring3dModel}
          axialElements={props.axialElements}
          displayTruss3dElements={props.displayTruss3dElements}
          displayTrussElements={props.displayTrussElements}
          planeElements={props.planeElements}
          />,
        )}
      </main>

      <div className="workbench-shell__inspector">
      <WorkbenchPanelResizeHandle panel="inspector" language={props.language} />
      {workspaceChunk(
        props.sidebarSection,
        "workspace.inspector",
        <WorkbenchInspectorMount
        resultRequest={props.resultRequest}
        t={props.t}
        reportScopeLabel={props.currentStudyFamilyLabel}
        reportScopeHint={props.currentStudyFamilyHint}
        currentStudyFamilyLabel={props.currentStudyFamilyLabel}
        currentStudyFamilyHint={props.currentStudyFamilyHint}
        sidebarSection={props.sidebarSection}
        studyKind={props.studyKind}
        language={props.language}
        isPending={props.isPending}
        isFrameLike={props.isFrameLike}
        isThermalFrame={props.isThermalFrame}
        isBeam={props.isBeam}
        isTorsion={props.isTorsion}
        isHeatBar={props.isHeatBar}
        isThermalBar={props.isThermalBar}
        isThermalTruss2d={props.isThermalTruss2d}
        isThermalTruss3d={props.isThermalTruss3d}
        isSpring={props.isSpring}
        isSpring3d={props.isSpring3d}
        isHeatPlane={props.isHeatPlane}
        isHeatPlaneTriangle={props.isHeatPlaneTriangle}
        isThermalPlaneTriangle={props.isThermalPlaneTriangle}
        isThermalPlaneQuad={props.isThermalPlaneQuad}
        canProjectHeatToThermo={props.canProjectHeatToThermo}
        selectedNode={props.selectedNode}
        selectedNodeData={props.selectedNodeData}
        selectedElementData={props.selectedElementData}
        selectedTruss3dNodeData={props.selectedTruss3dNodeData}
        selectedTruss3dElementData={props.selectedTruss3dElementData}
        selectedPlaneNodeData={props.selectedPlaneNodeData}
        selectedPlaneElementData={props.selectedPlaneElementData}
        selectedFrameNodeData={props.selectedFrameNodeData}
        selectedFrameElementData={props.selectedFrameElementData}
        selectedBeamNodeData={props.selectedBeamNodeData}
        selectedBeamElementData={props.selectedBeamElementData}
        selectedTorsionNodeData={props.selectedTorsionNodeData}
        selectedTorsionElementData={props.selectedTorsionElementData}
        selectedThermalNodeData={props.selectedThermalNodeData}
        selectedThermalElementData={props.selectedThermalElementData}
        selectedSpringElementData={props.selectedSpringElementData}
        selectedNodeIssues={props.selectedNodeIssues}
        materialOptions={props.materialOptions}
        materialLabel={props.t.material}
        trussDiagnostics={props.trussDiagnostics}
        trussStability={props.trussStability}
        undoStack={props.undoStack}
        redoStack={props.redoStack}
        job={props.job}
        nodeCount={props.nodeCount}
        tipDisplacement={props.tipDisplacement}
        maxStressValue={props.maxStressValue}
        frameMaxAxialForce={props.frameMaxAxialForce}
        frameMaxShearForce={props.frameMaxShearForce}
        reactionValue={props.reactionValue}
        frameMaxRotationValue={props.frameMaxRotationValue}
        thermalPlaneMaxTemperatureDelta={props.thermalPlaneMaxTemperatureDelta}
        thermalFrameMaxTemperatureDelta={props.thermalFrameMaxTemperatureDelta}
        thermalFrameMaxTemperatureGradient={props.thermalFrameMaxTemperatureGradient}
        thermalBeamMaxTemperatureGradient={props.thermalBeamMaxTemperatureGradient}
        planeHotspotFieldLabel={props.planeHotspotFieldLabel}
        planeHotspotElements={props.planeHotspotElements}
        planeThermalRows={props.planeThermalRows}
        frameHotspotFieldLabel={props.frameHotspotFieldLabel}
        frameHotspotElements={props.frameHotspotElements}
        frameForceRows={props.frameForceRows}
        planeHotspotLimit={props.planeHotspotLimit}
        heartbeatStatusValue={props.heartbeatStatusValue}
        heartbeatTone={props.heartbeatToneValue}
        translatedFailureReason={props.translatedFailureReason}
        jobIsActive={props.jobIsActive}
        activeFrameLikeResult={props.activeFrameLikeResult}
        activeBeamLikeResult={props.activeBeamLikeResult}
        torsionResult={props.torsionResult}
        activePlaneInputModel={props.activePlaneInputModel}
        planeModel={props.planeModel}
        activeFrameLikeModel={props.activeFrameLikeModel}
        activeBeamLikeModel={props.activeBeamLikeModel}
        trussModel={props.trussModel}
        thermalTrussModel={props.thermalTrussModel}
        truss3dModel={props.truss3dModel}
        thermalTruss3dModel={props.thermalTruss3dModel}
        spring3dModel={props.spring3dModel}
        onUpdateSelectedNode={props.updateSelectedNode}
        onUpdateSelectedElement={props.updateSelectedElement}
        onAssignSelectedElementMaterial={props.assignSelectedElementMaterial}
        onUpdateSelectedTruss3dNode={props.updateSelectedTruss3dNode}
        onUpdateSelectedTruss3dElement={props.updateSelectedTruss3dElement}
        onAssignSelectedTruss3dElementMaterial={props.assignSelectedTruss3dElementMaterial}
        onUpdateSelectedPlaneNode={props.updateSelectedPlaneNode}
        onUpdateSelectedPlaneElement={props.updateSelectedPlaneElement}
        onAssignSelectedPlaneElementMaterial={props.assignSelectedPlaneElementMaterial}
        onUpdateSelectedFrameNode={props.updateSelectedFrameNode}
        onUpdateSelectedFrameElement={props.updateSelectedFrameElement}
        onAssignSelectedFrameElementMaterial={props.assignSelectedFrameElementMaterial}
        applyTrussSuggestion={(suggestionId: string) => {
          const suggestion = props.trussDiagnostics?.suggestions.find((entry: { id: string }) => entry.id === suggestionId);
          if (suggestion) props.applyTrussSuggestion(suggestion);
        }}
        handleUndo={props.handleUndo}
        handleRedo={props.handleRedo}
        cancelCurrentJob={props.cancelCurrentJob}
        downloadResultJson={props.downloadResultJson}
        downloadResultCsv={props.downloadResultCsv}
        projectHeatToThermoLabel={props.t.projectHeatToThermo}
        projectHeatToThermoStudy={props.projectHeatToThermoStudy}
        downloadPlaneHotspotSummary={props.downloadPlaneHotspotSummary}
        downloadFrameHotspotSummary={props.downloadFrameHotspotSummary}
        downloadFrameForceSummary={props.downloadFrameForceSummary}
        setSidebarSection={props.setSidebarSection}
        setModelTab={props.setModelTab}
        setSelectedElement={props.setSelectedElement}
        setSelectedNode={props.setSelectedNode}
        setFocusedPlaneElement={props.setFocusedPlaneElement}
        setFocusedFrameElement={props.setFocusedFrameElement}
        setPlaneHotspotLimit={props.setPlaneHotspotLimit}
        />,
      )}
      </div>
    </>
  );
}

function workspaceChunk(
  activeSection: SidebarSection,
  chunkId: WorkbenchUiChunkId,
  children: ReactNode,
) {
  const chunkAttrs = buildWorkbenchUiChunkRuntimeAttrs(activeSection, chunkId);
  return (
    <Suspense fallback={<WorkspaceChunkFallback chunkId={chunkId} chunkAttrs={chunkAttrs} />}>
      <div
        className="workbench-ui-chunk"
        {...chunkAttrs}
      >
        {children}
      </div>
    </Suspense>
  );
}

function WorkspaceChunkFallback({
  chunkId,
  chunkAttrs,
}: {
  chunkId: WorkbenchUiChunkId;
  chunkAttrs: ReturnType<typeof buildWorkbenchUiChunkRuntimeAttrs>;
}) {
  return (
    <div
      className="panel"
      data-workbench-ui-chunk-loading="true"
      {...chunkAttrs}
    >
      <p className="muted-copy">Loading {chunkId}...</p>
    </div>
  );
}
