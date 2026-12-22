import { createAssistantTransactionEntry, type AssistantTransactionEntry, type WorkbenchSnapshot } from "./history";
import { WorkbenchRunSuperseded } from "./operation-result";

export type AssistantWorkspaceChange = "inputs" | "material" | "metadata" | "binding" | "view" | "records" | "result" | "target" | "authority";
export type AssistantStep = { action: string; payload?: Record<string, unknown>; reason?: string };
export type AssistantProgress = { action: string; index: number; total: number };
type Transaction = Omit<AssistantTransactionEntry, "snapshot">;
type View = {
  revision: number;
  progress: AssistantProgress | null;
  transactions: Transaction[];
  rollbackId: string | null;
};
type Run = {
  controller: AbortController;
  transaction: AssistantTransactionEntry;
  dispatched: boolean;
  canRestore: boolean;
  expected: readonly AssistantWorkspaceChange[];
};

type Plan = {
  revision: number;
  actions: readonly AssistantStep[];
  summary: string;
  snapshot: () => WorkbenchSnapshot;
  restore: (snapshot: WorkbenchSnapshot) => void;
  preview: (signal: AbortSignal) => Promise<void>;
  dispatch: (step: AssistantStep, signal: AbortSignal) => Promise<Record<string, unknown>>;
};

export function createWorkbenchAssistantSession() {
  let view: View = { revision: 0, progress: null, transactions: [], rollbackId: null };
  let active: Run | null = null;
  let rollback: AssistantTransactionEntry | null = null;
  const observers = new Set<() => void>();
  const publish = (next: Partial<View>) => {
    view = { ...view, ...next };
    for (const notify of observers) notify();
  };

  // Keep a short receipt history, not twelve copies of potentially large meshes.
  const finish = (run: Run, allowRollback: boolean) => {
    if (active !== run) return;
    active = null;
    const { id, summary, createdAt, executedActions } = run.transaction;
    rollback = allowRollback && run.canRestore ? run.transaction : null;
    publish({
      progress: null, revision: view.revision + 1, rollbackId: rollback?.id ?? null,
      transactions: executedActions.length
        ? [{ id, summary, createdAt, executedActions }, ...view.transactions].slice(0, 12)
        : view.transactions,
    });
  };

  const takeOver = () => {
    const run = active;
    if (!run) return "idle";
    // Revoke the right to issue further steps, not the independent solver observation.
    finish(run, false);
    run.controller.abort();
    return run.dispatched ? "dispatched" : "preview";
  };

  function expectChanges(signal: AbortSignal, expected: readonly AssistantWorkspaceChange[]) {
    const run = active;
    if (!run?.dispatched || run.controller.signal !== signal || signal.aborted) throw new WorkbenchRunSuperseded();
    const parent = run.expected;
    run.expected = expected;
    return () => { run.expected = parent; };
  }

  const changed = (change: AssistantWorkspaceChange) => {
    if (active) {
      if (!active.dispatched || !active.expected.includes(change)) {
        takeOver();
      } else if (change === "binding" || change === "target") {
        // Even an approved transition cannot restore a snapshot into a different project or target.
        active.canRestore = false;
      }
      return;
    }
    rollback = null;
    publish({ revision: view.revision + 1, rollbackId: null });
  };

  const execute = async (plan: Plan) => {
    if (active || plan.revision !== view.revision || !plan.actions.length) return "stale";
    const run: Run = {
      controller: new AbortController(), dispatched: false, canRestore: true, expected: [],
      transaction: createAssistantTransactionEntry(plan.summary, [], plan.snapshot()),
    };
    const { signal } = run.controller;
    active = run;
    rollback = null;
    try {
      for (const [index, step] of plan.actions.entries()) {
        run.dispatched = false;
        run.expected = [];
        publish({ rollbackId: null, progress: { action: step.action, index: index + 1, total: plan.actions.length } });
        await plan.preview(signal);
        if (active !== run) return "released";
        run.dispatched = true;
        const result = await plan.dispatch(step, signal);
        if (active !== run) return "released";
        if (result.contextChanged === true) {
          takeOver();
          return "changed";
        }
        if (result.ok === false) throw new Error("Assistant action failed.");
        run.transaction.executedActions.push(step.action);
      }
      finish(run, true);
      return "completed";
    } catch (error) {
      if (active !== run) return "released";
      if (error instanceof WorkbenchRunSuperseded) {
        takeOver();
        return "changed";
      }
      finish(run, false);
      if (run.canRestore) plan.restore(run.transaction.snapshot);
      throw error;
    }
  };

  return {
    subscribe(notify: () => void) {
      observers.add(notify);
      return () => { observers.delete(notify); };
    },
    read: () => view,
    execute, takeOver, changed, expectChanges,
    rollback(id: string, restore: Plan["restore"]) {
      if (active || !rollback || id !== rollback.id) return false;
      const { snapshot } = rollback;
      rollback = null;
      publish({ revision: view.revision + 1, rollbackId: null, transactions: view.transactions.filter(t => t.id !== id) });
      restore(snapshot);
      return true;
    },
  };
}

export type WorkbenchAssistantSession = ReturnType<typeof createWorkbenchAssistantSession>;
