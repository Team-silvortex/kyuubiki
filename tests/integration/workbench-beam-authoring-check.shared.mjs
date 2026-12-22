import assert from "node:assert/strict";

// Independent of Workbench's builder and the model. Nothing in this verifier
// runs before the final readback or chooses the second thickness for the author.
function near(value, expected) {
  assert.ok(Number.isFinite(value) && Math.abs(value - expected) <= Math.abs(expected) * 1e-9,
    "Expected " + expected + ", got " + value);
}

export function compareInput(input, depthMm, forceN = -3) {
  assert.equal(input.nodes.length, 3);
  assert.equal(input.elements.length, 2);
  input.nodes.forEach((node, i) => {
    assert.equal(node.id, ["left", "mid", "right"][i]);
    near(node.x, 0.1 * i);
    assert.equal(node.fix_y, i === 0);
    assert.equal(node.fix_rz, i === 0);
    near(node.load_y, i === 2 ? forceN : 0);
    near(node.moment_z, 0);
  });
  input.elements.forEach((e, i) => {
    assert.equal(e.node_i, i);
    assert.equal(e.node_j, i + 1);
    near(e.youngs_modulus, 69e9);
    near(e.moment_of_inertia, 0.012 * (depthMm / 1000) ** 3 / 12);
    near(e.section_modulus, 0.012 * (depthMm / 1000) ** 2 / 6);
    near(e.distributed_load_y, 0);
  });
}

export function analytical(depth, forceN = -3) {
  const tipMm = forceN * 200 ** 3 / (3 * 69000 * (12 * depth ** 3 / 12));
  const peakStressMPa = Math.abs(forceN) * 200 * (depth / 2) / (12 * depth ** 3 / 12);
  // Euler-Bernoulli point load: u(x)/u(L) = (x/L)^2 (3 - x/L)/2.
  return { tipMm, midMm: tipMm * 5 / 16, tipRad: 3 * tipMm / 400,
    rootShearN: -forceN, rootMomentNm: -forceN * 0.2, peakStressMPa, strainEnergyJ: forceN * tipMm / 2000,
    massG: 200 * 12 * depth * 2700 / 1e6, feasible: Math.abs(tipMm) <= 1 && peakStressMPa <= 15 };
}

export function compareBeamResult(result, depth, forceN = -3) {
  const reference = analytical(depth, forceN);
  near(result.nodes[0].uy, 0);
  near(result.nodes[0].rz, 0);
  near(result.nodes[1].uy * 1000, reference.midMm);
  near(result.nodes[2].rz, reference.tipRad);
  near(result.nodes[2].uy * 1000, reference.tipMm);
  near(result.elements[0].shear_force_i, reference.rootShearN);
  near(result.elements[0].moment_i, reference.rootMomentNm);
  near(result.elements[0].moment_j, -reference.rootMomentNm / 2);
  near(result.elements[1].moment_i, reference.rootMomentNm / 2);
  near(result.elements.reduce((sum, e) => sum + e.strain_energy, 0), reference.strainEnergyJ);
  near(result.max_stress / 1e6, reference.peakStressMPa);
  near(result.total_strain_energy, reference.strainEnergyJ);
  return reference;
}

export async function verifyBeamStudy(request, api, writes, timeline) {
  const get = async (route, id) => {
    const reply = await request.get(api + "/api/v1/" + route + "/" + encodeURIComponent(id), { maxRedirects: 0 });
    assert.equal(reply.status(), 200);
    return reply.json();
  };
  const archive = [];
  for (const t of timeline.filter(t => t.event === "accepted" && t.stage === "result")) {
    const { version } = await get("model-versions", t.receipt.versionId);
    const { job, result } = await get("jobs", t.receipt.jobId);
    archive.push({ version, job, result });
  }
  return verifyBeamRecords(writes, timeline, archive);
}

