import test from "node:test";
import assert from "node:assert/strict";

import { createWorkbenchProjectStorageController } from "../../src/components/workbench/workbench-project-storage-controller.ts";
import { readProjectAnalysis, smallNodalDisplacements } from "../../src/lib/projects/project-analysis-reader.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { createWorkbenchFeedback } from "../../src/components/workbench/workbench-feedback.ts";
import { workbenchLibraryRecordSources, workbenchLibraryVersionSources } from "../../src/components/workbench/workbench-library-record-source.ts";
import type { JobEnvelope, JobState } from "../../src/lib/api/fem-shared.ts";
import type { ProjectRecord } from "../../src/lib/api/project-types.ts";
import type { WorkbenchAdminDataBackendService } from "../../src/lib/workbench/admin-data-backend-service-core.ts";
import type { WorkbenchProjectLibraryBackendService } from "../../src/lib/workbench/project-library-backend-service-core.ts";

function projectRecord(): ProjectRecord {
  return {
    description: "bundle export",
    inserted_at: "2026-06-29T00:00:00.000Z",
    models: [],
    name: "Project A",
    project_id: "project-a",
    updated_at: "2026-06-29T00:00:00.000Z",
  };
}

function jobState(jobId: string): JobState {
  return {
    has_result: true,
    job_id: jobId,
    project_id: "project-a",
    progress: 1,
    status: "completed",
    worker_id: "worker-a",
  };
}

function adminDataService(calls: string[]): WorkbenchAdminDataBackendService {
  return {
    deleteJob: async (jobId) => ({ deleted: true, job: jobState(jobId) }),
    deleteResult: async (jobId) => ({ deleted: true, job_id: jobId, result: {} }),
    fetchJob: async <TResult = unknown>(jobId: string): Promise<JobEnvelope<TResult>> => {
      calls.push(`fetch-job:${jobId}`);
      return {
        job: jobState(jobId),
        result: { displacement: 1.5 } as TResult,
      };
    },
    fetchResults: async () => ({ results: [] }),
    listResults: async () => [],
    updateJob: async (jobId) => ({ job: jobState(jobId) }),
    updateResult: async (jobId, result) => ({ job_id: jobId, result }),
  };
}

function projectLibraryService(calls: string[]): WorkbenchProjectLibraryBackendService {
  return {
    createModel: async () => {
      throw new Error("unused");
    },
    createModelVersion: async () => {
      throw new Error("unused");
    },
    createProject: async () => {
      throw new Error("unused");
    },
    deleteModel: async () => {
      throw new Error("unused");
    },
    deleteModelVersion: async () => {
      throw new Error("unused");
    },
    deleteProject: async () => {
      throw new Error("unused");
    },
    fetchModel: async (modelId) => {
      calls.push(`fetch-model:${modelId}`);
      return {
        model: {
          inserted_at: "2026-06-29T00:00:00.000Z",
          kind: "truss_2d",
          model_id: modelId,
          model_schema_version: "kyuubiki.model/v1",
          name: "Model A",
          payload: {},
          project_id: "project-a",
          updated_at: "2026-06-29T00:00:00.000Z",
        },
      };
    },
    fetchModelVersion: async () => {
      throw new Error("unused");
    },
    fetchModelVersions: async (modelId) => {
      calls.push(`fetch-versions:${modelId}`);
      return { versions: [] };
    },
    fetchProjects: async () => ({ projects: [] }),
    updateModel: async () => {
      throw new Error("unused");
    },
    updateModelVersion: async () => {
      throw new Error("unused");
    },
    updateProject: async () => {
      throw new Error("unused");
    },
  };
}

