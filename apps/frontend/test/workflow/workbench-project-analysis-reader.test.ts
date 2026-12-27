import test from "node:test";
import assert from "node:assert/strict";
import { resolveMemberJobInput } from "../../src/lib/api/fem-shared.ts";
import { readProjectAnalysis } from "../../src/lib/projects/project-analysis-reader.ts";
import type { ProjectBundle } from "../../src/lib/projects/project-format.ts";
import { historyResult } from "../support/history-result-fixture.ts";

const project = { project_id: "p", name: "Support", inserted_at: "", updated_at: "" };

function archive(kind: "truss_2d" | "truss_3d") {
  function run(version: number, load: number) {
    const job_id = "j" + version;
    const version_id = "v" + version;
    const result = historyResult(kind);
    const payload = result.input;
    payload.nodes[1].load_y = -load;
    payload.materials = [{ id: "alloy", name: "Alloy", youngs_modulus: 69e9 }];
    payload.elements[0].material_id = "alloy";
    payload.elements[0].youngs_modulus = 10e9;
    result.input = resolveMemberJobInput(payload);
    const model = { ...project, model_id: "m", kind, payload, model_schema_version: "kyuubiki.model/v1" };
    const job = { job_id, worker_id: "same", status: "completed", has_result: true,
      project_id: project.project_id, model_version_id: version_id };
    return { model, job, entry: { job_id, worker_id: job.worker_id, status: job.status, result },
      version: { ...model, version_id, version_number: version } };
  }
  const a = run(1, 120), b = run(2, 120.12);
  return {
    project_schema_version: "kyuubiki.project/v2", project, models: [b.model],
    model_versions: [b.version, a.version], jobs: [a.job, b.job], results: [b.entry, a.entry],
  } satisfies ProjectBundle;
}

for (const kind of ["truss_2d", "truss_3d"] as const) {
  test(kind + ": archive matches the referenced version, not the latest model or list order", () => {
    const bundle = archive(kind);
    const before = structuredClone(bundle);
    const { results } = readProjectAnalysis(bundle);
    assert.equal(results.get("j1"), bundle.results[1].result);
    assert.equal(results.get("j2"), bundle.results[0].result);
    assert.deepEqual(bundle, before);
  });

  test(kind + ": reject swapped results even when both outer records and worker match", () => {
    const bundle = archive(kind);
    const [a, b] = bundle.results;
    [a.result, b.result] = [b.result, a.result];
    assert.throws(() => readProjectAnalysis(bundle), /model version/);
  });

  test(kind + ": a missing checkpoint cannot downgrade a versioned result to a summary", () => {
    const bundle = archive(kind);
    bundle.model_versions.pop();
    assert.throws(() => readProjectAnalysis(bundle), /missing model version/);

    // A partial export may still describe the job without attaching a result.
    bundle.results.pop();
    const { jobs, results } = readProjectAnalysis(bundle);
    assert.equal(jobs.size, 2);
    assert.equal(results.has("j1"), false);
    assert.equal(results.get("j2"), bundle.results[0].result);
  });

  test(kind + ": a changed saved material is not the solved material", () => {
    const bundle = archive(kind);
    bundle.model_versions[1].payload.materials[0].youngs_modulus = 70e9;
    assert.throws(() => readProjectAnalysis(bundle), /model version/);
  });
}

test("archive rejects contradictory job metadata without requiring optional echoes", () => {
  for (const key of ["job_id", "project_id", "model_version_id", "simulation_case_id"]) {
    const bundle = archive("truss_3d");
    Object.assign(bundle.jobs[1], { simulation_case_id: "case" });
    bundle.results[0].result.input[key] = "other";
    assert.throws(() => readProjectAnalysis(bundle), /disagree/);
  }
  const bundle = archive("truss_2d");
  bundle.results[0].status = "failed";
  assert.throws(() => readProjectAnalysis(bundle), /disagree/);
});

test("read-only extracts without checkpoints still expose their original summary", () => {
  const bundle = archive("truss_2d");
  bundle.model_versions = [];
  const summary = { marker: 42 };
  bundle.results[1].result = summary;
  bundle.results[1].status = "failed";
  const review = readProjectAnalysis(bundle);
  assert.equal(review.results.get("j1"), summary);
  assert.equal(review.resultRecords[1].status, "failed");
});
