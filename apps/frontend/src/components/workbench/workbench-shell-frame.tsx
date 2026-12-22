"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { installWorkbenchPanelLayout } from "./workbench-panel-layout-runtime";
import { WorkbenchPanelResizeHandle } from "./workbench-panel-resize-handle";
import { WorkbenchDockSwitches } from "./workbench-dock-switches";
import { WorkbenchDockMenu } from "./workbench-dock-menu";
import { arrange, isGrouped, type DockPreset, type DockState } from "./workbench-dock-layout";
import { installDockDrag } from "./workbench-dock-drag";
import type { ReactNode } from "react";
import { createWorkbenchUiStreamingRuntime } from "@/components/workbench/workbench-ui-streaming-runtime";
import {
  buildWorkbenchResolutionStyleVars,
  resolveWorkbenchResolutionAdaptation,
} from "@/components/workbench/workbench-resolution-adaptation";
import type { WorkbenchResolutionAdaptation } from "@/components/workbench/workbench-resolution-adaptation";
import type { SidebarSection } from "@/components/workbench/workbench-types";

type WorkbenchShellFrameProps = {
  onEditIntent: () => void;
  assistantOverlay?: ReactNode;
  rail: ReactNode;
  sidebarSection: SidebarSection;
  sidebar: ReactNode;
  workspace: ReactNode;
  docks: DockState;
  onToggleDock: (dock: "sidebar" | "inspector") => void;
  onCommitDocks: (state: DockState) => void;
  tasks: Record<DockPreset, string>;
  onTask: (task: DockPreset) => void;
  language?: string;
};

export function WorkbenchShellFrame({
  onEditIntent,
  assistantOverlay,
  rail,
  sidebarSection,
  sidebar,
  workspace,
  docks,
  onToggleDock,
  onCommitDocks,
  tasks,
  onTask,
  language,
}: WorkbenchShellFrameProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [resolution, setResolution] = useState<WorkbenchResolutionAdaptation>(() =>
    resolveWorkbenchResolutionAdaptation({ width: 1440, height: 900 }),
  );
  const [fullscreen, setFullscreen] = useState(false);
  const uiStreamingRuntime = createWorkbenchUiStreamingRuntime(sidebarSection);
  const resolutionStyleVars = buildWorkbenchResolutionStyleVars(resolution);
  const layout = resolution.shouldStackPanels ? "split" : docks.layout;

  useLayoutEffect(() => {
    if (shellRef.current) return installWorkbenchPanelLayout(shellRef.current);
  }, []);

  useLayoutEffect(() => {
    if (shellRef.current && !resolution.shouldStackPanels) {
      return installDockDrag(shellRef.current, layout, onCommitDocks);
    }
  }, [resolution.shouldStackPanels, layout, onCommitDocks, sidebarSection, docks.sidebar, docks.inspector]);

  useLayoutEffect(() => {
    if (typeof window === "undefined") return undefined;

    const syncWindowState = () => {
      setResolution(
        resolveWorkbenchResolutionAdaptation({
          width: window.innerWidth,
          height: window.innerHeight,
        }),
      );
      setFullscreen(Boolean(document.fullscreenElement));
    };

    syncWindowState();
    window.addEventListener("resize", syncWindowState);
    document.addEventListener("fullscreenchange", syncWindowState);
    return () => {
      window.removeEventListener("resize", syncWindowState);
      document.removeEventListener("fullscreenchange", syncWindowState);
    };
  }, []);

  return (
    <div
      ref={shellRef}
      className="workbench-shell"
      lang={language}
      data-workbench-automation-contract="v1"
      data-workbench-shell="root"
      data-workbench-shell-extensible="false"
      data-workbench-section={sidebarSection}
      data-dock-layout={layout}
      data-dock-grouped={isGrouped(layout)}
      data-tools-hidden={!resolution.shouldStackPanels && !docks.sidebar}
      data-properties-hidden={!resolution.shouldStackPanels && !docks.inspector}
      onInputCapture={onEditIntent}
      onClickCapture={event => {
        if (event.target instanceof Element && event.target.closest("[data-workbench-layout-reset]")) onCommitDocks(arrange("split"));
      }}
      data-workbench-window-mode={resolution.windowMode}
      data-workbench-viewport-profile={resolution.profile}
      data-workbench-compact-chrome={resolution.shouldCompactChrome ? "true" : "false"}
      data-workbench-stack-panels={resolution.shouldStackPanels ? "true" : "false"}
      data-workbench-scrollable-shell={resolution.shouldUseScrollableShell ? "true" : "false"}
      data-workbench-fullscreen={fullscreen ? "true" : "false"}
      {...uiStreamingRuntime.shellAttrs}
      style={resolutionStyleVars}
    >
      {assistantOverlay}
      <div className="workbench-shell__rail">
        {rail}
        {!resolution.shouldStackPanels && (
          <WorkbenchDockMenu language={language ?? "en"} layout={layout} tasks={tasks} onTask={onTask}
            onLayout={mode => onCommitDocks(arrange(mode, docks.inspector && !docks.sidebar ? "inspector" : "sidebar"))} />
        )}
        {!resolution.shouldStackPanels && (
          <WorkbenchDockSwitches language={language} docks={docks} toggle={onToggleDock} />
        )}
      </div>
      {isGrouped(layout) && (docks.sidebar || docks.inspector) &&
        <WorkbenchDockSwitches language={language} docks={docks} toggle={onToggleDock} grouped />}
      {!resolution.shouldStackPanels && <div className="dock-drop-guide" aria-hidden="true" />}
      <div className="workbench-shell__sidebar">{sidebar}<WorkbenchPanelResizeHandle panel="sidebar" language={language} /></div>
      <div className="workbench-shell__workspace">{workspace}</div>
    </div>
  );
}
