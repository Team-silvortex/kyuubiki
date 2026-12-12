"use client";

import { useEffect, useRef, useState } from "react";
import { WorkbenchAssistantPanel } from "./workbench-assistant-panel";
import type { useWorkbenchAssistantAuditController } from "./workbench-assistant-audit-controller";
import type { WorkbenchScriptInvoker } from "./workbench-script-commit-boundary";
import { modelConnectionCopy } from "./workbench-model-connection-copy";
import type { WorkbenchCopy } from "./workbench-copy";
import type { SidebarSection } from "./workbench-types";
import type { WorkflowSurfaceTab } from "./workflow/workbench-workflow-types";

type AssistantTransaction = {
  id: string;
  summary: string;
  createdAt: string;
  executedActions: string[];
};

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
    | "kinds"
  >;
  assistantWindowOpen: boolean;
  setAssistantWindowOpen: (updater: boolean | ((current: boolean) => boolean)) => void;
  sidebarSection: SidebarSection;
  workflowSurfaceTab?: WorkflowSurfaceTab;
  jobStatus?: string;
  hasAnyResult: boolean;
  frontendRuntimeMode: keyof WorkbenchCopy["frontendModes"];
  studyKind: keyof WorkbenchCopy["kinds"];
  language: string;
  assistantApiKey: string;
  assistantApiBaseUrl: string;
  assistantModel: string;
  assistantCards: React.ComponentProps<typeof WorkbenchAssistantPanel>["localCards"];
  assistantMode: React.ComponentProps<typeof WorkbenchAssistantPanel>["mode"];
  assistantPromptPresets: React.ComponentProps<typeof WorkbenchAssistantPanel>["promptPresets"];
  assistantTransactions: AssistantTransaction[];
  executeAssistantPlan: ReturnType<typeof useWorkbenchAssistantAuditController>["executeAssistantPlan"];
  invokeScriptAction: WorkbenchScriptInvoker;
  setAssistantApiKey: (value: string) => void;
  setAssistantApiBaseUrl: (value: string) => void;
  setAssistantModel: (value: string) => void;
  setAssistantMode: (value: React.ComponentProps<typeof WorkbenchAssistantPanel>["mode"]) => void;
  requestLlmAssistantPlan: React.ComponentProps<typeof WorkbenchAssistantPanel>["onRequestPlan"];
  rollbackAssistantTransaction: (id: string) => void;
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
  studyKind,
  language,
  assistantApiKey,
  assistantApiBaseUrl,
  assistantModel,
  assistantCards,
  assistantMode,
  assistantPromptPresets,
  assistantTransactions,
  executeAssistantPlan,
  invokeScriptAction,
  setAssistantApiKey,
  setAssistantApiBaseUrl,
  setAssistantModel,
  setAssistantMode,
  requestLlmAssistantPlan,
  rollbackAssistantTransaction,
}: AssistantFloatProps) {
  const dockIntoWorkflowRuns = sidebarSection === "workflow" && workflowSurfaceTab === "runs";
  const active = useRef<{ controller: AbortController; dispatched: boolean } | null>(null);
  const [progress, setProgress] = useState("");
  const [stopping, setStopping] = useState(false);
  const modelCopy = modelConnectionCopy(language);
  useEffect(() => () => active.current?.controller.abort(), []);
  const runPlan = async (actions: Parameters<typeof executeAssistantPlan>[0], summary: string) => {
    if (active.current || !actions.length) return;
    const run = { controller: new AbortController(), dispatched: false };
    active.current = run;
    setStopping(false);
    setAssistantWindowOpen(false);
    try {
      await executeAssistantPlan(actions, summary, invokeScriptAction, {
        signal: run.controller.signal,
        stopped: modelCopy.stopped,
        async beforeStep(action, index) {
          run.dispatched = false;
          setProgress(`${index}/${actions.length} · ${action}`);
          await new Promise(resolve => setTimeout(resolve, 650));
          run.dispatched = !run.controller.signal.aborted;
        },
      });
    } catch {
      if (!run.controller.signal.aborted) window.alert(modelCopy.planFailed);
    } finally {
      active.current = null;
      setProgress("");
    }
  };
  if (progress) return (
    <button type="button" className="assistant-float-launcher assistant-model-stop" disabled={stopping}
      onClick={() => {
        const run = active.current;
        if (!run || run.controller.signal.aborted) return;
        run.controller.abort();
        setStopping(true);
        if (run.dispatched) window.alert(modelCopy.boundary);
      }}>
      <strong>{stopping ? modelCopy.stopping : modelCopy.stop}</strong>
      <span role="status">{progress}</span>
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
              currentStudyLabel={t.kinds[studyKind]}
              language={language}
              llmApiKey={assistantApiKey}
              llmBaseUrl={assistantApiBaseUrl}
              llmModel={assistantModel}
              localCards={assistantCards}
              mode={assistantMode}
              promptPresets={assistantPromptPresets}
              transactions={assistantTransactions.map((entry) => ({
                id: entry.id,
                summary: entry.summary,
                createdAt: entry.createdAt,
                executedActions: entry.executedActions,
              }))}
              variant="floating"
              onExecuteLlmAction={(action, payload, reason) => runPlan([{ action, payload, reason }], reason ?? action)}
              onExecuteLlmPlan={runPlan}
              onLlmApiKeyChange={setAssistantApiKey}
              onLlmBaseUrlChange={setAssistantApiBaseUrl}
              onLlmModelChange={setAssistantModel}
              onModeChange={setAssistantMode}
              onRequestPlan={requestLlmAssistantPlan}
              onRollbackTransaction={rollbackAssistantTransaction}
            />
          </div>
        </aside>
      ) : null}
    </>
  );
}