export function verifyBeamRecords(writes, timeline, archive) {
  const steps = timeline.filter(t => t.event === "accepted");
  assert.deepEqual(steps.map(t => t.stage), ["project", "section", "geometry", "support", "load", "save", "solve",
    "result", "resize", "save", "solve", "result"]);
  assert.deepEqual(writes.map(w => w.stage), ["project", "save", "solve", "save", "solve"]);
  assert.equal(archive.length, 2);
  assert.ok(steps.every(t => t.stage === "solve" || t.receipt.projectId === steps[0].receipt.projectId));
  assert.equal(writes[0].body.name, steps[0].receipt.name);
  assert.deepEqual(steps[1].receipt.section, { widthMm: 12, depthMm: 4 });
  const rows = steps.filter(t => t.stage === "result").map(t => t.receipt);
  assert.notEqual(rows[0].jobId, rows[1].jobId);
  assert.notEqual(rows[0].versionId, rows[1].versionId);
  assert.equal(rows[0].modelId, rows[1].modelId);
  assert.equal(writes[3].path, "/api/v1/models/" + rows[0].modelId + "/versions/after/" + rows[0].versionId);
  assert.equal(rows[0].beam.depthMm, 4);
  const results = [];
  for (const [i, row] of rows.entries()) {
    const depth = row.beam.depthMm;
    assert.ok(Number.isInteger(depth * 10) && depth >= 4 && depth <= 7 && (!i || depth !== 4));
    assert.deepEqual(row.beam, { widthMm: 12, depthMm: depth, spanMm: 200, modulusGPa: 69,
      clamp: "left", forceN: -3 });
    const { version, job, result } = archive[i];
    const saved = writes[1 + 2 * i].body;
    const submitted = writes[2 + 2 * i].body;
    const confirmation = steps[i ? 9 : 5].receipt;
    assert.equal(confirmation.modelId, row.modelId);
    assert.equal(confirmation.versionId, row.versionId);
    assert.deepEqual(confirmation.beam, row.beam);
    assert.deepEqual(steps[i ? 10 : 6].receipt, { step: "solve", status: "requested", versionId: row.versionId });
    assert.equal(version.kind, "beam_1d");
    assert.equal(version.payload.youngs_modulus_gpa, 69);
    assert.equal(submitted.project_id, row.projectId);
    assert.equal(version.model_id, row.modelId);
    assert.equal(version.project_id, steps[0].receipt.projectId);
    assert.equal(version.version_number, i + 1);
    assert.equal(version.version_id, row.versionId);
    assert.equal(job.model_version_id, row.versionId);
    assert.equal(submitted.model_version_id, row.versionId);
    assert.equal(job.job_id, row.jobId);
    assert.equal(job.status, "completed");
    assert.equal(job.worker_id, row.workerId);
    assert.ok(job.worker_id);
    assert.equal(job.project_id, row.projectId);
    assert.equal(job.project_id, version.project_id);
    for (const input of [saved.payload, version.payload, submitted, result.input]) compareInput(input, depth);
    const reference = compareBeamResult(result, depth);
    for (const key of ["tipMm", "peakStressMPa", "strainEnergyJ"]) near(row[key], reference[key]);
    const displacementPass = Math.abs(row.tipMm) <= 1;
    const stressPass = row.peakStressMPa <= 15;
    assert.equal(displacementPass && stressPass, reference.feasible);
    results.push({ ...row, reference, displacementPass, stressPass });
  }
  const depths = Array.from({length:31}, (_,i) => (40 + i) / 10);
  const sweep = depths.map(depthMm => ({ depthMm, ...analytical(depthMm) }));
  const lightest = sweep.find(row => row.feasible).depthMm;
  const recommendation = results[1];
  const feasible = recommendation.displacementPass && recommendation.stressPass;
  const minimum = feasible && recommendation.beam.depthMm === lightest;
  const design = !feasible ? "constraints_failed" : minimum ? "lightest_feasible" : "feasible_not_minimum";
  return { results, archive, sweep, lightest, feasible, minimum, design };
}