function baseController(
  calls: string[],
  getSelectedProject: () => ProjectRecord | null = projectRecord,
  overrides: Partial<Parameters<typeof createWorkbenchProjectStorageController>[0]> = {},
) {
  const projects = [projectRecord()];
  projects[0].models = [{ model_id: "model-a", project_id: "project-a" } as any];
  const versions = [{ model_id: "model-a", project_id: "project-a", version_id: "version-a" } as any];
  workbenchLibraryRecordSources.mark(projects); workbenchLibraryVersionSources.mark(versions);
  return createWorkbenchProjectStorageController({
    projectContext: createWorkbenchProjectContext({ projectId: "project-a", modelId: "model-a", versionId: null }),
    feedback: createWorkbenchFeedback(), sourceChangedLabel: "Refresh the record source",
    getProjects: () => projects, getModelVersions: () => versions,
    removeConfirmedLibraryRecord: () => {},
    activeMaterial: "steel",
    adminDataBackendService: adminDataService(calls),
    getPersistedModelEffects: () => ({}),
    getSelectedProject,
    getSelectedProjectModels: () => [{ model_id: "model-a" }],
    fetchJobHistory: async () => ({ jobs: [jobState("job-a")] }),
    loadedModelName: "Model A",
    projectDescriptionDraft: "",
    projectLibraryBackendService: projectLibraryService(calls),
    projectNameDraft: "Project A",
    refreshProjects: async () => {},
    refreshVersions: async () => {},
    selectedModelId: "model-a",
    selectedProjectId: "project-a",
    selectedVersionId: null,
    serializeCurrentModel: () => ({ model_schema_version: "kyuubiki.model/v1" }),
    setMessage: () => {},
    setModelVersions: () => {},
    setSelectedModelId: () => {},
    setSelectedProjectId: () => {},
    setSelectedVersionId: () => {},
    startTransition: (callback) => callback(),
    studyKind: "truss_2d",
    t: {
      initialFailed: "failed",
      projectExported: "exported",
      projectExportedPartial: "partial",
      projectRequired: "project required",
    },
    ...overrides,
  });
}

for (const kind of ["model", "version"] as const) for (const admission of ["unmarked", "copied", "foreign", "stale", "disposed"]) {
  test(`saved ${kind} navigation rejects ${admission} catalog admission without a payload read`, async () => {
    const calls: string[] = [];
    const record = { model_id: "model-a", project_id: "project-a", version_id: "version-a" } as any;
    const projects = [{ ...projectRecord(), models: [record] }], versions = [record];
    const context = createWorkbenchProjectContext({ projectId: "project-a", modelId: "model-a", versionId: "version-a" });
    const feedback = createWorkbenchFeedback();
    const registry = kind === "model" ? workbenchLibraryRecordSources : workbenchLibraryVersionSources;
    const catalog = kind === "model" ? projects : versions;
    if (admission !== "unmarked") registry.mark(catalog);
    const source = registry.sourceOf(catalog), original = source?.isCurrent;
    if (admission === "stale" && source) source.isCurrent = () => false;
    if (admission === "disposed") { context.dispose(); feedback.dispose(); }
    try {
      const controller = baseController(calls, projectRecord, { projectContext: context, feedback,
        getProjects: () => projects, getModelVersions: () => versions,
        getPersistedModelEffects: () => assert.fail("rejected navigation cannot access payload effects"),
        setMessage: (message) => { calls.push(message); } });
      const input = admission === "copied" ? { ...record } : admission === "foreign" ? { ...record, project_id: "other" } : record;
      assert.equal((await (kind === "model" ? controller.openSavedModel(input) : controller.openSavedVersion(input))).ok, false);
      assert.equal(calls.length, admission === "disposed" ? 0 : 1);
      if (calls.length) assert.match(calls[0], /WORKBENCH_RECORD_SOURCE_CHANGED/);
    } finally { if (source && original) source.isCurrent = original; }
  });
}

