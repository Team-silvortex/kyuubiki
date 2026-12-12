import { applyLoadCase, loadCases, type LoadStudy } from "./load-cases.ts";
import type { BatchModel } from "./model-batch-selection.ts";

export type CaseResult = { jobId: string; displacement: number; stress: number };
type Row = CaseResult & { name: string };
type Progress = {
  status: "idle" | "running" | "stopping" | "stopped" | "failed" | "completed";
  current: string;
  error: string;
  rows: readonly Row[];
};

type Solve = (model: BatchModel) => Promise<CaseResult>;
export type WithCaseSolver = (current: () => boolean, run: (solve: Solve) => Promise<void>) => Promise<void>;

export function createCaseSeries(kind: LoadStudy, model: BatchModel) {
  const entries = loadCases(model);
  const listeners = new Set<() => void>();
  let snapshot: Progress = { status: "idle", current: "", error: "", rows: [] };
  let attached = false;
  let generation = 0;
  const busy = () => snapshot.status === "running" || snapshot.status === "stopping";
  function publish(change: Partial<Progress>) {
    snapshot = { ...snapshot, ...change };
    listeners.forEach(fn => fn());
  }
  async function compare(withSolver: WithCaseSolver) {
    if (!attached) throw new Error("load_case:stale_model");
    if (busy()) throw new Error("load_case:busy");
    if (!entries.length) throw new Error("load_case:empty");
    if (entries.some(entry => entry.missing)) throw new Error("load_case:incomplete");
    const ticket = generation;
    const current = () => attached && ticket === generation;
    const assertCurrent = () => { if (!current()) throw new Error("load_case:stale_model"); };
    publish({ status: "running", rows: [], current: "", error: "" });
    try {
      await withSolver(current, async solve => {
        for (const entry of entries) {
          assertCurrent();
          if (snapshot.status === "stopping") break;
          publish({ current: entry.name });
          const result = await solve(applyLoadCase(kind, model, entry));
          assertCurrent();
          if (!result.jobId || snapshot.rows.some(row => row.jobId === result.jobId) ||
              ![result.displacement, result.stress].every(value => Number.isFinite(value) && value >= 0)) {
            throw new Error("load_case:invalid_result");
          }
          publish({ rows: [...snapshot.rows, { ...result, name: entry.name }] });
        }
      });
      assertCurrent();
      publish({ status: snapshot.rows.length === entries.length ? "completed" : "stopped", current: "" });
      return snapshot;
    } catch (error) {
      if (current()) publish({ status: "failed", error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  return {
    entries, compare, busy,
    attach() {
      attached = true;
      return () => { attached = false; generation++; };
    },
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getSnapshot: () => snapshot,
    stop() {
      // Never claim that the in-flight backend job was cancelled.
      if (snapshot.status === "running") publish({ status: "stopping" });
      return snapshot;
    },
  };
}

export type CaseSeries = ReturnType<typeof createCaseSeries>;
