import { useLayoutEffect, useRef, useState } from "react";
import type { HeadlessHandoffReceipt, HeadlessHandoffSnapshot, HeadlessWorkflowExecutionBatch } from "@/lib/api/headless-handoff-types";
import type { WorkbenchHeadlessWorkflowBackendService } from "@/lib/workbench/headless-workflow-backend-service-core";
import type { buildHeadlessWorkflowPanelCopy } from "./workbench-headless-workflow-panel-helpers";
import { describeHeadlessHandoffReceiptForLog, submitHeadlessOrchestraHandoffFromBackend } from "./workbench-headless-workflow-panel-actions";
import {
  formatHeadlessHandoffSnapshotLog, formatHeadlessHandoffStatusLog, upsertLatestHeadlessHandoffReceipt,
} from "./workbench-headless-workflow-panel-state";

type Selection = Pick<HeadlessHandoffReceipt, "handoff_id" | "workflow_id">;
type Options = {
  backendService: WorkbenchHeadlessWorkflowBackendService;
  ui: Pick<ReturnType<typeof buildHeadlessWorkflowPanelCopy>,
    "handoffSubmitted" | "noHandoffYet" | "handoffRefreshed" | "historyRefreshed">;
  report(message: string | null): void;
  log(line: string): void;
};

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function useHeadlessHandoffs({ backendService, ui, report, log }: Options) {
  const [history, setHistory] = useState<HeadlessHandoffReceipt[]>([]);
  const [snapshot, setSnapshot] = useState<HeadlessHandoffSnapshot | null>(null);
  // Each inspection owns its response, even after A -> B -> A.
  const selection = useRef<Selection | null>(null);
  const historyRead = useRef(0);
  const lifetime = useRef<AbortSignal | null>(null);
  useLayoutEffect(() => {
    const owner = new AbortController();
    lifetime.current = owner.signal;
    setHistory([]);
    setSnapshot(null);
    return () => {
      owner.abort();
      selection.current = null;
      historyRead.current++;
    };
  }, [backendService]);

  function select(owner: Selection | null) {
    selection.current = owner;
    setSnapshot(null);
  }

  async function submit(batch: HeadlessWorkflowExecutionBatch) {
    const signal = lifetime.current;
    if (!signal || signal.aborted) return;
    const previous = selection.current;
    try {
      const { receipt } = await submitHeadlessOrchestraHandoffFromBackend({ backendService, batch, signal });
      if (signal.aborted) return;
      historyRead.current++;
      if (selection.current === previous) select(receipt);
      setHistory(current => upsertLatestHeadlessHandoffReceipt(current, receipt));
      log(describeHeadlessHandoffReceiptForLog(receipt));
      report(ui.handoffSubmitted);
    } catch (error) {
      if (!signal.aborted) report(message(error));
    }
  }

  async function refreshStatus() {
    const owner = selection.current;
    if (!owner) return report(ui.noHandoffYet);
    try {
      const status = await backendService.fetchHandoffStatus(owner.handoff_id);
      if (selection.current !== owner) return;
      if (status.workflow_id !== owner.workflow_id) throw Error("Handoff workflow changed.");
      log(formatHeadlessHandoffStatusLog(status));
      report(ui.handoffRefreshed);
    } catch (error) {
      if (selection.current === owner) report(message(error));
    }
  }

  async function refreshHistory() {
    const request = ++historyRead.current;
    try {
      const { handoffs } = await backendService.fetchHandoffHistory();
      if (request !== historyRead.current) return;
      const owner = selection.current;
      if (owner && !handoffs.some(row =>
        row.handoff_id === owner.handoff_id && row.workflow_id === owner.workflow_id)) select(null);
      setHistory(handoffs);
      report(ui.historyRefreshed);
    } catch (error) {
      if (request === historyRead.current) report(message(error));
    }
  }

  async function inspect(id: string) {
    const row = history.find(item => item.handoff_id === id);
    if (!row) return;
    const owner = { handoff_id: id, workflow_id: row.workflow_id };
    select(owner);
    try {
      const next = await backendService.fetchHandoffSnapshot(id);
      if (selection.current !== owner) return;
      if (next.workflow_id !== owner.workflow_id) throw Error("Handoff workflow changed.");
      setSnapshot(next);
      log(formatHeadlessHandoffSnapshotLog(next));
      report(null);
    } catch (error) {
      if (selection.current !== owner) return;
      select(null);
      report(message(error));
    }
  }

  return { history, snapshot, submit, refreshStatus, refreshHistory, inspect };
}
