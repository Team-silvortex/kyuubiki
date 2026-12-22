"use client";

import { useRef, useState, useTransition } from "react";
import { createWorkbenchEditorHistory } from "./workbench-editor-history";
import { useWorkbenchResultBinding } from "./workbench-result-state";
import { copyByLanguage } from "@/components/workbench/workbench-copy";
import { useWorkbenchRuntimeGuards } from "@/components/workbench/workbench-runtime-guards";
import { useWorkbenchShellState } from "@/components/workbench/workbench-shell-state";
import {
  EMPTY_WORKBENCH_RUNTIME_RECOVERY_STATE,
} from "@/components/workbench/workbench-runtime-recovery";
import { useWorkbenchWorkspaceState } from "@/components/workbench/workbench-workspace-state";
import type { HealthPayload, ProtocolAgentDescriptor } from "@/lib/api";

export function useWorkbenchRootState() {
  const workspaceState = useWorkbenchWorkspaceState({
    defaultLoadedModelName: copyByLanguage.en.defaultModel,
    defaultMessage: copyByLanguage.en.initialLoaded,
    defaultProjectLabel: copyByLanguage.en.defaultProject,
  });

  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [protocolAgents, setProtocolAgents] = useState<ProtocolAgentDescriptor[]>([]);
  const [runtimeRecovery, setRuntimeRecovery] = useState(EMPTY_WORKBENCH_RUNTIME_RECOVERY_STATE);

  const shellState = useWorkbenchShellState({
    studyKind: workspaceState.studyKind,
    setLoadedModelName: workspaceState.setLoadedModelName,
    setMessage: workspaceState.setMessage,
  });
  useWorkbenchResultBinding(workspaceState, shellState);

  const [isPending, startTransition] = useTransition();
  const viewportPanelRef = useRef<HTMLElement | null>(null);
  const runtimeGuards = useWorkbenchRuntimeGuards({
    beamResultField: workspaceState.beamResultField,
    focusedFrameElement: workspaceState.focusedFrameElement,
    focusedPlaneElement: workspaceState.focusedPlaneElement,
    immersiveGuardrails: shellState.immersiveGuardrails,
    immersiveViewport: shellState.immersiveViewport,
    job: workspaceState.job,
    language: shellState.language,
    frameResultField: workspaceState.frameResultField,
    frontendRuntimeMode: shellState.frontendRuntimeMode,
    directMeshEndpointsText: shellState.directMeshEndpointsText,
    controlPlaneApiToken: shellState.controlPlaneApiToken,
    clusterApiToken: shellState.clusterApiToken,
    directMeshApiToken: shellState.directMeshApiToken,
    protocolAgents,
    projects: workspaceState.projects,
    selectedProjectId: workspaceState.selectedProjectId,
    setAssistantWindowOpen: shellState.setAssistantWindowOpen,
    setBeamResultField: workspaceState.setBeamResultField,
    setFocusedFrameElement: workspaceState.setFocusedFrameElement,
    setFocusedPlaneElement: workspaceState.setFocusedPlaneElement,
    setFrameResultField: workspaceState.setFrameResultField,
    setFrontendRuntimeMode: shellState.setFrontendRuntimeMode,
    setImmersiveHelpDrawerOpen: shellState.setImmersiveHelpDrawerOpen,
    setImmersiveToolDrawerOpen: shellState.setImmersiveToolDrawerOpen,
    setImmersiveViewport: shellState.setImmersiveViewport,
    setMessage: workspaceState.setMessage,
    setProjectDescriptionDraft: workspaceState.setProjectDescriptionDraft,
    setProjectNameDraft: workspaceState.setProjectNameDraft,
    setSystemPanelTab: workspaceState.setSystemPanelTab,
    studyKind: workspaceState.studyKind,
    systemPanelTab: workspaceState.systemPanelTab,
    t: shellState.t,
    viewportPanelRef,
  });

  const jobIsActive =
    workspaceState.job?.status === "queued" ||
    workspaceState.job?.status === "preprocessing" ||
    workspaceState.job?.status === "partitioning" ||
    workspaceState.job?.status === "solving" ||
    workspaceState.job?.status === "postprocessing";

  return {
    workspaceState,
    editorHistory: createWorkbenchEditorHistory(workspaceState, shellState.t),
    shellState,
    health,
    setHealth,
    protocolAgents,
    setProtocolAgents,
    runtimeRecovery,
    setRuntimeRecovery,
    isPending,
    startTransition,
    viewportPanelRef,
    jobIsActive,
    runtimeGuards,
  };
}

export type WorkbenchRootState = ReturnType<typeof useWorkbenchRootState>;
