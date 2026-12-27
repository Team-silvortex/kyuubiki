"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { createWorkbenchStudyObserver } from "@/lib/workbench/study-observation";
import type { JobEnvelope, ResultRecord } from "@/lib/api";
import type { WorkbenchStudyResult } from "@/lib/workbench/study-run-backend-service-core";
import { RESULT_WINDOW_BASE_SIZE, type ResultWindowState } from "@/lib/workbench/result-window";

import type { useWorkbenchProjectState } from "./workbench-project-state";
import type { useWorkbenchShellState } from "./workbench-shell-state";

type StudyBinding = Pick<ReturnType<typeof useWorkbenchProjectState>, "selectedProjectId" | "selectedModelId" | "selectedVersionId"> &
  Pick<ReturnType<typeof useWorkbenchResultState>, "jobPollTokenRef" | "setJob" | "setResult" | "clearStudyMessage">;
type StudyTarget = Pick<ReturnType<typeof useWorkbenchShellState>,
  "frontendRuntimeMode" | "directMeshSelectionMode" | "directMeshEndpointsText" |
  "controlPlaneApiToken" | "clusterApiToken" | "directMeshApiToken"
>;

export function useWorkbenchResultBinding(workspace: StudyBinding, target: StudyTarget) {
  const { selectedProjectId, selectedModelId, selectedVersionId, jobPollTokenRef, setJob, setResult, clearStudyMessage } = workspace;
  const direct = target.frontendRuntimeMode === "direct_mesh_gui";
  useLayoutEffect(() => {
    if (jobPollTokenRef.detachBinding()) {
      setJob(null);
      setResult(null);
      clearStudyMessage();
    }
  }, [
    selectedProjectId, selectedModelId, selectedVersionId, jobPollTokenRef, setJob, setResult, clearStudyMessage,
    direct, direct && target.directMeshSelectionMode, direct && target.directMeshEndpointsText,
    direct && target.directMeshApiToken, target.controlPlaneApiToken, target.clusterApiToken,
  ]);
}

export function useWorkbenchResultState(clearStudyMessage: () => void) {
  const [jobPollTokenRef] = useState(createWorkbenchStudyObserver);
  const resultRefreshSeqRef = useRef(0);
  const [result, setResult] = useState<WorkbenchStudyResult | null>(null);
  const [resultWindow, setResultWindow] = useState<ResultWindowState | null>(null);
  const [resultWindowOffset, setResultWindowOffset] = useState(0);
  const [resultWindowLimit, setResultWindowLimit] = useState(RESULT_WINDOW_BASE_SIZE);
  const [job, setJob] = useState<JobEnvelope["job"] | null>(null);
  const [resultRecords, setResultRecords] = useState<ResultRecord[]>([]);
  const [resultReadPending, setResultReadPending] = useState(true);

  // Replacing the observation never cancels a dispatched solver job.
  const [replaceActiveResult] = useState(() => (
    job: JobEnvelope["job"] | null, result: WorkbenchStudyResult | null,
  ) => {
    jobPollTokenRef.current += 1;
    clearStudyMessage();
    setResult(result);
    setJob(job);
  });
  const [resetActiveResult] = useState(() => () => replaceActiveResult(null, null));

  useLayoutEffect(() => () => {
    jobPollTokenRef.current += 1;
    resultRefreshSeqRef.current += 1;
  }, [jobPollTokenRef]);

  return {
    jobPollTokenRef, resultRefreshSeqRef, replaceActiveResult, resetActiveResult, clearStudyMessage,
    result, setResult,
    resultWindow, setResultWindow,
    resultWindowOffset, setResultWindowOffset,
    resultWindowLimit, setResultWindowLimit,
    job, setJob,
    resultRecords, setResultRecords,
    resultReadPending, setResultReadPending,
  };
}
