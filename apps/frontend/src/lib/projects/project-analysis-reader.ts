import type { ProjectBundle } from "./project-format";

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export function smallNodalDisplacements(job: Record<string, unknown> | undefined, result: unknown) {
  const nodes = record(result)?.nodes;
  const unit = record(job?.units)?.uy;
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 20 || typeof unit !== "string" || !unit.trim()) return null;
  const values: Array<{ id: string; uy: number }> = [];
  for (const node of nodes) {
    if (typeof node?.id !== "string" || !node.id || !Number.isFinite(node.uy) || values.some((v) => v.id === node.id)) return null;
    values.push({ id: node.id, uy: node.uy });
  }
  return { unit, values };
}

// An archive is evidence of historical work, never a source of runnable job handles.
export function readProjectAnalysis(bundle: ProjectBundle) {
  const jobs = new Map<string, Record<string, unknown>>();
  for (const job of bundle.jobs ?? []) {
    if (!job || typeof job.job_id !== "string" || !job.job_id.trim() || jobs.has(job.job_id) ||
        !bundle.project.project_id || job.project_id !== bundle.project.project_id) {
      throw new Error("Archive contains a foreign, duplicate or unidentified job.");
    }
    const input = record(job.input);
    if (input?.job_id != null && input.job_id !== job.job_id) throw new Error("Archived input belongs to another job.");
    jobs.set(job.job_id, job);
  }
  const results = new Map<string, unknown>();
  for (const record of bundle.results ?? []) {
    if (!record || !jobs.has(record.job_id) || results.has(record.job_id) || record.result == null) {
      throw new Error("Archive contains a duplicate, missing or unassociated result.");
    }
    const job = jobs.get(record.job_id)!;
    if (job.has_result === false || (record.worker_id != null && job.worker_id != null &&
        record.worker_id !== job.worker_id)) throw new Error("Archived job and result disagree.");
    results.set(record.job_id, record.result);
  }
  return { name: bundle.project.name, description: bundle.project.description, jobs, results,
    resultRecords: bundle.results ?? [] };
}
