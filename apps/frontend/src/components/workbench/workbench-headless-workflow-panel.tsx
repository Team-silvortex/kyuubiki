"use client";

import { useCallback, useMemo, useState } from "react";
import { WorkbenchHeadlessHandoffHistory } from "@/components/workbench/workbench-headless-handoff-history";
import type { DraftStep, PayloadObject } from "@/lib/scripting/workbench-headless-workflow-contract";
import { formatPayload, parsePayloadText, updatePayloadField } from "@/lib/scripting/workbench-headless-workflow-contract";
import {
  buildHeadlessWorkflowExecutionBatch,
  buildHeadlessWorkflowExportDocument,
  buildHeadlessWorkflowExportHtml,
  parseHeadlessWorkflowImportDocument,
} from "@/lib/scripting/workbench-headless-workflow-export";
import { buildHeadlessWorkflowPanelCopy } from "@/components/workbench/workbench-headless-workflow-panel-helpers";
import {
  WorkbenchHeadlessActionButtons,
  WorkbenchHeadlessFrontendAssetCatalog,
  WorkbenchHeadlessTemplateCatalog,
} from "@/components/workbench/workbench-headless-workflow-panel-library";
import { WorkbenchHeadlessWorkflowPanelControls } from "@/components/workbench/workbench-headless-workflow-panel-controls";
import { WorkbenchHeadlessWorkflowStepList } from "@/components/workbench/workbench-headless-workflow-step-list";
import {
  buildHeadlessAgentDispatchPlanFromBackend,
  buildHeadlessOrchestraHandoffFromBackend,
} from "@/components/workbench/workbench-headless-workflow-panel-actions";
import {
  buildFrontendMacroBridgePayload,
  formatHeadlessExecutionResultLogs,
  type FrontendMacroAssetRecord,
  moveItem,
} from "@/components/workbench/workbench-headless-workflow-panel-state";
import { buildStepFromTemplate, HEADLESS_ACTIONS, HEADLESS_WORKFLOW_TEMPLATES } from "@/components/workbench/workbench-headless-workflow-registry";
import { slugifyWorkflowAssetName } from "@/lib/workbench/documents";
import { useHeadlessHandoffs } from "./workbench-headless-handoff-controller";
import type { WorkbenchRecordedMacroDraft, WorkbenchScriptLanguage } from "@/lib/scripting/workbench-script-runtime";
import { useWorkbenchHeadlessHost } from "./workbench-study-host";
import { useWorkflowDocuments } from "./workbench-workflow-documents";

export type { FrontendMacroAssetRecord } from "@/components/workbench/workbench-headless-workflow-panel-state";

type WorkbenchHeadlessWorkflowPanelProps = {
  frontendMacroAssets: FrontendMacroAssetRecord[];
  language: WorkbenchScriptLanguage;
  onDeriveFrontendMacro: (asset: FrontendMacroAssetRecord) => void;
  onInsertMacroDraft: (draft: WorkbenchRecordedMacroDraft) => void;
  onRestoreFrontendMacro: (draft: WorkbenchRecordedMacroDraft) => void;
};

type DraftSource = { draftId: string; steps: DraftStep[] };

