"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import {
  createStudyExchange, type OpenStudyExchange, type StudyExchangePort, type StudyReadback,
} from "@/lib/workbench/study-exchange";
import { exchangeDraftKind, prepareDraftStudy } from "@/lib/workbench/study-request";
import type { WorkbenchDocuments } from "@/lib/workbench/documents";
import type { WorkbenchHeadlessWorkflowBackendService } from "@/lib/workbench/headless-workflow-backend-service-core";
import { projectCatalogState, workbenchLibraryRecordSources } from "./workbench-library-record-source";
import type { WorkbenchRootState } from "./workbench-root-state";

type HeadlessHost = {
  session?: { context: StudyExchangePort["context"]; capture(): () => boolean };
  documents: WorkbenchDocuments;
  backendService: WorkbenchHeadlessWorkflowBackendService;
  exchange?: { available: boolean; kind: StudyExchangePort["kind"]; open: OpenStudyExchange };
};
export const WorkbenchHeadlessHost = createContext<HeadlessHost | undefined>(undefined);

export function useWorkbenchHeadlessHost() {
  const host = useContext(WorkbenchHeadlessHost);
  if (!host) throw Error("workbench:missing_headless_host");
  return host;
}

export function bindWorkbenchStudyExchange(
  { workspaceState: workspace, shellState: shell, runtimeRecovery }: WorkbenchRootState,
  readback: StudyReadback,
): StudyExchangePort {
  return {
    context: workspace.projectContext,
    observer: workspace.jobPollTokenRef,
    catalog: workbenchLibraryRecordSources.sourceOf(workspace.projects),
    readback,
    kind: exchangeDraftKind({
      studyKind: workspace.studyKind,
      frontendRuntimeMode: shell.frontendRuntimeMode,
      selectedProjectId: workspace.selectedProjectId,
      selectedModelId: workspace.selectedModelId,
      selectedVersionId: workspace.selectedVersionId,
      ...projectCatalogState(workspace.projects, runtimeRecovery),
      editingGeometry: shell.truss3dBoxSelectMode || workspace.truss3dLinkMode || !!workspace.memberDraftNodes.length,
    }),
    draft: () => prepareDraftStudy(workspace),
    job: workspace.job,
    result: workspace.result,
    display(job, result) {
      workspace.clearStudyMessage();
      workspace.setJob(job);
      workspace.setResult(result);
    },
  };
}

// A followed editor already has a publisher. Never expose a second one or
// let an earlier owner regain a pending display when control returns.
export function useWorkbenchStudyHost(
  standalone: boolean, port: StudyExchangePort, documents: WorkbenchDocuments,
  backendService: WorkbenchHeadlessWorkflowBackendService, reveal: () => void,
): HeadlessHost {
  const committed = useRef<StudyExchangePort | null>(null);
  const generation = useRef(0);
  useLayoutEffect(() => () => {
    generation.current++;
    committed.current = null;
  }, [standalone, documents, backendService, port.readback, port.catalog]);
  useLayoutEffect(() => {
    committed.current = standalone ? {
      ...port,
      display(job, result) {
        flushSync(() => {
          port.display(job, result);
          reveal();
        });
      },
    } : null;
  });

  const open = useCallback<OpenStudyExchange>(authorized => {
    const owner = generation.current;
    return createStudyExchange(() => {
      if (!committed.current || owner !== generation.current) throw Error("study:context_changed");
      return committed.current;
    }, authorized);
  }, []);
  const available = !!port.kind && !port.job && !port.result;
  const capture = useCallback(() => {
    const owner = generation.current;
    const binding = port.context.capture();
    const authorized = backendService.captureAuthority();
    return () => !!committed.current && committed.current.context === port.context &&
      owner === generation.current && !port.context.navigation.current() && binding() &&
      (!port.context.current().projectId || !!committed.current.catalog?.isCurrent()) &&
      backendService.readControl().frontendRuntimeMode === "orchestrated_gui" && authorized();
  }, [port.context, backendService]);
  return {
    documents, backendService,
    exchange: standalone ? { open, available, kind: port.kind } : undefined,
    session: standalone && backendService.studySessions ? { context: port.context, capture } : undefined,
  };
}
