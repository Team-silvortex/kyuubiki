import { applyLoadCase, loadCases, type LoadStudy } from "./load-cases.ts";
import type { BatchModel } from "./model-batch-selection.ts";
import { measureCaseDifference, type CaseDifference, type CaseField, type CaseFields } from "./load-case-fields.ts";

export type CaseResult = { jobId: string; displacement: number; stress: number };
type Row = CaseResult & { name: string; previewable: boolean };
export type CaseComparison = { mode: "split" | "difference"; name: string };
type Preview = { name: string; jobId: string; field: CaseField;
  comparison?: CaseComparison & { jobId: string; delta?: CaseDifference } };
type Progress = {
  status: "idle" | "running" | "stopping" | "stopped" | "failed" | "completed";
  current: string;
  error: string;
  rows: readonly Row[];
  preview: Preview | null;
};

type Solve = (model: BatchModel) => Promise<CaseResult & { readFields?: (budget: number) => CaseFields | null }>;
export type WithCaseSolver = (current: () => boolean, run: (solve: Solve) => Promise<void>) => Promise<void>;

export function createCaseSeries(kind: LoadStudy, model: BatchModel) {
  const entries = loadCases(model);
  const listeners = new Set<() => void>();
  // Keep field buffers out of snapshots, script responses, history and project files.
  const fields = new Map<string, CaseFields>();
  let snapshot: Progress = { status: "idle", current: "", error: "", rows: [], preview: null };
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
    fields.clear();
    let budget = 64 * 1024 * 1024;
    publish({ status: "running", rows: [], current: "", error: "", preview: null });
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
          const { jobId, displacement, stress, readFields } = result;
          const packed = readFields?.(budget);
          if (packed) {
            budget -= packed.displacement.byteLength + packed.stress.byteLength +
              (packed.spatial ? packed.spatial.force.byteLength + packed.spatial.strain.byteLength : 0);
            fields.set(jobId, packed);
          }
          publish({ rows: [...snapshot.rows, { jobId, displacement, stress, name: entry.name, previewable: !!packed }] });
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
    entries, compare, busy, kind, model,
    fieldsFor: (jobId: string) => fields.get(jobId),
    preview(name: string | null, field: CaseField = snapshot.preview?.field ?? "deformation", pair?: CaseComparison) {
      if (!attached) throw new Error("load_case:stale_model");
      if (name === null) { publish({ preview: null }); return null; }
      if (busy()) throw new Error("load_case:busy");
      if (field !== "stress" && field !== "deformation") throw new Error("load_case:invalid_field");
      const row = snapshot.rows.find(row => row.name === name);
      if (!row?.previewable) throw new Error("load_case:preview_unavailable");
      const preview: Preview = { name, field, jobId: row.jobId };
      if (pair) {
        if (pair.mode !== "split" && pair.mode !== "difference") throw new Error("load_case:invalid_view");
        if (pair.name === name) throw new Error("load_case:same_case");
        const other = snapshot.rows.find(item => item.name === pair.name);
        if (!other?.previewable) throw new Error("load_case:preview_unavailable");
        preview.comparison = { mode: pair.mode, name: other.name, jobId: other.jobId };
        if (pair.mode === "difference") {
          preview.comparison.delta = measureCaseDifference(model, fields.get(row.jobId)!, fields.get(other.jobId)!);
        }
      }
      publish({ preview });
      return preview;
    },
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
