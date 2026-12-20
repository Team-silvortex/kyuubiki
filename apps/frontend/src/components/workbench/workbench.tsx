"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import { arrange, DOCK_LAYOUT_KEY, presetState, readArrangement, reveal, type DockPreset, type DockState } from "./workbench-dock-layout";

import { useWorkbenchCoreComposition } from "@/components/workbench/workbench-core-composition";
import { WorkbenchAppRail } from "@/components/workbench/workbench-app-rail";
import { ModelInspectionProvider } from "./model/workbench-model-inspection";
import { BeamPilotProvider } from "./model/workbench-beam-pilot";
import { WorkbenchCommandPalette } from "./workbench-command-palette";
import { WorkbenchMainShellMount } from "@/components/workbench/workbench-main-shell-mount";
import { useWorkbenchRootState } from "@/components/workbench/workbench-root-state";
import { WorkbenchShellFrame } from "@/components/workbench/workbench-shell-frame";
import { WorkbenchSidebarPanel } from "@/components/workbench/workbench-sidebar-panel";
import {
  cancelJob,
  resolvePlaneQuad2dJobInput,
  resolvePlaneTriangle2dJobInput,
  resolveTruss2dJobInput,
  resolveTruss3dJobInput,
} from "@/lib/api";
import { downloadTextFile } from "@/components/workbench/workbench-file-helpers";
import { workbenchProjectLibraryBackendService } from "@/lib/workbench/project-library-backend-service";

export function Workbench() {
  const rootState = useWorkbenchRootState();
  const [docks, setDocks] = useState(() => arrange("split"));
  const [resultRequest, setResultRequest] = useState(0);
  useLayoutEffect(() => {
    try { setDocks(arrange(readArrangement(localStorage.getItem(DOCK_LAYOUT_KEY)))); }
    catch { /* Storage is optional in embedded browsers. */ }
  }, []);

  const commitDocks = useCallback((state: DockState) => {
    setDocks(state);
    // Restore geometry only. Never replay an action or reopen a project from storage.
    try {
      if (state.layout === "split") localStorage.removeItem(DOCK_LAYOUT_KEY);
      else localStorage.setItem(DOCK_LAYOUT_KEY, state.layout);
    } catch { /* Keep the layout in memory. */ }
  }, []);

  function revealTools() {
    setDocks(current => reveal(current, "sidebar"));
  }

  const { sidebarMountProps, mainShellMountProps, meshEdits } = useWorkbenchCoreComposition({
    rootState,
    createProject: workbenchProjectLibraryBackendService.createProject,
    createModel: workbenchProjectLibraryBackendService.createModel,
    createModelVersion: workbenchProjectLibraryBackendService.createModelVersion,
    updateModelVersion: workbenchProjectLibraryBackendService.updateModelVersion,
    fetchModel: workbenchProjectLibraryBackendService.fetchModel,
    fetchModelVersion: workbenchProjectLibraryBackendService.fetchModelVersion,
    updateProject: workbenchProjectLibraryBackendService.updateProject,
    deleteProject: workbenchProjectLibraryBackendService.deleteProject,
    updateModel: workbenchProjectLibraryBackendService.updateModel,
    deleteModel: workbenchProjectLibraryBackendService.deleteModel,
    deleteModelVersion: workbenchProjectLibraryBackendService.deleteModelVersion,
    fetchModelVersions: workbenchProjectLibraryBackendService.fetchModelVersions,
    cancelJob,
    resolveTruss2dJobInput,
    resolveTruss3dJobInput,
    resolvePlaneQuad2dJobInput,
    resolvePlaneTriangle2dJobInput,
    downloadTextFile,
  });

  // Scripted navigation must reveal the requested tool just like a tab click.
  useLayoutEffect(revealTools, [sidebarMountProps.sidebarSection, mainShellMountProps.modelTab, mainShellMountProps.modelToolsPage]);

  function openPreset(task: DockPreset) {
    commitDocks(presetState(task));
    if (task === "result") {
      setResultRequest(request => request + 1);
      return;
    }
    sidebarMountProps.onSidebarSectionChange(task);
    if (task === "model") mainShellMountProps.setModelToolsPage("studio");
  }

  return (
    <BeamPilotProvider source={mainShellMountProps}>
    <ModelInspectionProvider source={mainShellMountProps} workspace={rootState.workspaceState} language={rootState.language}
      meshEdits={meshEdits}
      materialsLabel={rootState.t.modelMaterialsPage}
      reveal={() => setDocks(current => reveal(current, "inspector"))}
      openTool={page => {
        mainShellMountProps.setModelTab("tools");
        mainShellMountProps.setModelToolsPage(page);
        revealTools();
      }}>
    <WorkbenchShellFrame
      docks={docks}
      onToggleDock={dock => setDocks(current => current[dock] ? { ...current, [dock]: false } : reveal(current, dock))}
      onCommitDocks={commitDocks}
      onTask={openPreset}
      tasks={{
        model: rootState.t.immersiveModel, study: rootState.t.sections.study,
        result: rootState.t.result, store: rootState.t.sections.store,
      }}
      language={rootState.language}
      sidebarSection={sidebarMountProps.sidebarSection}
      rail={<>
        <WorkbenchAppRail
          shortTitle={sidebarMountProps.shortTitle}
          railItems={sidebarMountProps.railItems}
          sidebarSection={sidebarMountProps.sidebarSection}
          onSidebarSectionChange={section => {
            revealTools();
            sidebarMountProps.onSidebarSectionChange(section);
          }}
          assistantLabel={sidebarMountProps.assistantLabel}
          assistantOpen={sidebarMountProps.assistantOpen}
          onAssistantToggle={sidebarMountProps.onAssistantToggle}
        />
        <WorkbenchCommandPalette t={rootState.t} language={rootState.language} />
      </>}
      sidebar={
        <WorkbenchSidebarPanel
          shortTitle={sidebarMountProps.shortTitle}
          roleLabel={sidebarMountProps.roleLabel}
          title={sidebarMountProps.title}
          subtitle={sidebarMountProps.subtitle}
          sidebarSection={sidebarMountProps.sidebarSection}
          studySection={sidebarMountProps.studySection}
          modelSection={sidebarMountProps.modelSection}
          workflowSection={sidebarMountProps.workflowSection}
          storeSection={sidebarMountProps.storeSection}
          librarySection={sidebarMountProps.librarySection}
          systemSection={sidebarMountProps.systemSection}
        />
      }
      workspace={<WorkbenchMainShellMount {...mainShellMountProps}
        resultRequest={resultRequest}
        onRevealTools={revealTools}
        onRevealInspector={() => {
          setDocks(current => reveal(current, "inspector"));
          setResultRequest(request => request + 1);
        }} />}
    />
    </ModelInspectionProvider>
    </BeamPilotProvider>
  );
}
