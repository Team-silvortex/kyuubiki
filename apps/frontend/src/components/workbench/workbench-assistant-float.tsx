"use client";

import { useSyncExternalStore } from "react";
import { WorkbenchAssistantPanel } from "./workbench-assistant-panel";
import type { WorkbenchAssistantActions } from "./workbench-assistant-execution";
import { modelConnectionCopy } from "./workbench-model-connection-copy";
import type { WorkbenchCopy } from "./workbench-copy";
import type { SidebarSection } from "./workbench-types";
import type { WorkflowSurfaceTab } from "./workflow/workbench-workflow-types";

type AssistantFloatProps = {
  t: Pick<
    WorkbenchCopy,
    | "assistant"
    | "assistantClose"
    | "assistantOpen"
    | "assistantLauncherHint"
    | "assistantFloatingTitle"
    | "assistantFloatingSubtitle"
    | "none"
    | "no"
    | "yes"
    | "frontendModes"
  >;
  assistantWindowOpen: boolean;
  setAssistantWindowOpen: (updater: boolean | ((current: boolean) => boolean)) => void;
  sidebarSection: SidebarSection;
  workflowSurfaceTab?: WorkflowSurfaceTab;
  jobStatus?: string;
  hasAnyResult: boolean;
  frontendRuntimeMode: keyof WorkbenchCopy["frontendModes"];
  currentStudyLabel: string;
  language: string;
  assistantApiKey: string;
  assistantApiBaseUrl: string;
  assistantModel: string;
  assistantCards: React.ComponentProps<typeof WorkbenchAssistantPanel>["localCards"];
  assistantMode: React.ComponentProps<typeof WorkbenchAssistantPanel>["mode"];
  assistantPromptPresets: React.ComponentProps<typeof WorkbenchAssistantPanel>["promptPresets"];
  assistantActions: WorkbenchAssistantActions;
  setAssistantApiKey: (value: string) => void;
  setAssistantApiBaseUrl: (value: string) => void;
  setAssistantModel: (value: string) => void;
  setAssistantMode: (value: React.ComponentProps<typeof WorkbenchAssistantPanel>["mode"]) => void;
  requestLlmAssistantPlan: React.ComponentProps<typeof WorkbenchAssistantPanel>["onRequestPlan"];
};

export function WorkbenchAssistantFloat({
  t,
  assistantWindowOpen,
  setAssistantWindowOpen,
  sidebarSection,
  workflowSurfaceTab,
  jobStatus,
  hasAnyResult,
  frontendRuntimeMode,
  currentStudyLabel,
  language,
  assistantApiKey,
  assistantApiBaseUrl,
  assistantModel,
  assistantCards,
  assistantMode,
  assistantPromptPresets,
  assistantActions,
  setAssistantApiKey,
  setAssistantApiBaseUrl,
  setAssistantModel,
  setAssistantMode,
  requestLlmAssistantPlan,
}: AssistantFloatProps) {
  const dockIntoWorkflowRuns = sidebarSection === "workflow" && workflowSurfaceTab === "runs";
  const { read, subscribe, execute, stop, rollback } = assistantActions;
  const { revision, progress, transactions, rollbackId } = useSyncExternalStore(subscribe, read, read);
  const modelCopy = modelConnectionCopy(language);
  const runPlan = async (actions: Parameters<typeof execute>[1], summary: string) => {
    if (!actions.length) return;
    setAssistantWindowOpen(false);
    try {
      await execute(revision, actions, summary);
    } catch {
      window.alert(modelCopy.planFailed);
    }
  };
  if (progress) return (
    <button type="button" className="assistant-float-launcher assistant-model-stop"
      onClick={() => { if (stop() === "dispatched") window.alert(modelCopy.boundary); }}>
      <strong>{modelCopy.stop}</strong>
      <span role="status">{progress.index}/{progress.total} · {progress.action}</span>
    </button>
  );
  return (
    <>
      <button
        aria-expanded={assistantWindowOpen}
        aria-label={assistantWindowOpen ? t.assistantClose : t.assistantOpen}
        className={`assistant-float-launcher${assistantWindowOpen ? " assistant-float-launcher--open" : ""}${dockIntoWorkflowRuns ? " assistant-float-launcher--workflow-runs" : ""}`}
        onClick={() => setAssistantWindowOpen((current) => !current)}
        type="button"
      >
        <img alt="" className="assistant-float-launcher__mark" src="/kyuubiki.png" />
        <span className="assistant-float-launcher__copy">
          <strong>{t.assistant}</strong>
          <small>{assistantWindowOpen ? t.assistantClose : modelCopy.title}</small>
        </span>
      </button>

      {assistantWindowOpen ? (
        <aside aria-label={t.assistant} className={`assistant-float-panel panel${dockIntoWorkflowRuns ? " assistant-float-panel--workflow-runs" : ""}`} role="dialog">
          <div className="assistant-float-panel__header">
            <div className="assistant-float-panel__headline">
              <img alt="" className="assistant-float-panel__mark" src="/kyuubiki.png" />
              <div>
                <strong>{t.assistantFloatingTitle}</strong>
                <p>{t.assistantFloatingSubtitle}</p>
              </div>
            </div>
            <button className="ghost-button ghost-button--compact" onClick={() => setAssistantWindowOpen(false)} type="button">
              {t.assistantClose}
            </button>
          </div>
          <div className="assistant-float-panel__body panel-scroll-window">
            <WorkbenchAssistantPanel
              currentJobLabel={jobStatus ?? t.none}
              currentResultLabel={hasAnyResult ? t.yes : t.no}
              currentRuntimeLabel={t.frontendModes[frontendRuntimeMode]}
              currentStudyLabel={currentStudyLabel}
              language={language}
              llmApiKey={assistantApiKey}
              llmBaseUrl={assistantApiBaseUrl}
              llmModel={assistantModel}
              localCards={assistantCards}
              mode={assistantMode}
              promptPresets={assistantPromptPresets}
              transactions={transactions}
              rollbackId={rollbackId}
              workspaceRevision={revision}
              variant="floating"
              onExecuteLlmAction={(action, payload, reason) => runPlan([{ action, payload, reason }], reason ?? action)}
              onExecuteLlmPlan={runPlan}
              onLlmApiKeyChange={setAssistantApiKey}
              onLlmBaseUrlChange={setAssistantApiBaseUrl}
              onLlmModelChange={setAssistantModel}
              onModeChange={setAssistantMode}
              onRequestPlan={requestLlmAssistantPlan}
              onRollbackTransaction={rollback}
            />
          </div>
        </aside>
      ) : null}
    </>
  );
}