export function WorkbenchHeadlessWorkflowPanel({
  frontendMacroAssets,
  language,
  onDeriveFrontendMacro,
  onInsertMacroDraft,
  onRestoreFrontendMacro,
}: WorkbenchHeadlessWorkflowPanelProps) {
  const { backendService } = useWorkbenchHeadlessHost();
  const [source, setSource] = useState<DraftSource>(() => ({
    draftId: "macro/headless-service-workflow",
    steps: HEADLESS_WORKFLOW_TEMPLATES[0].steps.map(step => buildStepFromTemplate(step.action, step.payload)),
  }));
  const { draftId, steps } = source;
  const [notice, setNotice] = useState<string | { source: DraftSource; text: string } | null>(null);
  const message = typeof notice === "string" ? notice : notice?.source === source ? notice.text : null;
  const setSteps = (edit: (current: DraftStep[]) => DraftStep[]) =>
    setSource(current => ({ ...current, steps: edit(current.steps) }));
  const [executionLog, setExecutionLog] = useState<string[]>([]);
  const [executionRunning, setExecutionRunning] = useState(false);
  const actionMap = useMemo(() => new Map(HEADLESS_ACTIONS.map((action) => [action.id, action])), []);

  const draft = useMemo<WorkbenchRecordedMacroDraft | null>(() => {
    try {
      return {
        id: draftId.trim() || "macro/headless-service-workflow",
        steps: steps.map((step) => {
          const payload = parsePayloadText(step.payloadText);
          if (!payload) throw new Error("invalid payload");
          return { action: step.action, payload };
        }),
      };
    } catch {
      return null;
    }
  }, [draftId, steps]);

  const patchStepPayload = (stepId: string, updater: (payload: PayloadObject | null) => PayloadObject | null) => {
    setSteps((current) =>
      current.map((step) => {
        if (step.id !== stepId) return step;
        const nextPayload = updater(parsePayloadText(step.payloadText));
        return nextPayload ? { ...step, payloadText: formatPayload(nextPayload) } : step;
      }),
    );
  };
  const exportDocument = useMemo(
    () => (draft ? buildHeadlessWorkflowExportDocument({ actionMap, draft, language }) : null),
    [actionMap, draft, language],
  );

  const ui = buildHeadlessWorkflowPanelCopy(language);

  // Only file replies describe a particular edit. History notices are independent.
  const reportFile = useCallback((text: string | null) => {
    setNotice(text ? { source, text } : null);
  }, [source]);
  const files = useWorkflowDocuments(reportFile, source, language);
  const stem = slugifyWorkflowAssetName(draft?.id ?? draftId);
  const exportsByKind = {
    json: `${stem}.headless-workflow.json`,
    html: `${stem}.headless-workflow.html`,
    batch: `${stem}.headless-execution-batch.json`,
    dispatch: `${stem}.headless-agent-dispatch.json`,
    handoff: `${stem}.headless-orchestra-handoff.json`,
  };
  const handoffs = useHeadlessHandoffs({
    backendService, ui, report: setNotice, log: line => setExecutionLog(current => [...current, line]),
  });
  const importHeadlessWorkflowJson = () => files.importJson((value, locale) => {
    const imported = parseHeadlessWorkflowImportDocument(value, locale);
    const steps = imported.steps.map(step => buildStepFromTemplate(step.action, step.payload ?? {}));
    const next = { draftId: imported.id, steps };
    setSource(next);
    setExecutionLog([]);
    setNotice({ source: next, text: buildHeadlessWorkflowPanelCopy(locale).imported });
  });

  const runExecutionBatch = async () => {
    if (!draft) {
      setNotice(ui.invalidJson);
      return;
    }
    const batch = buildHeadlessWorkflowExecutionBatch({ actionMap, draft, language });
    setExecutionRunning(true);
    setExecutionLog(batch.warnings.map((warning) => `[warning] ${warning}`));
    setNotice(null);
    try {
      const result = await backendService.runBatch(batch, (event) => {
        setExecutionLog((current) => [...current, event.message]);
      });
      setExecutionLog((current) => [...current, ...formatHeadlessExecutionResultLogs(result)]);
      setNotice(ui.executionDone);
    } catch (runError) {
      setNotice(runError instanceof Error ? runError.message : String(runError));
    } finally {
      setExecutionRunning(false);
    }
  };

  const exportPlan = (kind: "dispatch" | "handoff") => {
    if (!draft) return setNotice(ui.invalidJson);
    void files.save(exportsByKind[kind], () => {
      const batch = buildHeadlessWorkflowExecutionBatch({ actionMap, draft, language });
      return kind === "dispatch"
        ? buildHeadlessAgentDispatchPlanFromBackend({ backendService, batch })
        : buildHeadlessOrchestraHandoffFromBackend({ backendService, batch });
    });
  };

  return (
    <section className="sidebar-card sidebar-card--compact">
      <div className="card-head">
        <h2>{ui.title}</h2>
        <span>{steps.length}</span>
      </div>
      <p className="card-copy">{ui.subtitle}</p>
      <label className="field-label">
        <span>{ui.draftId}</span>
        <input className="text-input" onChange={event => {
          const draftId = event.currentTarget.value;
          setSource(current => ({ ...current, draftId }));
        }} type="text" value={draftId} />
      </label>

      <WorkbenchHeadlessFrontendAssetCatalog
        assets={frontendMacroAssets}
        onDerive={onDeriveFrontendMacro}
        onInsertBridge={(asset) =>
          setSteps((current) => [...current, buildStepFromTemplate("frontend_macro_bridge", buildFrontendMacroBridgePayload(asset.draft))])
        }
        ui={ui}
      />

      <WorkbenchHeadlessTemplateCatalog
        language={language}
        onLoadTemplate={(template) => {
          setSource({
            draftId: `macro/${template.id}`,
            steps: template.steps.map(step => buildStepFromTemplate(step.action, step.payload)),
          });
          setNotice(null);
        }}
        ui={ui}
      />

      <WorkbenchHeadlessActionButtons
        onInsertAction={(actionId, payload) =>
          setSteps((current) => [...current, buildStepFromTemplate(actionId, payload)])
        }
      />

      <WorkbenchHeadlessWorkflowStepList
        actionMap={actionMap}
        language={language}
        onMoveStep={(index, direction) => setSteps((current) => moveItem(current, index, index + direction))}
        onPayloadTextChange={(stepId, payloadText) =>
          setSteps((current) => current.map((entry) => (entry.id === stepId ? { ...entry, payloadText } : entry)))
        }
        onRemoveStep={(stepId) => setSteps((current) => current.filter((entry) => entry.id !== stepId))}
        onRestoreFrontendMacro={onRestoreFrontendMacro}
        patchStepPayload={patchStepPayload}
        steps={steps}
        ui={ui}
      />

      {message ? <p className="card-copy" role="status">{message}</p> : null}
      <WorkbenchHeadlessWorkflowPanelControls
        draft={draft}
        executionLog={executionLog}
        executionRunning={executionRunning}
        canSave={files.canSave}
        isSaving={kind => files.isSaving(exportsByKind[kind])}
        onExportBatch={() => {
          if (!draft) return setNotice(ui.invalidJson);
          void files.save(
            exportsByKind.batch,
            buildHeadlessWorkflowExecutionBatch({ actionMap, draft, language }),
          );
        }}
        onExportDispatch={() => exportPlan("dispatch")}
        onExportHandoff={() => exportPlan("handoff")}
        onExportHtml={() => {
          if (!exportDocument) return setNotice(ui.invalidJson);
          void files.save(
            exportsByKind.html,
            buildHeadlessWorkflowExportHtml(exportDocument),
          );
        }}
        onExportJson={() => {
          if (!exportDocument) return setNotice(ui.invalidJson);
          void files.save(exportsByKind.json, exportDocument);
        }}
        onImportJson={files.canImport ? importHeadlessWorkflowJson : undefined}
        onInsert={() => {
          if (!draft) return setNotice(ui.invalidInsert);
          onInsertMacroDraft(draft);
          setNotice(null);
        }}
        onRefreshHandoff={handoffs.refreshStatus}
        onRefreshHistory={handoffs.refreshHistory}
        onRunBatch={() => void runExecutionBatch()}
        onSubmitHandoff={() => {
          if (!draft) return setNotice(ui.invalidJson);
          void handoffs.submit(buildHeadlessWorkflowExecutionBatch({ actionMap, draft, language }));
        }}
        ui={ui}
      />
      <WorkbenchHeadlessHandoffHistory
        language={language}
        allStagesLabel={ui.handoffAllStages}
        copy={ui}
        dispatchPlannedCountLabel={ui.handoffDispatchPlannedCount}
        emptyLabel={ui.handoffHistoryEmpty}
        filterLabel={ui.handoffFilter}
        inspectLabel={ui.handoffInspect}
        items={handoffs.history}
        onInspect={handoffs.inspect}
        queuedCountLabel={ui.handoffQueuedCount}
        readyCountLabel={ui.handoffReadyCount}
        receivedCountLabel={ui.handoffReceivedCount}
        selectedSnapshot={handoffs.snapshot}
        snapshotEmptyLabel={ui.handoffSnapshotEmpty}
        snapshotLabel={ui.handoffSnapshot}
        stageLabel={ui.handoffStage}
        statusMessageLabel={ui.handoffStatusMessage}
        title={ui.handoffHistory}
        workflowFilterLabel={ui.handoffWorkflowFilter}
      />
    </section>
  );
}
