"use client";

import { useEffect, useRef } from "react";
import { exitWorkbenchViewportFullscreen, isWorkbenchViewportFullscreen, workbenchFullscreenEvents } from "@/components/workbench/workbench-fullscreen";
import { isSpatialStudy } from "./workbench-admin-context";
import { heartbeatTone } from "@/components/workbench/workbench-result-helpers";
import { buildWorkbenchGovernanceEnforcementPlan, buildWorkbenchGovernanceRuntimeDiagnostics } from "@/lib/workbench/governance";
import type {
  BeamResultField,
  FrameResultField,
  StudyKind,
  SystemPanelTab,
} from "@/components/workbench/workbench-types";
import type { FrontendRuntimeMode, JobEnvelope, ProjectRecord, ProtocolAgentDescriptor } from "@/lib/api";

export function useWorkbenchRuntimeGuards(params: {
  beamResultField: BeamResultField;
  focusedFrameElement: number | null;
  focusedPlaneElement: number | null;
  immersiveGuardrails: boolean;
  immersiveViewport: boolean;
  job: JobEnvelope["job"] | null;
  language: string;
  frameResultField: FrameResultField;
  frontendRuntimeMode: FrontendRuntimeMode;
  directMeshEndpointsText: string;
  controlPlaneApiToken: string;
  clusterApiToken: string;
  directMeshApiToken: string;
  protocolAgents: ProtocolAgentDescriptor[];
  projects: ProjectRecord[];
  selectedProjectId: string | null;
  setAssistantWindowOpen: (value: boolean) => void;
  setBeamResultField: (value: BeamResultField) => void;
  setFocusedFrameElement: (value: number | null) => void;
  setFocusedPlaneElement: (value: number | null) => void;
  setFrameResultField: (value: FrameResultField) => void;
  setFrontendRuntimeMode: (value: FrontendRuntimeMode) => void;
  setImmersiveHelpDrawerOpen: (value: boolean) => void;
  setImmersiveToolDrawerOpen: (value: boolean) => void;
  setImmersiveViewport: (value: boolean) => void;
  setMessage: (value: string) => void;
  setProjectDescriptionDraft: (value: string) => void;
  setProjectNameDraft: (value: string) => void;
  setSystemPanelTab: (value: SystemPanelTab) => void;
  studyKind: StudyKind;
  systemPanelTab: SystemPanelTab;
  t: {
    defaultProject: string;
    initialFailed: string;
  };
  viewportPanelRef: React.RefObject<HTMLElement | null>;
}) {
  const {
    beamResultField,
    focusedFrameElement,
    focusedPlaneElement,
    immersiveGuardrails,
    immersiveViewport,
    job,
    language,
    frameResultField,
    frontendRuntimeMode,
    directMeshEndpointsText,
    controlPlaneApiToken,
    clusterApiToken,
    directMeshApiToken,
    protocolAgents,
    projects,
    selectedProjectId,
    setAssistantWindowOpen,
    setBeamResultField,
    setFocusedFrameElement,
    setFocusedPlaneElement,
    setFrameResultField,
    setFrontendRuntimeMode,
    setImmersiveHelpDrawerOpen,
    setImmersiveToolDrawerOpen,
    setImmersiveViewport,
    setMessage,
    setProjectDescriptionDraft,
    setProjectNameDraft,
    setSystemPanelTab,
    studyKind,
    systemPanelTab,
    t,
    viewportPanelRef,
  } = params;

  const staleHeartbeatAlertedRef = useRef<string | null>(null);
  const governanceDowngradeSignatureRef = useRef<string | null>(null);
  const dragHistoryCapturedRef = useRef(false);
  const drag3dHistoryCapturedRef = useRef(false);
  const dragFrameRef = useRef<number | null>(null);
  const pendingDragPointRef = useRef<{ x: number; y: number } | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const resultRefreshSeqRef = useRef(0);
  const jobPollTokenRef = useRef(0);

  useEffect(() => {
    const diagnostics = buildWorkbenchGovernanceRuntimeDiagnostics({
      frontendRuntimeMode,
      directMeshEndpointsText,
      protocolAgents,
      controlPlaneApiToken,
      clusterApiToken,
      directMeshApiToken,
    });
    const enforcement = buildWorkbenchGovernanceEnforcementPlan({
      frontendRuntimeMode,
      diagnostics,
    });
    const signature = `${frontendRuntimeMode}:${diagnostics.driftLabel}:${diagnostics.exposureLabel}:${diagnostics.visibleRuntimeModes.join(",")}`;

    if (!enforcement.shouldDowngrade) {
      governanceDowngradeSignatureRef.current = null;
      return;
    }
    if (governanceDowngradeSignatureRef.current === signature) return;

    governanceDowngradeSignatureRef.current = signature;
    setFrontendRuntimeMode(enforcement.nextFrontendRuntimeMode);
    setSystemPanelTab("runtime");
    setMessage(
      language === "zh"
        ? `检测到治理风险，已自动降级到中心调度安全模式: ${enforcement.reason ?? "runtime drift"}。`
        : language === "ja"
          ? `ガバナンス上のリスクを検出したため、オーケストレーション安全モードへ自動降格しました: ${enforcement.reason ?? "runtime drift"}。`
          : `Governance risk detected. Automatically downgraded to orchestrated safe mode: ${enforcement.reason ?? "runtime drift"}.`,
    );
  }, [
    clusterApiToken,
    controlPlaneApiToken,
    directMeshApiToken,
    directMeshEndpointsText,
    frontendRuntimeMode,
    language,
    protocolAgents,
    setFrontendRuntimeMode,
    setMessage,
    setSystemPanelTab,
  ]);

  useEffect(() => {
    if (systemPanelTab === "assistant") {
      setAssistantWindowOpen(true);
      setSystemPanelTab("config");
    }
  }, [setAssistantWindowOpen, setSystemPanelTab, systemPanelTab]);

  useEffect(() => {
    if (!job?.job_id) {
      staleHeartbeatAlertedRef.current = null;
      return;
    }

    const tone = heartbeatTone(job);
    if (tone === "stale") {
      if (staleHeartbeatAlertedRef.current !== job.job_id) {
        staleHeartbeatAlertedRef.current = job.job_id;
        setMessage(
          language === "zh"
            ? `任务 ${job.job_id.slice(0, 8)} 心跳已过期，请检查 agent 或考虑取消任务。`
            : `Job ${job.job_id.slice(0, 8)} heartbeat is stale. Check the agent or consider cancelling the run.`,
        );
      }
      return;
    }

    if (staleHeartbeatAlertedRef.current === job.job_id) {
      staleHeartbeatAlertedRef.current = null;
    }
  }, [job, language, setMessage]);

  useEffect(() => {
    if (studyKind === "torsion_1d" && frameResultField === "max_combined_stress") {
      setFrameResultField("max_bending_stress");
    }
    if (
      studyKind !== "thermal_frame_2d" &&
      (frameResultField === "average_temperature_delta" ||
        frameResultField === "temperature_gradient_y" ||
        frameResultField === "thermal_curvature")
    ) {
      setFrameResultField("max_combined_stress");
    }
  }, [frameResultField, setFrameResultField, studyKind]);

  useEffect(() => {
    if (
      studyKind !== "thermal_beam_1d" &&
      (beamResultField === "temperature_gradient_y" || beamResultField === "thermal_curvature")
    ) {
      setBeamResultField("max_bending_stress");
    }
  }, [beamResultField, setBeamResultField, studyKind]);

  useEffect(() => {
    return () => {
      if (dragFrameRef.current !== null) {
        window.cancelAnimationFrame(dragFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      jobPollTokenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setImmersiveViewport(isWorkbenchViewportFullscreen(document, viewportPanelRef.current));
    };

    const target = viewportPanelRef.current;
    for (const event of workbenchFullscreenEvents) document.addEventListener(event, handleFullscreenChange);
    return () => {
      for (const event of workbenchFullscreenEvents) document.removeEventListener(event, handleFullscreenChange);
      void exitWorkbenchViewportFullscreen(document, target).catch(() => undefined);
    };
  }, [setImmersiveViewport, viewportPanelRef]);

  useEffect(() => {
    if (isSpatialStudy(studyKind)) return;

    setImmersiveToolDrawerOpen(false);
    setImmersiveHelpDrawerOpen(false);

    if (immersiveViewport) {
      setImmersiveViewport(false);
    }

    void exitWorkbenchViewportFullscreen(document, viewportPanelRef.current).catch(() => undefined);
  }, [
    immersiveViewport,
    setImmersiveHelpDrawerOpen,
    setImmersiveToolDrawerOpen,
    setImmersiveViewport,
    studyKind,
    viewportPanelRef,
  ]);

  useEffect(() => {
    if (!immersiveViewport || !immersiveGuardrails) {
      document.documentElement.classList.remove("immersive-guardrails");
      return;
    }

    const editing = (event: Event) => event.target instanceof Element &&
      Boolean(event.target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']"));
    const stopEvent = (event: Event) => {
      if (editing(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const handleKeydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && ["a", "c", "p", "s", "u", "v", "x"].includes(event.key.toLowerCase())) {
        stopEvent(event);
      }
    };

    document.documentElement.classList.add("immersive-guardrails");
    document.addEventListener("contextmenu", stopEvent, true);
    document.addEventListener("copy", stopEvent, true);
    document.addEventListener("cut", stopEvent, true);
    document.addEventListener("paste", stopEvent, true);
    document.addEventListener("selectstart", stopEvent, true);
    document.addEventListener("dragstart", stopEvent, true);
    document.addEventListener("keydown", handleKeydown, true);

    return () => {
      document.documentElement.classList.remove("immersive-guardrails");
      document.removeEventListener("contextmenu", stopEvent, true);
      document.removeEventListener("copy", stopEvent, true);
      document.removeEventListener("cut", stopEvent, true);
      document.removeEventListener("paste", stopEvent, true);
      document.removeEventListener("selectstart", stopEvent, true);
      document.removeEventListener("dragstart", stopEvent, true);
      document.removeEventListener("keydown", handleKeydown, true);
    };
  }, [immersiveViewport, immersiveGuardrails]);

  useEffect(() => {
    const selectedProject = projects.find((project) => project.project_id === selectedProjectId) ?? null;

    if (selectedProject) {
      setProjectNameDraft(selectedProject.name);
      setProjectDescriptionDraft(selectedProject.description ?? "");
    } else if (projects.length === 0) {
      setProjectNameDraft(t.defaultProject);
      setProjectDescriptionDraft("");
    }
  }, [
    projects,
    selectedProjectId,
    setProjectDescriptionDraft,
    setProjectNameDraft,
    t.defaultProject,
  ]);

  useEffect(() => {
    if (focusedPlaneElement === null) return;

    const timeout = window.setTimeout(() => {
      setFocusedPlaneElement(null);
    }, 1400);

    return () => window.clearTimeout(timeout);
  }, [focusedPlaneElement, setFocusedPlaneElement]);

  useEffect(() => {
    if (focusedFrameElement === null) return;

    const timeout = window.setTimeout(() => {
      setFocusedFrameElement(null);
    }, 1400);

    return () => window.clearTimeout(timeout);
  }, [focusedFrameElement, setFocusedFrameElement]);

  return {
    canvasStageRef,
    drag3dHistoryCapturedRef,
    dragFrameRef,
    dragHistoryCapturedRef,
    jobPollTokenRef,
    pendingDragPointRef,
    resultRefreshSeqRef,
    staleHeartbeatAlertedRef,
  };
}
