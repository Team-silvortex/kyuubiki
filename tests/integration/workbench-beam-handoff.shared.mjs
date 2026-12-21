import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { compareInput } from "./workbench-beam-authoring-check.shared.mjs";

export const digest = text => createHash("sha256").update(text).digest("hex");

// Optional policy owned by the exercise, not by the execution engine.
// Do not tell the author a replacement thickness or search the design space.
export function screenBeamDraft(estimate, { maxTipMm, maxStressMPa }) {
  const { depthMm, tipMm, peakStressMPa } = estimate;
  assert.ok([depthMm, tipMm, peakStressMPa, maxTipMm, maxStressMPa].every(Number.isFinite) &&
    depthMm >= 4 && depthMm <= 7 && Number.isInteger(depthMm * 10) && tipMm < 0 &&
    peakStressMPa > 0 && maxTipMm > 0 && maxStressMPa > 0);
  const passes = ratio => Math.abs(tipMm) * ratio ** 3 <= maxTipMm && peakStressMPa * ratio ** 2 <= maxStressMPa;
  if (!passes(1)) return "beam:depth_limits predicted |tip| " + Math.abs(tipMm).toPrecision(8) +
    " mm, stress " + peakStressMPa.toPrecision(8) + " MPa. Too thin. Increase depth_mm.";
  if (depthMm > 4 && passes(depthMm * 10 / (depthMm * 10 - 1))) {
    return "beam:depth_not_lightest feasible but too heavy. Decrease depth_mm.";
  }
}

// Keep rejected ranges local to this one linear-beam refinement. A fresh
// author needs only the current card, not a transcript of failed proposals.
export function beamDraftWindow(limits) {
  let low = 40, high = 70, stopped = false;
  function hint() {
    const range = [low > 40 && "> " + ((low - 1) / 10).toFixed(1),
      high < 70 && "< " + ((high + 1) / 10).toFixed(1)].filter(Boolean).join(" and ");
    return range ? " Required: depth_mm " + range + " mm. Stay inside these strict bounds." : "";
  }
  return {
    hint,
    get stopped() { return stopped; },
    check(estimate) {
      assert.ok(!stopped, "beam:screen_closed");
      const issue = screenBeamDraft(estimate, limits);
      const tick = estimate.depthMm * 10;
      if (tick < low || tick > high) {
        stopped = true;
        return "beam:depth_no_progress proposal outside the remaining range. No edit made.";
      }
      if (!issue) return;
      if (issue.startsWith("beam:depth_limits ")) low = tick + 1;
      else high = tick - 1;
      stopped = low > high;
      return stopped ? "beam:depth_infeasible no grid point remains. No edit made." :
        issue + hint() + " No edit made.";
    },
  };
}

// A continuation is a read-only predicate, not a list of commands to replay.
// Only trusted task text, an identity for the completed prefix and typed solver
// data enter the model's archive. Never copy previous author comments into it.
export function beamCheckpoint(mission, timeline, receiptText) {
  const completed = timeline.filter(t => t.event === "accepted");
  const stages = completed.map(t => t.stage);
  assert.deepEqual(stages, ["project", "section", "geometry", "support", "load", "save", "solve", "result"]);
  assert.deepEqual(JSON.parse(receiptText), completed.at(-1).receipt);
  assert.ok(!/[\r\n]/.test(mission));
  const chain = digest(JSON.stringify(completed.map(t => [t.stage, t.sha256])));
  return [
    "// Kyuubiki beam checkpoint v1 | Lese 0.5.0 | read-only",
    "// Original mission: " + mission,
    "// Already committed: " + stages.join(" -> ") + ". Never repeat these steps.",
    "// Prefix SHA-256: " + chain,
    "// Host checks this archive against the live job. Author only the current card, not this check.",
    'fn main() = bind(source: gui.find(name: "receipt"),',
    "  body: bind(snapshot: gui.observe(target: source),",
    '    body: bind(actual: field(value: snapshot, name: "value"),',
    "      body: choose(when: eq(left: actual, right: " + JSON.stringify(receiptText) + "),",
    '        then: actual, otherwise: "mismatch"))))',
    "",
  ].join("\n");
}

// Read the entire isolated catalog, including jobs that a failed UI attempt
// might have submitted but then failed to display. No inferred UI counts.
export async function beamInventory(request, api, rows) {
  const get = async path => {
    const res = await request.get(api + "/api/v1/" + path, { maxRedirects: 0 });
    assert.equal(res.status(), 200, path);
    return res.json();
  };
  const { projectId, modelId } = rows[0];
  assert.ok(projectId && modelId && (rows.length === 1 || rows.length === 2));
  const { projects } = await get("projects");
  assert.deepEqual(projects.map(p => p.project_id), [projectId]);
  const { models } = await get("projects/" + encodeURIComponent(projectId) + "/models");
  assert.deepEqual(models.map(m => m.model_id), [modelId]);
  assert.equal(models[0].latest_version_id, rows.at(-1).versionId);
  const { versions } = await get("models/" + encodeURIComponent(modelId) + "/versions");
  const { jobs } = await get("jobs");
  const versionIds = versions.sort((a, b) => a.version_number - b.version_number).map(v => v.version_id);
  const jobIds = jobs.map(j => j.job_id).sort();
  assert.deepEqual(versionIds, rows.map(r => r.versionId));
  assert.deepEqual(jobIds, rows.map(r => r.jobId).sort());
  const records = [];
  for (const [index, row] of rows.entries()) {
    const { version } = await get("model-versions/" + encodeURIComponent(row.versionId));
    const { job, result } = await get("jobs/" + encodeURIComponent(row.jobId));
    assert.equal(row.step, "result");
    assert.equal(row.status, "completed");
    assert.equal(row.projectId, projectId);
    assert.equal(row.modelId, modelId);
    assert.equal(version.project_id, projectId);
    assert.equal(version.model_id, modelId);
    assert.equal(version.version_number, index + 1);
    assert.equal(version.version_id, row.versionId);
    assert.equal(version.kind, "beam_1d");
    assert.equal(job.status, "completed");
    assert.equal(job.job_id, row.jobId);
    assert.equal(job.worker_id, row.workerId);
    assert.ok(job.worker_id);
    assert.equal(job.project_id, projectId);
    assert.equal(job.model_version_id, row.versionId);
    const depth = index === 0 ? 4 : row.beam.depthMm;
    assert.deepEqual(row.beam, { spanMm: 200, widthMm: 12, depthMm: depth, modulusGPa: 69,
      clamp: "left", forceN: -3 });
    compareInput(version.payload, depth);
    compareInput(result.input, depth);
    assert.equal(result.nodes[2].uy * 1000, row.tipMm);
    assert.equal(result.max_stress / 1e6, row.peakStressMPa);
    assert.equal(result.total_strain_energy, row.strainEnergyJ);
    records.push({ versionId: row.versionId, jobId: row.jobId, workerId: job.worker_id,
      versionDigest: digest(JSON.stringify(version.payload)), resultDigest: digest(JSON.stringify(result)) });
  }
  return { projectId, modelId, versionIds, jobIds, records };
}
