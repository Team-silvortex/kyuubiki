import { applyLoadCase, loadCases, type LoadStudy, type LoadCaseModel } from "./load-cases.ts";
import { measureCaseDifference, type CaseDifference, type CaseField, type CaseFields } from "./load-case-fields.ts";

export type CaseResult = { jobId: string; workerId?: string; displacement: number; stress: number };
type Row = CaseResult & { name: string; previewable: boolean; sourceRunId?: string };
export type CaseComparison = { mode: "split" | "difference"; name: string };
type Preview = { name: string; jobId: string; field: CaseField;
  comparison?: CaseComparison & { jobId: string; delta?: CaseDifference } };
export type CaseProgress = {
  contextId: string;
  runId: string | null;
  resumedFrom: string | null;
  status: "idle" | "running" | "stopping" | "stopped" | "failed" | "completed";
  current: string;
  active: readonly string[];
  maxParallel: number;
  error: string;
  rows: readonly Row[];
  preview: Preview | null;
};

type Solve = (model: LoadCaseModel) => Promise<CaseResult & { readFields?: (budget: number) => CaseFields | null }>;
export type WithCaseSolver = (current: () => boolean, run: (solve: Solve) => Promise<void>) => Promise<void>;

export const caseParallelLimits = [1, 2, 3, 4] as const;

export function checkedParallelism(value: unknown) {
  if (typeof value !== "number" || !caseParallelLimits.some(n => n === value)) {
    throw new Error("load_case:invalid_parallelism");
  }
  return value;
}

// A design grid reuses dispatch, receipt checks and stop/drain semantics. Expand
// only admitted jobs, and never cache alternative sections as editor fields.
type Projection = { entries: ReturnType<typeof loadCases>; inputAt(index: number): LoadCaseModel };
export function createCaseSeries(kind: LoadStudy, model: LoadCaseModel, projection?: Projection) {
  const entries = projection?.entries ?? loadCases(model);
  const missing = entries.filter(entry => entry.missing).length;
  const contextId = "cases-" + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
  let attempt = 0;
  let previewRevision = 0;
  const listeners = new Set<() => void>();
  // Keep field buffers out of snapshots, script responses, history and project files.
  const fields = new Map<string, CaseFields>();
  const fieldLimit = 64 * 1024 * 1024;
  let budget = fieldLimit;
  let snapshot: CaseProgress = { contextId, runId: null, resumedFrom: null, status: "idle", current: "", active: [], maxParallel: 1,
    error: "", rows: [], preview: null };
  let attached = false;
  let generation = 0;
  const busy = () => snapshot.status === "running" || snapshot.status === "stopping";
  function publish(change: Partial<CaseProgress>) {
    // Revisiting the same case after a manual switch must invalidate an
    // outstanding viewport grant, even if the job and field match again.
    if ("preview" in change) previewRevision++;
    snapshot = { ...snapshot, ...change };
    listeners.forEach(fn => fn());
  }
  async function compare(withSolver: WithCaseSolver, parallel: unknown = 1, resume?: { runId: unknown }) {
    if (!attached) throw new Error("load_case:stale_model");
    if (busy()) throw new Error("load_case:busy");
    if (!entries.length) throw new Error("load_case:empty");
    if (missing) throw new Error("load_case:incomplete");
    const maxParallel = checkedParallelism(parallel);
    const ticket = generation;
    const current = () => attached && ticket === generation;
    const assertCurrent = () => { if (!current()) throw new Error("load_case:stale_model"); };
    // A clean stop drains every admitted job, so confirmed rows form a prefix.
    // A failed or detached batch may have unconfirmed jobs: never silently resubmit it.
    if (resume && (!snapshot.runId || resume.runId !== snapshot.runId)) throw new Error("load_case:stale_run");
    if (resume && (snapshot.status !== "stopped" || snapshot.active.length ||
        snapshot.rows.some((row, i) => row.name !== entries[i]?.name))) throw new Error("load_case:not_resumable");
    const resumedFrom = resume ? snapshot.runId : null;
    const rows: Row[] = resumedFrom ? snapshot.rows.map(row => ({
      ...row, sourceRunId: row.sourceRunId ?? resumedFrom,
    })) : [];
    if (!resumedFrom) {
      fields.clear();
      budget = fieldLimit;
    }
    const active = new Set<string>();
    const jobs = new Set(rows.map(row => row.jobId));
    let failed: { name: string; error: unknown } | undefined;
    let next = rows.length;
    const progress = () => ({ current: [...active].join(" · "), active: [...active] });
    publish({ status: "running", runId: contextId + "." + (++attempt), resumedFrom, rows: rows.slice(), ...progress(),
      maxParallel, error: "", preview: null });
    try {
      await withSolver(current, async solve => {
        // Keep the lease until every admitted job settles, including after a failure or a stop.
        async function lane() {
          while (current() && !failed && snapshot.status === "running" && next < entries.length) {
            const index = next++;
            const entry = entries[index];
            active.add(entry.name);
            publish(progress());
            try {
              const result = await solve(projection ? projection.inputAt(index) : applyLoadCase(kind, model, entry));
              assertCurrent();
              const { jobId, workerId, displacement, stress, readFields } = result;
              if (!jobId || jobs.has(jobId) ||
                  ![displacement, stress].every(value => Number.isFinite(value) && value >= 0)) {
                throw new Error("load_case:invalid_result");
              }
              jobs.add(jobId);
              const packed = !projection && readFields?.(budget);
              if (packed) {
                budget -= packed.displacement.byteLength + packed.stress.byteLength +
                  (packed.spatial ? packed.spatial.force.byteLength + packed.spatial.strain.byteLength : 0);
                fields.set(jobId, packed);
              }
              rows[index] = { jobId, ...(workerId && { workerId }), displacement, stress, name: entry.name, previewable: !!packed };
            } catch (error) {
              failed ??= { name: entry.name, error };
            } finally {
              active.delete(entry.name);
              if (current()) publish({ ...progress(), rows: rows.filter(Boolean), ...(failed && { status: "stopping" }) });
            }
          }
        }
        await Promise.all(Array.from({ length: Math.min(maxParallel, entries.length) }, lane));
        if (failed) throw failed.error;
      });
      assertCurrent();
      publish({ status: snapshot.rows.length === entries.length ? "completed" : "stopped", current: "" });
      return snapshot;
    } catch (error) {
      if (current()) publish({ status: "failed", current: failed?.name ?? "", active: [],
        error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  return {
    entries, compare, busy, kind, model,
    // Small enough to read on each GUI observation; numerical rows stay opt-in.
    summary() {
      const { runId, resumedFrom, status, active, maxParallel, rows } = snapshot;
      return { contextId, runId, resumedFrom, status, maxParallel, total: entries.length, missing, previewRevision,
        active: active.length, completed: rows.length };
    },
    assertScope(scope: { contextId?: unknown; runId?: unknown; previewRevision?: unknown }) {
      if (!attached || (scope.contextId !== undefined && scope.contextId !== contextId)) {
        throw new Error("load_case:stale_model");
      }
      if (scope.runId !== undefined && scope.runId !== snapshot.runId) throw new Error("load_case:stale_run");
      if (scope.previewRevision !== undefined && scope.previewRevision !== previewRevision) {
        throw new Error("load_case:stale_preview");
      }
    },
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