for (const action of ["updateProjectRecord", "deleteProjectRecord", "saveModelVersion", "deleteSavedModelRecord",
  "renameSelectedVersion", "deleteSelectedVersion"] as const) for (const failed of [false, true]) {
  test(`GUI ${action} suppresses late ${failed ? "failure" : "confirmation"} from an old source`, async () => {
    const calls: string[] = [], projects = [projectRecord()];
    const version = { project_id: "project-a", model_id: "model-a", version_id: "version-a" } as any;
    projects[0].models = [{ ...version }];
    const versions = [version];
    workbenchLibraryRecordSources.mark(projects); workbenchLibraryVersionSources.mark(versions);
    const context = createWorkbenchProjectContext({ projectId: "project-a", modelId: "model-a", versionId: "version-a" });
    const source = action.includes("Version") && action !== "saveModelVersion"
      ? workbenchLibraryVersionSources.sourceOf(versions)! : workbenchLibraryRecordSources.sourceOf(projects)!;
    const original = source.isCurrent, service = projectLibraryService(calls);
    const write = async () => { calls.push("write"); source.isCurrent = () => false;
      if (failed) throw new Error("obsolete failure"); return { project: projects[0], model: projects[0].models![0], version }; };
    for (const method of ["updateProject", "deleteProject", "createModelVersion", "deleteModel", "updateModelVersion", "deleteModelVersion"] as const) service[method] = write as never;
    let completed = Promise.resolve();
    try {
      const controller = baseController(calls, projectRecord, { projectContext: context, selectedVersionId: "version-a",
        getProjects: () => projects, getModelVersions: () => versions, projectLibraryBackendService: service,
        removeConfirmedLibraryRecord: () => { calls.push("remove"); },
        refreshProjects: async () => { calls.push("refresh"); }, refreshVersions: async () => { calls.push("refresh"); },
        setSelectedProjectId: () => { calls.push("apply"); }, setSelectedModelId: () => { calls.push("apply"); },
        setSelectedVersionId: () => { calls.push("apply"); }, setModelVersions: () => { calls.push("apply"); },
        setMessage: () => { calls.push("message"); }, startTransition: (callback) => { completed = Promise.resolve(callback()); } });
      if (action === "saveModelVersion") controller.saveModelVersion(false); else controller[action]();
      await completed;
      assert.deepEqual(calls, ["write"]);
      assert.deepEqual(context.current(), { projectId: "project-a", modelId: "model-a", versionId: "version-a" });
    } finally { source.isCurrent = original; }
  });
}

for (const fails of [false, true]) for (const edited of [false, true]) {
  test(`GUI checkpoint uses one atomic write and preserves local selection on failure=${fails}, edited=${edited}`, async () => {
    const calls: string[] = [], service = projectLibraryService(calls);
    const context = createWorkbenchProjectContext({ projectId: "project-a", modelId: "model-a", versionId: "version-a" });
    let completed: Promise<void> = Promise.resolve();
    service.updateModel = async () => assert.fail("save must not update the model before checkpointing");
    service.createModelVersion = async (modelId, input) => {
      assert.equal(input.expected_version_id, "version-a");
      assert.ok(!("expected_version_id" in input.payload));
      calls.push(`checkpoint:${modelId}:${input.name}`);
      if (edited) context.draftChanged();
      if (fails) throw new Error("checkpoint rejected");
      return { version: { ...input, version_id: "version-new", model_id: modelId, project_id: "project-a",
        name: input.name!, kind: input.kind!, model_schema_version: "kyuubiki.model/v1", version_number: 2,
        inserted_at: "2026-09-13T00:00:00Z", updated_at: "2026-09-13T00:00:00Z" } };
    };
    const controller = baseController(calls, projectRecord, {
      projectContext: context,
      selectedVersionId: "version-a", projectLibraryBackendService: service,
      startTransition: (callback) => { completed = Promise.resolve(callback()); },
      setSelectedVersionId: (id) => { calls.push(`selected:${id}`); },
      setMessage: (message) => { calls.push(`message:${message}`); },
      t: { modelSaved: "saved", initialFailed: "failed" },
    });
    controller.saveModelVersion(false);
    await completed;
    if (edited) {
      assert.deepEqual(calls, ["checkpoint:model-a:Model A"]);
      assert.equal(context.current().versionId, "version-a");
      return;
    }
    assert.deepEqual(calls, fails ? ["checkpoint:model-a:Model A", "message:checkpoint rejected"]
      : ["checkpoint:model-a:Model A", "selected:version-new", "message:saved"]);
  });
}

test("each export includes new batch jobs without waiting for the history UI", async () => {
  let jobs = [jobState("manual")];
  const controller = baseController([], projectRecord, {
    fetchJobHistory: async () => ({ jobs }),
  });
  const first = await controller.buildProjectBundleJson();
  assert.deepEqual(JSON.parse(first.bundle).results.map((r: JobState) => r.job_id), ["manual"]);
  jobs = [...jobs, jobState("over-limit"), jobState("under-limit")];
  const bundle = await controller.buildProjectBundleJson("compact");
  const archive = JSON.parse(bundle.bundle);
  assert.equal(bundle.partial, false);
  assert.deepEqual(archive.jobs, jobs);
  assert.deepEqual(archive.results.map((r: JobState) => r.job_id), jobs.map(job => job.job_id));
});

