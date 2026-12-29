"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { SpatialObserver, SpatialResultInspection, type SpatialObservation } from "./workbench-spatial-observation";
import { useWorkbenchAutomationHost, type WorkbenchFollowProps } from "./workbench-automation-host";
import { WorkbenchHeadlessHost, useWorkbenchStudyHost } from "./workbench-study-host";
import type { WorkbenchServices } from "./workbench-controller-services";
import type { InspectorRequest, ResultPage } from "./workbench-inspector-types";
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

export type { EditorFollowHandle, EditorObservation } from "./workbench-automation-host";

export function Workbench({ services, ...host }: WorkbenchFollowProps & { services?: WorkbenchServices } = {}) {
  // A followed study has exactly one model owner, even after handback.
  const standalone = !host.follow;
  const rootState = useWorkbenchRootState();
  const [docks, setDocks] = useState(() => arrange("split"));
  const [inspectorRequest, setInspectorRequest] = useState<InspectorRequest>();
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

  const { sidebarMountProps, mainShellMountProps, meshEdits, automation, onEditIntent,
    studyExchange, documents, headlessWorkflow } = useWorkbenchCoreComposition(rootState, services);

  // Scripted navigation must reveal the requested tool just like a tab click.
  useLayoutEffect(revealTools, [sidebarMountProps.sidebarSection, mainShellMountProps.modelTab, mainShellMountProps.modelToolsPage]);

  const spatial=useRef<SpatialObservation|null>(null);
  function revealInspector(result: boolean, resultPage?: ResultPage) {
    setDocks(current => reveal(current, "inspector"));
    setInspectorRequest({ page: result ? "result" : "properties", resultPage });
  }
  const headlessHost = useWorkbenchStudyHost(
    standalone, studyExchange, documents, headlessWorkflow, () => revealInspector(true, "details"),
  );
  useWorkbenchAutomationHost({
    ...automation,
    openStudyExchange: headlessHost.exchange?.open,
    spatial,
    revealTools,
    revealInspector,
  }, host);

  const inspecting = host.reviewSpatialResult === true && inspectorRequest?.page === "result";
  // Study and Studio share a workspace rail, but only Studio is a geometry editor.
  const reviewingStudy = mainShellMountProps.modelTab === "tools" &&
    mainShellMountProps.modelToolsPage === "study" && !mainShellMountProps.immersiveViewport;
  function openPreset(task: DockPreset) {
    commitDocks(presetState(task));
    if (task === "result") {
      setInspectorRequest({ page: "result" });
      return;
    }
    if (task === "model" && inspecting) setInspectorRequest({ page: "properties" });
    sidebarMountProps.onSidebarSectionChange(task);
    if (task === "model") mainShellMountProps.setModelToolsPage("studio");
  }

  const shell = (
    <ModelInspectionProvider source={mainShellMountProps} workspace={rootState.workspaceState} language={rootState.shellState.language}
      meshEdits={meshEdits}
      materialsLabel={rootState.shellState.t.modelMaterialsPage}
      reveal={() => setDocks(current => reveal(current, "inspector"))}
      openTool={page => {
        mainShellMountProps.setModelTab("tools");
        mainShellMountProps.setModelToolsPage(page);
        revealTools();
      }}>
    <WorkbenchShellFrame
      onEditIntent={onEditIntent}
      docks={docks}
      onToggleDock={dock => setDocks(current => current[dock] ? { ...current, [dock]: false } : reveal(current, dock))}
      onCommitDocks={commitDocks}
      onTask={openPreset}
      tasks={{
        model: rootState.shellState.t.immersiveModel, study: rootState.shellState.t.sections.study,
        result: rootState.shellState.t.result, store: rootState.shellState.t.sections.store,
      }}
      language={rootState.shellState.language}
      sidebarSection={sidebarMountProps.sidebarSection}
      rail={<>
        <WorkbenchAppRail
          shortTitle={sidebarMountProps.shortTitle}
          railItems={sidebarMountProps.railItems}
          sidebarSection={sidebarMountProps.sidebarSection}
          onSidebarSectionChange={section => {
            revealTools();
            if (section === "model" && inspecting) setInspectorRequest({ page: "properties" });
            sidebarMountProps.onSidebarSectionChange(section);
          }}
        />
        <WorkbenchCommandPalette t={rootState.shellState.t} language={rootState.shellState.language} />
      </>}
      sidebar={
        <WorkbenchHeadlessHost.Provider value={headlessHost}>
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
        </WorkbenchHeadlessHost.Provider>
      }
      workspace={<SpatialObserver.Provider value={spatial}>
        <SpatialResultInspection.Provider value={inspecting || reviewingStudy}>
          <WorkbenchMainShellMount {...mainShellMountProps}
            standalone={standalone}
            inspectorRequest={inspectorRequest}
            onRevealTools={revealTools}
            onRevealInspector={() => {
              setDocks(current => reveal(current, "inspector"));
              setInspectorRequest({ page: "result" });
            }} />
        </SpatialResultInspection.Provider>
      </SpatialObserver.Provider>}
    />
    </ModelInspectionProvider>
  );
  return standalone ? <BeamPilotProvider source={mainShellMountProps}>{shell}</BeamPilotProvider> : shell;
}
