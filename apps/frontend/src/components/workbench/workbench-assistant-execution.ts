"use client";

import { useLayoutEffect, useState } from "react";
import { createWorkbenchAssistantSession, type AssistantStep, type WorkbenchAssistantSession } from "@/lib/workbench/assistant-session";
import { getWorkbenchAssistantAuditCopy } from "./workbench-extended-language-copy";
import { modelConnectionCopy } from "./workbench-model-connection-copy";
import type { WorkbenchScriptInvoker } from "./workbench-script-commit-boundary";
import type { WorkbenchWorkspaceState } from "./workbench-workspace-state";
import type { useWorkbenchShellState } from "./workbench-shell-state";
import type { WorkbenchSession } from "./workbench-session-composition";
import type { WorkbenchEditorHistory } from "./workbench-editor-history";

export function useWorkbenchAssistantSession(
  w: WorkbenchWorkspaceState, shell: ReturnType<typeof useWorkbenchShellState>,
  context: Pick<WorkbenchSession, "adminSecurityState" | "jobHistoryController" | "workflowController">,
) {
  const { adminSecurityState: admin, jobHistoryController: jobs, workflowController: workflow } = context;
  const [session] = useState(createWorkbenchAssistantSession);
  useLayoutEffect(() => () => { session.takeOver(); }, [session]);

  // Track committed identities, never serialize a mesh or include credentials in a plan.
  useLayoutEffect(() => session.changed("inputs"), [
    session, w.studyKind, w.axialForm, w.beamModel, w.frameModel, w.heatBarModel, w.heatPlaneModel,
    w.planeModel, w.springModel, w.spring2dModel, w.spring3dModel, w.thermalBarModel, w.thermalBeamModel,
    w.thermalFrameModel, w.thermalTrussModel, w.thermalTruss3dModel, w.torsionModel, w.trussModel,
    w.truss3dModel, w.parametric, w.panelParametric,
  ]);
  useLayoutEffect(() => session.changed("material"), [session, w.activeMaterial]);
  useLayoutEffect(() => session.changed("binding"), [
    session, w.selectedProjectId, w.selectedModelId, w.selectedVersionId,
  ]);
  useLayoutEffect(() => session.changed("target"), [
    session, shell.frontendRuntimeMode, shell.directMeshEndpointsText, shell.directMeshSelectionMode,
  ]);
  useLayoutEffect(() => session.changed("authority"), [
    session, shell.controlPlaneApiToken, shell.clusterApiToken, shell.directMeshApiToken,
  ]);
  useLayoutEffect(() => session.changed("metadata"), [
    session, w.loadedModelName, w.projectNameDraft, w.projectDescriptionDraft,
  ]);
  useLayoutEffect(() => session.changed("view"), [
    session, w.sidebarSection,
    w.modelTab, w.modelToolsPage, w.libraryTab, w.studyTab, w.systemDataTab, w.systemPanelTab,
    w.selectedNode, w.selectedElement, w.selectedTruss3dNodes, w.hierarchyRange, w.memberDraftNodes, w.truss3dLinkMode,
    workflow.workflowPanelTab, workflow.selectedWorkflowId, admin.adminFilterProjectId, admin.adminFilterModelVersionId,
    shell.language, shell.theme, shell.truss3dProjectionMode, shell.truss3dViewPreset, shell.truss3dBoxSelectMode,
    shell.immersiveViewport, shell.immersiveToolDrawerOpen, shell.immersiveHelpDrawerOpen, shell.immersiveToolTab,
  ]);
  // A solver refresh can legitimately select the first record in an empty history.
  useLayoutEffect(() => session.changed("records"), [session, jobs.selectedAdminJobId, admin.selectedAdminResultJobId]);
  useLayoutEffect(() => session.changed("result"), [session, w.job?.job_id, w.job?.status, w.result]);
  return session;
}

function previewStep(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 650);
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
  });
}

export function createWorkbenchAssistantActions(
  session: WorkbenchAssistantSession,
  editor: Pick<WorkbenchEditorHistory, "buildSnapshot" | "restoreSnapshot">,
  invoke: WorkbenchScriptInvoker,
  language: string,
  setMessage: (value: string) => void,
) {
  const audit = getWorkbenchAssistantAuditCopy(language);
  return {
    read: session.read,
    subscribe: session.subscribe,
    stop() {
      const phase = session.takeOver();
      if (phase !== "idle") setMessage(modelConnectionCopy(language).stopped);
      return phase;
    },
    async execute(revision: number, actions: readonly AssistantStep[], summary: string) {
      const outcome = await session.execute({
        revision, actions, summary, snapshot: editor.buildSnapshot, restore: editor.restoreSnapshot,
        preview: previewStep,
        dispatch: (step, signal) => invoke(step.action, step.payload, "assistant", step.reason, signal),
      });
      if (outcome === "completed") setMessage(audit.planExecuted);
      if (outcome === "stale" || outcome === "changed") setMessage(modelConnectionCopy(language).stopped);
    },
    rollback(id: string) {
      if (session.rollback(id, editor.restoreSnapshot)) setMessage(audit.transactionRolledBack);
    },
  };
}

export type WorkbenchAssistantActions = ReturnType<typeof createWorkbenchAssistantActions>;
