import type { loadCaseReport } from "../workbench/load-case-report";
import type { BeamDesignReport } from "../workbench/beam-design-report";

export type EvidenceGrant = { action: "evidence"; runId: string; name: string } & (
  | { scope?: "cases" }
  | { scope: "design"; designId: string; scenario: "nominal" | "adverse" }
);

type Report = ReturnType<typeof loadCaseReport> | BeamDesignReport;
type Row = ReturnType<typeof loadCaseReport>["cases"][number] |
  BeamDesignReport["designs"][number]["results"][number];

function exactlyOne<T>(rows: T[], matches: (row: T) => boolean) {
  const found = rows.filter(matches);
  if (found.length !== 1) throw Error("load_case:row_unavailable");
  return found[0];
}

// Return just the granted scalar result. Plans, other candidates and raw fields
// must not cross the GUI bridge, even when the originating batch is large.
export function caseEvidence(grant: EvidenceGrant, report: Report, total: number) {
  if (!report || report.runId !== grant.runId || report.status !== "completed" ||
      report.completed !== total || report.total !== total || total < 1 ||
      report.units?.maxDisplacement !== "m" || report.units.maxStress !== "Pa") {
    throw Error("load_case:report_not_ready");
  }
  let row: Row;
  let design;
  if (grant.scope === "design") {
    if (!("designs" in report) || report.outcome === "incomplete") throw Error("load_case:report_not_ready");
    const robust = report.format === "kyuubiki.beam-design-envelope/v1";
    const candidate = exactlyOne(report.designs, d => d.id === grant.designId);
    const match = exactlyOne(candidate.results, r => r.name === grant.name &&
      (robust ? r.scenario === grant.scenario : grant.scenario === "nominal" && r.scenario === undefined));
    if (typeof match.passed !== "boolean" || typeof candidate.passed !== "boolean") throw Error("load_case:report_not_ready");
    row = match;
    design = { id: candidate.id, scenario: grant.scenario, casePassed: match.passed,
      designPassed: candidate.passed, lightest: report.lightestIds.includes(candidate.id) };
  } else {
    if (!("cases" in report)) throw Error("load_case:row_unavailable");
    row = exactlyOne(report.cases, item => item.name === grant.name);
  }
  if (row.status !== "completed" || !row.jobId || !row.sourceRunId ||
      !Number.isFinite(row.maxDisplacement) || !Number.isFinite(row.maxStress)) throw Error("load_case:row_unavailable");
  return { runId: report.runId, resumedFrom: report.resumedFrom, study: report.study, format: report.format,
    name: row.name, sourceRunId: row.sourceRunId, jobId: row.jobId, workerId: row.workerId, design,
    maxDisplacement: row.maxDisplacement, maxStress: row.maxStress, stressMeasure: report.stressMeasure,
    units: { maxDisplacement: "m", maxStress: "Pa" } };
}