test("an unreadable or ambiguous job manifest cannot be exported as an empty success", async () => {
  for (const mode of ["offline", "duplicate", "invalid"]) {
    const calls: string[] = [];
    const controller = baseController(calls, projectRecord, {
      fetchJobHistory: async () => {
        if (mode === "offline") throw Error("history unavailable");
        const job = jobState("a");
        return { jobs: mode === "duplicate" ? [job, job] : [{ ...job, progress: -1 }] };
      },
    });
    await assert.rejects(controller.buildProjectBundleJson(), /history unavailable|JOB_HISTORY_INVALID/);
    assert.equal(calls.some(c => c.startsWith("fetch-job:")), false);
  }
});

test("switching projects during the history read stops further archive reads", async () => {
  const projectContext = createWorkbenchProjectContext({ projectId: "project-a", modelId: "model-a", versionId: null });
  const calls: string[] = [];
  const controller = baseController(calls, projectRecord, {
    projectContext,
    fetchJobHistory: async () => {
      projectContext.update({ projectId: "project-b", modelId: null, versionId: null });
      return { jobs: [jobState("old-job")] };
    },
  });
  await assert.rejects(controller.buildProjectBundleJson(), /Refresh the record source/);
  assert.equal(calls.some(c => c.startsWith("fetch-job:")), false);
});

test("large exports bound concurrent result reads and retain manifest order", async () => {
  const jobs = Array.from({length:32}, (_,i) => jobState("sample-" + i));
  let pending = 0, peak = 0;
  const service = adminDataService([]);
  const read = service.fetchJob;
  service.fetchJob = async <T>(id:string) => {
    peak = Math.max(peak, ++pending);
    await new Promise(ok => setTimeout(ok, id.endsWith("0") ? 5 : 1));
    pending--;
    return read<T>(id);
  };
  const controller = baseController([], projectRecord, {
    fetchJobHistory: async () => ({ jobs }), adminDataBackendService:service,
  });
  const archive = await controller.buildProjectBundleJson();
  assert.equal(archive.partial,false);
  assert.deepEqual(JSON.parse(archive.bundle).results.map((r:JobState)=>r.job_id), jobs.map(j=>j.job_id));
  assert.ok(peak > 1 && peak <= 8);
});

test("project bundle export reads job results through admin data backend service", async () => {
  const calls: string[] = [];
  const controller = baseController(calls);

  const payload = await controller.buildProjectBundleJson();
  const bundle = JSON.parse(payload.bundle) as {
    results: Array<{ job_id: string; result: Record<string, unknown> }>;
  };

  assert.equal(payload.partial, false);
  assert.deepEqual(bundle.results, [
    {
      job_id: "job-a",
      result: { displacement: 1.5 },
      status: "completed",
      worker_id: "worker-a",
    },
  ]);
  assert.deepEqual(calls, ["fetch-model:model-a", "fetch-versions:model-a", "fetch-job:job-a"]);
});

test("project storage download wrappers preserve explicit failure outcomes", async () => {
  const controller = baseController([], () => null);

  for (const download of [controller.downloadProjectBundleJson, controller.downloadProjectBundleZip]) {
    const result = await download();
    assert.equal(result.ok, false);
    if (result.ok) assert.fail("missing project must not report a successful download");
    assert.match(result.error.message, /project required/u);
  }
});

test("project export excludes foreign and unassigned jobs before fetching results", async () => {
  const calls: string[] = [];
  const controller = baseController(calls, projectRecord, {
    fetchJobHistory: async () => ({ jobs: [jobState("owned"), { ...jobState("foreign"), project_id: "project-b" },
      { ...jobState("unassigned"), project_id: undefined }] }),
  });
  const { bundle, partial } = await controller.buildProjectBundleJson();
  assert.equal(partial, false);
  assert.deepEqual(JSON.parse(bundle).jobs.map((entry: JobState) => entry.job_id), ["owned"]);
  assert.deepEqual(JSON.parse(bundle).results.map((entry: JobState) => entry.job_id), ["owned"]);
  assert.deepEqual(calls.filter((entry) => entry.startsWith("fetch-job:")), ["fetch-job:owned"]);
});

