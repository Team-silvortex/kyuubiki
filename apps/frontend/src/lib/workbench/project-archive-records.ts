import type { JobResultRecord, JobState } from "../api/fem-shared";
import type { ModelVersionRecord } from "../api/project-types";
import { checkProjectResultInput } from "../projects/project-analysis-reader";
import type { WorkbenchAdminDataBackendService } from "./admin-data-backend-service-core";
import { readWorkbenchJobHistory, type WorkbenchJobHistoryBackendService } from "./job-history-backend-service-core";
import type { WorkbenchProjectLibraryBackendService } from "./project-library-backend-service-core";
import { knownSource } from "./workflow-result-fields";

// A native history row has no display units. Only attach the registered
// displacement fields after checking the result against its own inline model.
function archivedJob(job: JobState, version: ModelVersionRecord | undefined) {
  if (!version || version.model_schema_version !== "kyuubiki.model/v1" ||
      (version.kind !== "truss_2d" && version.kind !== "truss_3d") ||
      !Array.isArray(version.payload.nodes) || job.status !== "completed" || Object.hasOwn(job, "units")) return job;
  const artifact = "result/" + version.kind;
  const axes = version.kind === "truss_3d" ? ["ux", "uy", "uz"] : ["ux", "uy"];
  const units = Object.fromEntries(axes.map(key => [key, knownSource(artifact, "/" + key, "/nodes")]));
  return { ...job, units };
}

type ArchiveSource = {
  projectId: string;
  models: readonly { model_id: string }[];
  library: Pick<WorkbenchProjectLibraryBackendService, "fetchModel" | "fetchModelVersions">;
  fetchJobHistory: WorkbenchJobHistoryBackendService["fetchHistory"];
  fetchJob: WorkbenchAdminDataBackendService["fetchJob"];
  assertCurrent: () => void;
  sourceChangedLabel: string;
};

// Keep manifest order, with a fixed upper bound on in-flight reads. Loss of
// project authority aborts the export; individual read errors are partial.
async function readRows<Row, Value>(rows: readonly Row[], guard: () => void, read: (row: Row) => Promise<Value>) {
  const settled: PromiseSettledResult<Value>[] = [];
  const width = 8;
  for (let start = 0; start < rows.length; start += width) {
    guard();
    settled.push(...await Promise.allSettled(rows.slice(start, start + width).map(read)));
  }
  guard();
  return settled;
}

export async function readProjectArchiveRecords(source: ArchiveSource) {
  const { projectId, models, library, assertCurrent, sourceChangedLabel } = source;
  // Never derive completeness from a paged, deferred, or stale UI selection.
  assertCurrent();
  const history = readWorkbenchJobHistory(await source.fetchJobHistory());
  const jobs = history.filter(job => job.project_id === projectId);
  const modelReads = await readRows(models, assertCurrent, async ({ model_id }) => {
    const { model } = await library.fetchModel(model_id);
    assertCurrent();
    const { versions } = await library.fetchModelVersions(model_id);
    return { model, versions };
  });

  // A failed read can be reported as partial, but a switched owner cannot.
  const modelIds = new Set<string>();
  const versionsById = new Map<string, ModelVersionRecord>();
  const details = modelReads.flatMap((entry, index) => {
    if (entry.status !== "fulfilled") return [];
    const { model, versions } = entry.value;
    if (!model || model.project_id !== projectId || model.model_id !== models[index].model_id ||
        modelIds.has(model.model_id) || !Array.isArray(versions)) throw new Error(sourceChangedLabel);
    modelIds.add(model.model_id);
    for (const version of versions) {
      if (!version?.version_id || version.project_id !== projectId || version.model_id !== model.model_id ||
          versionsById.has(version.version_id)) throw new Error(sourceChangedLabel);
      versionsById.set(version.version_id, version);
    }
    if (model.latest_version_id && !versions.some(v => v.version_id === model.latest_version_id)) {
      throw new Error(sourceChangedLabel);
    }
    return [entry.value];
  });

  const requested = jobs.filter(job => job.has_result === true);
  const reads = await readRows(requested, assertCurrent, async (listed): Promise<JobResultRecord | null> => {
    const { job, result } = await source.fetchJob(listed.job_id);
    if (result == null || job.has_result === false || job.job_id !== listed.job_id ||
        job.project_id !== projectId || job.status !== listed.status || job.worker_id !== listed.worker_id ||
        (job.model_version_id ?? null) !== (listed.model_version_id ?? null) ||
        (job.simulation_case_id ?? null) !== (listed.simulation_case_id ?? null)) return null;
    const version = job.model_version_id == null ? undefined : versionsById.get(job.model_version_id);
    if (job.model_version_id != null && !version) return null;
    checkProjectResultInput(job, result, version);
    return { job_id: job.job_id, status: job.status, worker_id: job.worker_id, result };
  });
  const results = reads.flatMap(entry => entry.status === "fulfilled" && entry.value !== null ? [entry.value] : []);
  const included = new Set(results.map(result => result.job_id));
  return {
    modelIds,
    models: details.map(entry => entry.model),
    modelVersions: details.flatMap(entry => entry.versions),
    jobs: jobs.map(job => job.model_version_id && included.has(job.job_id)
      ? archivedJob(job, versionsById.get(job.model_version_id)) : job),
    results,
    partial: details.length !== models.length || results.length !== requested.length ||
      jobs.some(job => typeof job.has_result !== "boolean"),
  };
}
