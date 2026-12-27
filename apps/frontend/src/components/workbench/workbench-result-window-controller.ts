"use client";

import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction, type UIEvent as ReactUIEvent } from "react";
import type { WorkbenchAlertItem } from "./workbench-alert-state";
import { dismissWorkbenchAlert, upsertWorkbenchAlert } from "@/components/workbench/workbench-alert-state";
import { strategyResultWindowLimit, type ViewportRenderStrategy } from "@/components/workbench/workbench-render-diagnostics";
import {
  resolveResultWindowStudyKind,
  type ResultWindowGuards,
  type ResultWindowStudyKind as StudyKind,
} from "@/components/workbench/workbench-result-window-kind";
import { type FrontendRuntimeMode, type ResultChunkPayload } from "@/lib/api";
import {
  resolveResultBackendService,
  type WorkbenchResultBackendService,
} from "@/lib/workbench/result-backend-service";
import {
  type ResultWindowState,
  clampChunkOffset,
  loadResultWindow,
  computeResultWindowSize,
  computeVisibleResultWindowOffset,
  RESULT_WINDOW_BASE_SIZE,
  RESULT_WINDOW_THRESHOLD,
} from "@/lib/workbench/result-window";
import { resultPageSize } from "@/lib/workbench/result-backend-service-core";

type UseWorkbenchResultWindowControllerArgs = {
  canvasStageRef: RefObject<HTMLDivElement | null>;
  canvasViewportWidth: number;
  frontendRuntimeMode: FrontendRuntimeMode;
  guards: ResultWindowGuards;
  jobId: string | null;
  requestTimedOutLabel: string;
  pageFailedLabel: string;
  pageRangeLabel: string;
  result: unknown;
  resultWindow: ResultWindowState | null;
  resultWindowLimit: number;
  renderStrategy: ViewportRenderStrategy;
  resultWindowMaxTotal: number;
  resultWindowOffset: number;
  setCanvasViewportWidth: Dispatch<SetStateAction<number>>;
  setMessage: Dispatch<SetStateAction<string>>;
  setSystemAlerts: Dispatch<SetStateAction<WorkbenchAlertItem[]>>;
  setResultWindow: Dispatch<SetStateAction<ResultWindowState | null>>;
  setResultWindowLimit: Dispatch<SetStateAction<number>>;
  setResultWindowOffset: Dispatch<SetStateAction<number>>;
  studyKind: StudyKind;
  resultBackendService?: WorkbenchResultBackendService;
};