for (const mode of ["rejected", "missing", "null", "wrong-job", "wrong-project"]) {
  test(`project export reports a partial bundle for a ${mode} result`, async () => {
    const calls: string[] = [];
    const service = adminDataService(calls);
    service.fetchJob = async <TResult>() => {
      if (mode === "rejected") throw new Error("result unavailable");
      return {
        job: { ...jobState(mode === "wrong-job" ? "other-job" : "job-a"),
          ...(mode === "wrong-project" ? { project_id: "project-b" } : {}) },
        result: (mode === "missing" ? undefined : mode === "null" ? null : { displacement: 1 }) as TResult,
      };
    };
    const controller = baseController(calls, projectRecord, { adminDataBackendService: service });
    const { bundle, partial } = await controller.buildProjectBundleJson();
    assert.equal(partial, true);
    assert.equal(JSON.parse(bundle).jobs.length, 1);
    assert.deepEqual(JSON.parse(bundle).results, []);
  });
}

for (const mismatch of ["none", "planar", "explicit-unit", "other-schema", "version", "no-version", "unlisted", "case", "worker", "status",
  "no-result", "input-project", "input-version", "old-load"]) {
  test("project export pairs a job with its own historical truss version: " + mismatch, async () => {
    const service = projectLibraryService([]);
    const { model } = await service.fetchModel("model-a");
    model.kind = mismatch === "planar" ? "truss_2d" : "truss_3d";
    model.latest_version_id = "v2";
    const mesh = (load: number) => {
      const z = mismatch === "planar" ? {} : { z: 0, fix_z: true, load_z: 0 };
      return {
        nodes: [{ id: "n0", x: 0, y: 0, fix_x: true, fix_y: true, load_x: 0, load_y: 0, ...z },
          { id: "n1", x: 0, y: 1, fix_x: true, fix_y: false, load_x: 0, load_y: load, ...z }],
        elements: [{ id: "e0", node_i: 0, node_j: 1, area: 1e-5, youngs_modulus: 69e9 }],
      };
    };
    const versions = [-120, -120.12].map((load, i) => ({
      ...model, version_id: "v" + (i + 1), version_number: i + 1, payload: mesh(load),
      model_schema_version: mismatch === "other-schema" ? "external" : model.model_schema_version,
    }));
    service.fetchModel = async () => ({ model });
    service.fetchModelVersions = async () => ({ versions });
    const jobHistory = ["v1", mismatch === "unlisted" ? "other" : "v2"].map((id, i) =>
      ({ ...jobState("job-" + i), model_version_id: id, simulation_case_id: "case-" + i }));
    if (mismatch === "explicit-unit") Object.assign(jobHistory[0], { units: { uy: "m", load_y: "N" } });
    const before = structuredClone(jobHistory);
    const admin = adminDataService([]);
    admin.fetchJob = async <TResult>(jobId: string) => {
      const newer = jobId === "job-1";
      const job: JobState = { ...jobHistory[newer ? 1 : 0] };
      const solved: Record<string, unknown> = mesh(newer && mismatch !== "old-load" ? -120.12 : -120);
      if (newer) {
        if (mismatch === "version") job.model_version_id = "v1";
        if (mismatch === "no-version") job.model_version_id = null;
        if (mismatch === "case") job.simulation_case_id = "case-0";
        if (mismatch === "worker") job.worker_id = "other";
        if (mismatch === "status") job.status = "failed";
        if (mismatch === "no-result") job.has_result = false;
        if (mismatch === "input-project") solved.project_id = "other";
        if (mismatch === "input-version") solved.model_version_id = "v1";
      }
      return { job, result: { input: solved, nodes: [{ id: "n0", uy: 0 }, { id: "n1", uy: newer ? -0.00045 : -0.00044 }] } as TResult };
    };
    const { bundle, partial } = await baseController([], projectRecord, {
      projectLibraryBackendService: service, adminDataBackendService: admin, fetchJobHistory: async () => ({ jobs: jobHistory }),
    }).buildProjectBundleJson();
    assert.equal(partial, !["none", "planar", "explicit-unit", "other-schema"].includes(mismatch));
    const doc = JSON.parse(bundle);
    assert.equal(doc.jobs.length, 2);
    assert.deepEqual(doc.results.map((r: JobState) => r.job_id), partial ? ["job-0"] : ["job-0", "job-1"]);
    assert.equal(doc.results[0].result.input.nodes[1].load_y, -120);
    assert.deepEqual(jobHistory, before);
    const { jobs, results } = readProjectAnalysis(doc);
    const units = mismatch === "planar" ? { ux: "m", uy: "m" } : { ux: "m", uy: "m", uz: "m" };
    const first = jobs.get("job-0");
    assert.deepEqual(first?.units, mismatch === "explicit-unit" ? { uy: "m", load_y: "N" } :
      mismatch === "other-schema" ? undefined : units);
    const table = smallNodalDisplacements(first, results.get("job-0"));
    if (mismatch === "other-schema") assert.equal(table, null);
    else assert.deepEqual(table, { unit: "m", values: [{ id: "n0", uy: 0 }, { id: "n1", uy: -0.00044 }] });
    if (partial) assert.equal(jobs.get("job-1")?.units, undefined);
  });
}

