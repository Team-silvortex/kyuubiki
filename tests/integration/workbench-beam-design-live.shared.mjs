import assert from "node:assert/strict";
import { invoke } from "./workbench-ui-project-fixture.shared.mjs";
import { runPython } from "./workbench-pwdt-script.shared.mjs";
import { verifyDesignEvidence } from "./workbench-case-evidence.shared.mjs";

export async function verifyReceipts(page, server, projectId, report, seen, robust, record) {
  const workers = new Set();
  for (const d of report.designs) {
    assert.equal(d.results.length, robust ? 6 : 3);
    assert.ok(Math.abs(d.massG - 200 * d.widthMm * d.thicknessMm * d.material.densityKgM3 / 1e6) < 1e-12);
    for (const [i, row] of d.results.entries()) {
      const reply = await page.request.get(server + "/api/v1/jobs/" + encodeURIComponent(row.jobId), { maxRedirects: 0 });
      assert.equal(reply.status(), 200);
      const { job, result } = await reply.json();
      assert.equal(job.project_id, projectId);
      assert.equal(job.job_id, row.jobId);
      assert.equal(job.status, "completed");
      assert.equal(job.model_version_id ?? null, null);
      assert.ok(job.worker_id);
      assert.equal(job.worker_id, row.workerId);
      seen.add(job.job_id);
      workers.add(job.worker_id);
      const bad = robust && i >= 3;
      const b = d.widthMm - (bad ? 0.025 : 0), h = d.thicknessMm - (bad ? 0.025 : 0);
      const E = d.material.name === "A" ? (bad ? 66.93 : 69) : (bad ? 190 : 200);
      const force = (i % 3 + 1) * (bad ? 11 : 10) / 10;
      if (robust) {
        assert.equal(row.scenario, bad ? "adverse" : "nominal");
        assert.equal(row.tipForceN, -force);
      }
      assert.deepEqual(result.input.nodes.map(n => n.load_y), [0, 0, -force]);
      assert.equal(result.input.elements.length, 2);
      for (const e of result.input.elements) {
        assert.equal(e.youngs_modulus, E * 1e9);
        assert.ok(Math.abs(e.moment_of_inertia - b * h ** 3 / 12e12) < 1e-22);
        assert.ok(Math.abs(e.section_modulus - b * h ** 2 / 6e9) < 1e-19);
      }
      const mm = 4 * force * 200 ** 3 / (E * 1000 * b * h ** 3);
      const mpa = 6 * force * 200 / (b * h ** 2);
      assert.ok(Math.abs(result.nodes[2].uy * 1e3 + mm) < 1e-12);
      assert.ok(Math.abs(result.total_strain_energy - 0.5 * force * mm / 1000) < 1e-14);
      assert.ok(Math.abs(row.maxDisplacement * 1e3 - mm) < 1e-12);
      assert.ok(Math.abs(row.maxStress / 1e6 - mpa) < 1e-11);
      assert.equal(row.passed, mm <= 1 && mpa <= 15);
      record?.({ jobId: job.job_id, workerId: job.worker_id, design: d.id, scenario: row.scenario,
        input: result.input, tipM: result.nodes[2].uy, energyJ: result.total_strain_energy,
        displacementErrorMm: Math.abs(result.nodes[2].uy * 1e3 + mm),
        stressErrorMPa: Math.abs(row.maxStress / 1e6 - mpa),
        energyErrorJ: Math.abs(result.total_strain_energy - 0.5 * force * mm / 1000) });
    }
  }
  assert.equal(workers.size, 2);
}

