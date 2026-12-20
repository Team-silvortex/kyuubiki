import type { CaseSeries } from "./load-case-series.ts";
import type { LoadStudy } from "./load-cases.ts";

export type CaseSource = {
  projectId: string | null;
  modelId: string | null;
  selectedVersionId: string | null;
};

const stressMeasure: Record<LoadStudy, string> = {
  beam_1d: "max_bending_stress",
  frame_2d: "max_combined_stress",
  truss_2d: "max_absolute_axial_stress",
  truss_3d: "max_absolute_axial_stress",
};

// Use the validated scalar rows, not the viewport's optional, memory-limited field cache.
// The selected version identifies the editor context, NOT the input of a derived job.
export function loadCaseReport(series: CaseSeries, source: CaseSource) {
  const { runId, resumedFrom, status, maxParallel, rows } = series.getSnapshot();
  if (!runId || status === "idle" || status === "running" || status === "stopping") {
    throw new Error("load_case:report_not_ready");
  }
  const confirmed = new Map(rows.map(row => [row.name, row]));
  return {
    format: "kyuubiki.load-case-report/v1",
    study: series.kind,
    editor: { projectId: source.projectId, modelId: source.modelId, selectedVersionId: source.selectedVersionId },
    runId, resumedFrom, status, maxParallel,
    total: series.entries.length, completed: rows.length,
    units: { maxDisplacement: "m", maxStress: "Pa" },
    stressMeasure: stressMeasure[series.kind],
    cases: series.entries.map(({ name }) => {
      const row = confirmed.get(name);
      if (!row) return { name, status: status === "stopped" ? "not_dispatched" : "unconfirmed" };
      return {
        name, status: "completed",
        sourceRunId: row.sourceRunId ?? runId, jobId: row.jobId, workerId: row.workerId ?? null,
        maxDisplacement: row.displacement, maxStress: row.stress,
      };
    }),
  };
}