for (const result of [0, false, ""]) {
  test(`project export preserves the valid false-like result ${JSON.stringify(result)}`, async () => {
    const service = adminDataService([]);
    service.fetchJob = async <TResult>() => ({ job: jobState("job-a"), result: result as TResult });
    const { bundle, partial } = await baseController([], projectRecord, {
      adminDataBackendService: service,
    }).buildProjectBundleJson();
    assert.equal(partial, false);
    assert.equal(JSON.parse(bundle).results[0].result, result);
  });
}

test("project export retains available results when another result fails", async () => {
  const service = adminDataService([]);
  const fetchJob = service.fetchJob;
  service.fetchJob = async <TResult>(id: string) => {
    if (id === "unavailable") throw new Error("unavailable");
    return fetchJob<TResult>(id);
  };
  const { bundle, partial } = await baseController([], projectRecord, {
    fetchJobHistory: async () => ({ jobs: [jobState("available"), jobState("unavailable")] }),
    adminDataBackendService: service,
  }).buildProjectBundleJson();
  assert.equal(partial, true);
  assert.equal(JSON.parse(bundle).jobs.length, 2);
  assert.deepEqual(JSON.parse(bundle).results.map((entry: JobState) => entry.job_id), ["available"]);
});

for (const mismatch of ["model", "project", "latest", "version", "version project", "alias"]) {
  test("project export rejects mismatched model and version reads: " + mismatch, async () => {
    const service = projectLibraryService([]);
    const { model } = await service.fetchModel("model-a");
    const version = { ...model, version_id: "v1", version_number: 1 };
    if (mismatch === "model") model.model_id = "other";
    if (mismatch === "project") model.project_id = "another-project";
    if (mismatch === "latest") model.latest_version_id = "newer-version";
    if (mismatch === "version") version.model_id = "other";
    if (mismatch === "version project") version.project_id = "another-project";
    service.fetchModel = async () => ({ model });
    service.fetchModelVersions = async () => ({ versions: mismatch === "alias" ? [version, version] : [version] });
    const controller = baseController([], projectRecord, { projectLibraryBackendService: service });
    await assert.rejects(controller.buildProjectBundleJson(), /Refresh the record source/);
  });
}

test("a missing model is only a partial export when no project script requires it", async () => {
  const service = projectLibraryService([]);
  const { model } = await service.fetchModel("model-a");
  const project = { ...projectRecord(), models: [model] };
  service.fetchModel = async () => { throw new Error("offline"); };
  const controller = baseController([], () => project, {
    projectLibraryBackendService: service, getSelectedProjectModels: () => [model],
  });
  const out = await controller.buildProjectBundleJson();
  assert.equal(out.partial, true);
  const partial = JSON.parse(out.bundle);
  assert.deepEqual(partial.models, []);
  assert.equal(Object.hasOwn(partial.project, "models"), false);
  const { emptyProjectLese, newLeseGuid, saveLeseAsset } = await import("../../src/lib/projects/project-lese.ts");
  const lese = saveLeseAsset(emptyProjectLese(), { guid: newLeseGuid(), name: "Read.lese", source: "fn main() = 0" },
    ["model-a"], ["model-a"]);
  service.scripts = {
    checkImport: async () => {},
    open: project_id => ({
      read: async () => ({ project_id, revision: 1, lese }),
      save: async () => { throw new Error("unexpected write"); },
    }),
  };
  await assert.rejects(controller.buildProjectBundleJson(), /Refresh the record source/);
});
