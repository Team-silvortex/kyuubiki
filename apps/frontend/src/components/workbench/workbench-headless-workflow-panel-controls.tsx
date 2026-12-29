"use client";

import { buildHeadlessWorkflowPanelCopy } from "@/components/workbench/workbench-headless-workflow-panel-helpers";
import type { WorkbenchRecordedMacroDraft } from "@/lib/scripting/workbench-script-runtime";

type HeadlessPanelCopy = ReturnType<typeof buildHeadlessWorkflowPanelCopy>;
type ExportKind = "json" | "html" | "batch" | "dispatch" | "handoff";

export function WorkbenchHeadlessWorkflowPanelControls({
  draft,
  canSave,
  isSaving,
  executionLog,
  executionRunning,
  onExportBatch,
  onExportDispatch,
  onExportHandoff,
  onExportHtml,
  onExportJson,
  onImportJson,
  onInsert,
  onRefreshHandoff,
  onRefreshHistory,
  onRunBatch,
  onSubmitHandoff,
  ui,
}: {
  draft: WorkbenchRecordedMacroDraft | null;
  executionLog: string[];
  executionRunning: boolean;
  onExportBatch(): void;
  onExportDispatch(): void;
  onExportHandoff(): void;
  onExportHtml(): void;
  onExportJson(): void;
  canSave: boolean;
  isSaving(kind: ExportKind): boolean;
  onImportJson?(): void;
  onInsert(): void;
  onRefreshHandoff(): void;
  onRefreshHistory(): void;
  onRunBatch(): void;
  onSubmitHandoff(): void;
  ui: HeadlessPanelCopy;
}) {
  const ready = Boolean(draft?.steps.length);
  function exportButton(kind: ExportKind, label: string, onClick: () => void) {
    if (!canSave) return null;
    const busy = isSaving(kind);
    return (
      <button className="ghost-button" data-headless-export={kind} disabled={!ready || busy}
        aria-busy={busy} onClick={onClick} type="button">
        {label}{busy && "\u2026"}
      </button>
    );
  }
  return (
    <>
      {!ready && <p className="card-copy" role="status">{draft ? ui.emptyDraft : ui.invalidJson}</p>}
      <div className="button-row">
        {onImportJson && <button className="ghost-button" data-headless-import="" disabled={executionRunning}
          onClick={onImportJson} type="button">{ui.importJson}</button>}
        <button className="ghost-button" data-headless-run="" disabled={!ready || executionRunning} onClick={onRunBatch} type="button">
          {ui.runBatch}
        </button>
        {exportButton("json", ui.exportJson, onExportJson)}
        {exportButton("batch", ui.exportBatch, onExportBatch)}
        {exportButton("dispatch", ui.exportDispatch, onExportDispatch)}
        {exportButton("handoff", ui.exportHandoff, onExportHandoff)}
        <button className="ghost-button" disabled={!ready} onClick={onSubmitHandoff} type="button">
          {ui.submitHandoff}
        </button>
        <button className="ghost-button" onClick={onRefreshHandoff} type="button">
          {ui.refreshHandoff}
        </button>
        <button className="ghost-button" data-headless-history="" onClick={onRefreshHistory} type="button">
          {ui.refreshHistory}
        </button>
        {exportButton("html", ui.exportHtml, onExportHtml)}
        <button className="ghost-button" disabled={!ready} onClick={onInsert} type="button">
          {ui.insert}
        </button>
      </div>
      {executionLog.length > 0 ? (
        <label className="field-label">
          <span>{ui.executionLog}</span>
          <pre className="script-panel__snapshot" data-headless-log="">{executionLog.join("\n")}</pre>
        </label>
      ) : null}
      {ready && <pre className="script-panel__snapshot" data-headless-draft="">{JSON.stringify(draft, null, 2)}</pre>}
    </>
  );
}
