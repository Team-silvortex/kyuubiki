import type { Truss2dJobInput } from "../api/fem-2d-line";
import type { Truss3dJobInput } from "../api/fem-3d";
import { matchesJobReferences, resolveMemberJobInput } from "../api/fem-shared";
import { sameTrussInput } from "../models/truss-study-proof";
import { resolveSurfaceInput } from "../api/fem-2d-surface-input";
import { sameFieldInput } from "../models/field-input";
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

function checkVersionInput(version: ProjectBundle["model_versions"][number], input: unknown) {
  const { kind, payload } = version;
  // Compare the actual solver input to the historical checkpoint, not the
  // latest editable model. Artifact-only archives have no inline mesh to check.
  if (payload.model_artifact_ref && !payload.nodes && !payload.elements) return;
  if (kind === "heat_plane_triangle_2d" || kind === "heat_plane_quad_2d") {
    if ((payload.kind != null && payload.kind !== kind) || !Array.isArray(payload.nodes) ||
        !Array.isArray(payload.elements) || !sameFieldInput(resolveSurfaceInput(kind, payload), input)) {
      throw new Error("Archived heat input does not match the saved model version.");
    }
    return;
  }
  if (kind !== "truss_2d" && kind !== "truss_3d") return;
  const saved = payload as Truss2dJobInput | Truss3dJobInput;
  if ((payload.kind != null && payload.kind !== kind) ||
      !Array.isArray(saved.nodes) || !saved.nodes.length || !Array.isArray(saved.elements) || !saved.elements.length ||
      !sameTrussInput(input, resolveMemberJobInput(saved))) {
    throw new Error("Archived truss input does not match the saved model version.");
  }
}

// Both the live export and a reopened archive must validate against the
// job's own historical version, not the currently selected revision.
export function checkProjectResultInput(job: Record<string, unknown>, result: unknown,
  version?: ProjectBundle["model_versions"][number]) {
  const input = record(record(result)?.input);
  if (!matchesJobReferences(job, input)) throw new Error("Archived job and result disagree.");
  if (version) checkVersionInput(version, input);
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
    if (!matchesJobReferences(job, input)) throw new Error("Archived input belongs to another job or model.");
    jobs.set(job.job_id, job);
  }
  const versions = new Map(bundle.model_versions.map(version => [version.version_id, version]));
  const results = new Map<string, unknown>();
  for (const entry of bundle.results ?? []) {
    if (!entry || !jobs.has(entry.job_id) || results.has(entry.job_id) || entry.result == null) {
      throw new Error("Archive contains a duplicate, missing or unassociated result.");
    }
    const job = jobs.get(entry.job_id)!;
    const version = typeof job.model_version_id === "string" ? versions.get(job.model_version_id) : undefined;
    // No checkpoints is a valid standalone review. With a version ledger,
    // never reinterpret a dangling result as an independent summary.
    if (versions.size && job.model_version_id != null && !version) {
      throw new Error("Archived result references a missing model version.");
    }
    // Standalone review extracts retain failed entries for diagnosis. Their
    // domain reviewer decides whether comparisons are available.
    if (job.has_result === false ||
        (version && entry.status != null && job.status != null && entry.status !== job.status) ||
        (entry.worker_id != null && job.worker_id != null && entry.worker_id !== job.worker_id)) {
      throw new Error("Archived job and result disagree.");
    }
    checkProjectResultInput(job, entry.result, version);
    results.set(entry.job_id, entry.result);
  }
  return { name: bundle.project.name, description: bundle.project.description, jobs, results, versions,
    resultRecords: bundle.results ?? [] };
}
