import assert from "node:assert/strict";
import { analytical, compareBeamResult, compareInput } from "./workbench-beam-authoring-check.shared.mjs";

export function lightest(forceN) {
  return Array.from({ length: 31 }, (_, i) => (40 + i) / 10).find(d => analytical(d, forceN).feasible);
}

// Use the real backing store, not the editor's render cache or rounded labels.
export async function readGuidedVersions(read, paths, approvedForce, manual = false) {
  assert.equal(paths.length, 2);
  for (const path of paths) assert.match(path, /^\/api\/v1\/jobs\/[\w-]+$/);
  const rows = [];
  for (const [i, path] of paths.entries()) {
    const { job, result } = await read(path);
    const { version } = await read("/api/v1/model-versions/" + encodeURIComponent(job.model_version_id));
    assert.equal(job.status, "completed");
    // This direct beam solver reports no convergence history. A phase count
    // or a placeholder residual must not become an experimental measurement.
    assert.equal(job.iteration ?? null, null);
    assert.equal(job.residual ?? null, null);
    assert.equal(job.job_id, path.split("/").at(-1));
    assert.ok(job.worker_id);
    assert.equal(job.model_version_id, version.version_id);
    assert.equal(job.project_id, version.project_id);
    assert.equal(version.version_number, i + 1);
    assert.equal(version.kind, "beam_1d");
    const force = i && manual ? -5 : approvedForce;
    const depth = i && !manual ? lightest(force) : 4;
    for (const input of [version.payload, result.input]) {
      compareInput(input, depth, force);
    }
    const reference = compareBeamResult(result, depth, force);
    rows.push({ projectId: version.project_id, modelId: version.model_id, versionId: version.version_id,
      jobId: job.job_id, workerId: job.worker_id, depth, force,
      tipMm: result.nodes[2].uy * 1000, peakStressMPa: result.max_stress / 1e6, reference });
  }
  assert.equal(rows[0].projectId, rows[1].projectId);
  assert.equal(rows[0].modelId, rows[1].modelId);
  assert.notEqual(rows[0].versionId, rows[1].versionId);
  assert.notEqual(rows[0].jobId, rows[1].jobId);
  const { versions } = await read("/api/v1/models/" + encodeURIComponent(rows[0].modelId) + "/versions");
  assert.deepEqual(versions.map(v => v.version_id).sort(), rows.map(v => v.versionId).sort());
  return rows;
}

export function checkGuidedDocuments(documents, rows) {
  assert.equal(documents.length, 2);
  const [pageDoc, report] = documents;
  assert.equal(pageDoc.kind, "page");
  assert.equal(report.kind, "report");
  assert.equal(pageDoc.content, report.content);
  assert.doesNotMatch(report.content, /test-session-only|Authorization|workerId|requestId|model\.example|127\.0\.0\.1/i);
  return checkGuidedRecord(JSON.parse(report.content), rows);
}

// This second copy comes from the project store, not from the exported page.
export function checkGuidedRecord(data, rows) {
  assert.equal(rows.length, 2);
  assert.equal(data.format, "kyuubiki.beam-editor/v1");
  assert.equal(data.versions.length, 2);
  assert.equal(data.modelCalls.length, 1);
  assert.equal(data.modelCalls[0].status, 200);
  for (const [index, row] of rows.entries()) {
    const { projectId, modelId, versionId, jobId, depth, tipMm, peakStressMPa, reference } = row;
    assert.equal(data.input.forceN, row.force);
    assert.equal(data.jobGroup, projectId);
    const { strainEnergyJ, ...rest } = data.versions[index];
    assert.deepEqual(rest, { version: index + 1, projectId, modelId, versionId, jobId, depthMm: depth, tipMm, peakStressMPa });
    assert.ok(Math.abs(strainEnergyJ - reference.strainEnergyJ) <= 1e-12);
  }
  return data;
}