export function useWorkbenchResultWindowController({
  canvasStageRef,
  canvasViewportWidth,
  frontendRuntimeMode,
  guards,
  jobId,
  requestTimedOutLabel,
  pageFailedLabel,
  pageRangeLabel,
  result,
  resultWindow,
  resultWindowLimit,
  renderStrategy,
  resultWindowMaxTotal,
  resultWindowOffset,
  setCanvasViewportWidth,
  setMessage,
  setSystemAlerts,
  setResultWindow,
  setResultWindowLimit,
  setResultWindowOffset,
  studyKind,
  resultBackendService = resolveResultBackendService(frontendRuntimeMode),
}: UseWorkbenchResultWindowControllerArgs) {
  const {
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
  } = guards;
  const chunkScrollFrameRef = useRef<number | null>(null);
  const chunkScrollLeftRef = useRef(0);
  const chunkScrollDirectionRef = useRef<-1 | 0 | 1>(0);
  const chunkCacheRef = useRef<Map<string, ResultChunkPayload<Record<string, unknown>>>>(new Map());
  const confirmedPage = useRef<ResultWindowState | null>(null);
  const failedNotice = useRef<string | null>(null);

  useEffect(() => {
    setResultWindow(null);
    setResultWindowOffset(0);
    setResultWindowLimit(strategyResultWindowLimit(RESULT_WINDOW_BASE_SIZE, renderStrategy));
    chunkCacheRef.current.clear();
    confirmedPage.current = null;
    const notice = failedNotice.current;
    if (notice !== null) {
      failedNotice.current = null;
      dismissWorkbenchAlert(setSystemAlerts, "result-window-timeout");
      setMessage(current => current === notice ? "" : current);
    }
  }, [
    jobId,
    result,
    renderStrategy,
    resultBackendService.backendId,
    setMessage,
    setSystemAlerts,
    setResultWindow,
    setResultWindowLimit,
    setResultWindowOffset,
    studyKind,
  ]);

  useEffect(() => {
    return () => {
      if (chunkScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(chunkScrollFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const syncCanvasViewportWidth = () => {
      const nextWidth = canvasStageRef.current?.clientWidth ?? 980;
      setCanvasViewportWidth((current) => (current === nextWidth ? current : nextWidth));
    };

    syncCanvasViewportWidth();
    window.addEventListener("resize", syncCanvasViewportWidth);

    return () => {
      window.removeEventListener("resize", syncCanvasViewportWidth);
    };
  }, [canvasStageRef, setCanvasViewportWidth]);

  useEffect(() => {
    if (!jobId || !result || isAxialResult(result)) {
      dismissWorkbenchAlert(setSystemAlerts, "result-window-timeout");
      setResultWindow(null);
      return;
    }

    const totalNodes = Array.isArray((result as { nodes?: unknown[] }).nodes) ? (result as { nodes: unknown[] }).nodes.length : 0;
    const totalElements = Array.isArray((result as { elements?: unknown[] }).elements)
      ? (result as { elements: unknown[] }).elements.length
      : 0;
    const totalItems = Math.max(totalNodes, totalElements);

    if (totalNodes <= RESULT_WINDOW_THRESHOLD && totalElements <= RESULT_WINDOW_THRESHOLD) {
      dismissWorkbenchAlert(setSystemAlerts, "result-window-timeout");
      setResultWindow(null);
      return;
    }

    const limit = resultPageSize(resultBackendService, strategyResultWindowLimit(
      computeResultWindowSize(totalItems, canvasViewportWidth),
      renderStrategy,
      totalItems,
    ));
    const nextStudyKind = resolveResultWindowStudyKind(result, studyKind, {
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
    });
    let cancelled = false;

    const safeOffset = clampChunkOffset(resultWindowOffset, totalItems, limit);
    // Reverting a failed navigation must not hide the warning or prefetch the failed page again.
    const confirmed = confirmedPage.current;
    if (safeOffset !== resultWindowOffset) {
      setResultWindowOffset(safeOffset);
      return;
    }
    if (confirmed?.offset === safeOffset && confirmed.limit === limit) return;
    const read = (offset: number) => loadResultWindow(resultBackendService, chunkCacheRef.current,
      { jobId, offset, limit, totalNodes, totalElements, studyKind: nextStudyKind }, () => !cancelled,
      result as Pick<ResultWindowState, "nodes" | "elements">);
    (async () => {
      try {
        const page = await read(safeOffset);
        if (!page || cancelled) return;
        confirmedPage.current = page;
        setResultWindowLimit(page.limit);
        dismissWorkbenchAlert(setSystemAlerts, "result-window-timeout");
        setResultWindow(page);
        const notice = failedNotice.current;
        if (notice !== null) {
          failedNotice.current = null;
          const range = `${pageRangeLabel}: ${safeOffset + 1}-${Math.min(totalItems, safeOffset + limit)}`;
          setMessage(current => current === notice ? range : current);
        }

        const directionalOffsets =
          chunkScrollDirectionRef.current > 0
            ? [safeOffset + limit, safeOffset + limit * 2, safeOffset - limit]
            : chunkScrollDirectionRef.current < 0
              ? [safeOffset - limit, safeOffset - limit * 2, safeOffset + limit]
              : [safeOffset - limit, safeOffset + limit];

        const prefetchOffsets = directionalOffsets
          .map((offset) => clampChunkOffset(offset, totalItems, limit))
          .filter((offset, index, values) => offset !== safeOffset && values.indexOf(offset) === index);

        void Promise.all(prefetchOffsets.map(read)).catch(() => undefined);
      } catch (error) {
        if (cancelled) return;
        const reason = error instanceof Error && error.message.startsWith("request timed out:")
          ? requestTimedOutLabel : pageFailedLabel;
        const message = `${reason} · ${safeOffset + 1}-${Math.min(totalItems, safeOffset + limit)}`;
        failedNotice.current = message;
        upsertWorkbenchAlert(setSystemAlerts, { id: "result-window-timeout", message, tone: "warning" });
        setMessage(message);
        if (confirmed && confirmed.limit === limit) setResultWindowOffset(confirmed.offset);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    canvasViewportWidth,
    frontendRuntimeMode,
    jobId,
    isAxialResult,
    isBeam1dResult,
    isFrame2dResult,
    isHeatBar1dResult,
    isElectrostaticPlaneQuad2dResult,
    isElectrostaticPlaneTriangle2dResult,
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
    requestTimedOutLabel,
    pageFailedLabel,
    pageRangeLabel,
    result,
    renderStrategy,
    resultWindowOffset,
    resultBackendService,
    setMessage,
    setSystemAlerts,
    setResultWindow,
    setResultWindowLimit,
    setResultWindowOffset,
    studyKind,
  ]);

  const handleCanvasStageScroll = (event: ReactUIEvent<HTMLDivElement>) => {
    if (!resultWindow) return;
    if (chunkScrollFrameRef.current !== null) return;

    const target = event.currentTarget;
    if (target.clientWidth > 0) {
      setCanvasViewportWidth((current) => (current === target.clientWidth ? current : target.clientWidth));
    }
    const previousLeft = chunkScrollLeftRef.current;
    chunkScrollDirectionRef.current =
      target.scrollLeft > previousLeft ? 1 : target.scrollLeft < previousLeft ? -1 : 0;
    chunkScrollLeftRef.current = target.scrollLeft;

    chunkScrollFrameRef.current = window.requestAnimationFrame(() => {
      chunkScrollFrameRef.current = null;

      const maxScrollLeft = Math.max(0, target.scrollWidth - target.clientWidth);
      if (maxScrollLeft <= 0) return;

      const nextOffset = computeVisibleResultWindowOffset(
        resultWindowMaxTotal,
        resultWindowLimit,
        target.clientWidth,
        target.scrollLeft,
        target.scrollWidth,
      );

      setResultWindowOffset((current) => (current === nextOffset ? current : nextOffset));
    });
  };

  return { handleCanvasStageScroll };
}