// Use the same grid as the PWDT example. Fetch each receipt from Orchestra rather
// than assuming that the plan in the browser describes what the worker solved.
export async function verifyLiveBeamDesign(page, server, projectId, batchControl) {
  const plan = {
    materials: [{ name: "A", modulusGPa: 69, densityKgM3: 2700 }, { name: "B", modulusGPa: 200, densityKgM3: 7800 }],
    widthsMm: [12, 12.002], thicknessesMm: [4.876, 4.9], maxDisplacementMm: 1, maxStressMPa: 15,
  };
  if (process.env.KYUUBIKI_PANEL_WASM_PYTHON === "1") {
    await invoke(page, "settings/patch", { language: "en" });
    await runPython(page, "beam-design-sweep.py", "verified-beam-designs:");
  } else {
    await invoke(page, "state/runBeamDesignSweep", { plan, maxParallel: 2 });
  }
  const { runId } = await page.evaluate(() => window.__kyuubikiPwdt.state().beamDesignBatch);
  const { report } = await invoke(page, "state/beamDesignReport", { runId });
  assert.equal(report.status, "completed");
  assert.deepEqual(report.plan, plan);
  assert.equal(report.editor.projectId, projectId);
  await verifyDesignEvidence(page, report);
  const seen = new Set();
  await verifyReceipts(page, server, projectId, report, seen, false);
  assert.equal(seen.size, 24);
  assert.equal(report.feasibleCount, 7);
  assert.deepEqual(report.lightestIds, ["D3"]);
  const { selection } = await batchControl(page, { scope: "design", action: "observe", runId });
  assert.deepEqual(selection.lightestIds, report.lightestIds);
  assert.deepEqual(selection.first.margins, report.designs[2].margins);
  assert.equal(selection.first.massG, 31.60174608);
  assert.ok(Math.abs(selection.first.margins.displacement * 1e6 - 0.05197022) < 1e-7);

  const robustPlan = { ...plan, widthsMm: [12.838, 12.839], thicknessesMm: [5],
    uncertainty: { widthMm: 0.025, thicknessMm: 0.025, modulusPct: [3, 5], loadPct: 10 } };
  const next = await batchControl(page, { scope: "design", action: "compare", plan: robustPlan, maxParallel: 4 });
  assert.notEqual(next.runId, runId);
  await page.waitForFunction(id => {
    const state = window.__kyuubikiPwdt.state().beamDesignBatch;
    return state.runId === id && state.status === "completed";
  }, next.runId, { timeout: 45000 });
  const { report: robust } = await invoke(page, "state/beamDesignReport", { runId: next.runId });
  await verifyDesignEvidence(page, robust);
  assert.deepEqual(robust.plan, robustPlan);
  assert.deepEqual(robust.lightestIds, ["D2"]);
  assert.equal(robust.completed, 24);
  assert.equal(robust.feasibleCount, 3);
  assert.equal(robust.nominalFeasibleCount, 4);
  await verifyReceipts(page, server, projectId, robust, seen, true);
  assert.equal(seen.size, 48);
}

export async function verifyEnvelopeControls(page, batchControl, download) {
  const field = k => page.locator("[data-design-" + k + "]");
  const input = k => page.locator('[data-design-field="' + k + '"]');
  await field("toggle").click();
  await field("robust").check();
  assert.match(await field("count").innerText(), /126 × 3 × 2 = 756/);
  await input("db").fill("12");
  assert.equal(await field("run").isDisabled(), true);
  await input("db").fill("0.025");
  await input("widths").fill("12.838 12.839");
  await input("thicknesses").fill("5");
  assert.match(await field("count").innerText(), /4 × 3 × 2 = 24/);
  await field("run").click();
  await field("envelope").waitFor({ timeout: 60000 });
  assert.equal(await field("best").getAttribute("data-design-best"), "D2");
  assert.equal(await page.locator('[data-design-case][data-scenario="adverse"]').count(), 3);
  assert.match(await field("margins").innerText(), /\+0.04808/);
  assert.match(await field("envelope").innerText(), /12\.864 × 5\.025/);
  await field("select").selectOption("D1");
  assert.equal(await page.locator("[data-design-case] [data-over=true]").count(), 1);
  await field("select").selectOption("D2");
  const report = await download(page, "report");
  await verifyDesignEvidence(page, report);
  assert.equal(report.nominalFeasibleCount, 4);
  assert.equal(report.feasibleCount, 3);
  assert.equal(report.objective, "min_upper_mass");
  const { runId } = report;
  const observed = await batchControl(page, { scope: "design", action: "observe", runId });
  assert.equal(observed.selection.first.maxMassG, 34.906464);
  assert.deepEqual(observed.selection.uncertainty, report.plan.uncertainty);
  const worst = await download(page, "export-adverse");
  const exact = await invoke(page, "state/exportBeamDesign", { runId, designId: "D2", scenario: "adverse" });
  assert.deepEqual(worst, exact.model);
  assert.equal(worst.nodes.at(-1).load_y, -1.1);
  assert.deepEqual(worst.load_cases.entries.map(c => c.conditions.find(n => n.id === "tip").load_y), [-1.1,-2.2,-3.3]);
  assert.ok(worst.elements.every(e => Math.abs(e.youngs_modulus - 66.93e9) < 0.001 && !e.material_id));
  const nominal = await download(page, "export");
  assert.equal(nominal.nodes.at(-1).load_y, -1);
  assert.deepEqual(nominal.load_cases.entries.map(c => c.conditions.find(n => n.id === "tip").load_y), [-1,-2,-3]);
  await field("edit").click();
  assert.equal(await field("robust").isChecked(), true);
  assert.equal(await input("db").inputValue(), "0.025");
  await field("robust").uncheck();
  assert.match(await field("count").innerText(), /4 × 3 = 12/);
}
