// Independent of Workbench and of the planner. This applies only to the
// uniform 200 mm, tip-loaded synthetic study.
import assert from "node:assert/strict";

export function beamOracle(percent = 100) {
  assert.ok(percent === 100 || percent === 95);
  const limit = BigInt(percent);
  // For positive b,h the limits are monotone in width. For each h, integer-ceil
  // both bounds and count every feasible width. No FEM results enter this pass.
  const ceil = (num, den) => (num + den - 1n) / den;
  const max = (...xs) => xs.reduce((a,b) => a > b ? a : b);
  const result = [];
  for (const [material, modulus, density] of [["A", 66930n, 2700n], ["B", 190000n, 7800n]]) {
    let best, passing = 0, passingInterior = 0, bestInside;
    for (let nominal = 3000n; nominal <= 5000n; nominal++) {
      const h = nominal - 25n;
      // b,h in micrometres. E in MPa. F=33/10 N, L=200 mm.
      const forTip = ceil(4n*33n*200n**3n * 1000n**4n * 100n, 10n*modulus*h**3n * limit);
      const forStress = ceil(6n*33n*200n * 1000n**3n * 100n, 10n*15n*h**2n * limit);
      const width = max(12000n, forTip + 25n, forStress + 25n);
      if (width > 24000n) continue;
      passing += Number(24001n - width);
      const solution = b => ({ widthUm: Number(b), thicknessUm: Number(nominal),
        upperMassG: Number((b + 25n) * (nominal + 25n) * density) / 5e9 });
      const row = solution(width);
      if (!best || row.upperMassG < best.upperMassG) best = row;
      if (nominal >= 3025n && nominal <= 4975n && width <= 23975n) {
        const b = max(width, 12025n);
        passingInterior += Number(23976n - b);
        const item = solution(b);
        if (!bestInside || item.upperMassG < bestInside.upperMassG) bestInside = item;
      }
    }
    result.push({ material, passing, best, passingInterior, bestInside });
  }
  return result;
}

function near(a, b, tolerance = 1e-10) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tolerance, a + " != " + b);
}

// Link each exported row to the independently retrieved job, without assuming
// that solver submission, lane completion and report order are the same.
function checkJob(receipt, design, row, { b, h, modulus, force, tip }) {
  assert.equal(receipt?.workerId, row.workerId);
  assert.equal(receipt.design, design.id);
  assert.equal(receipt.scenario, row.scenario);
  const { nodes, elements } = receipt.input;
  assert.equal(nodes.length, 3);
  assert.equal(elements.length, 2);
  for (const [i, n] of nodes.entries()) {
    assert.equal(n.x, i / 10);
    assert.equal(n.fix_y, i === 0);
    assert.equal(n.fix_rz, i === 0);
    assert.equal(n.load_y, i === 2 ? -force : 0);
    assert.equal(n.moment_z, 0);
  }
  for (const [i, e] of elements.entries()) {
    assert.equal(e.node_i, i);
    assert.equal(e.node_j, i + 1);
    assert.equal(e.distributed_load_y, 0);
    // The editor converts GPa to Pa. Our independent reference starts in MPa.
    const pascals = modulus * 1e6;
    near(e.youngs_modulus, pascals, Number.EPSILON * pascals);
    near(e.moment_of_inertia, b * h ** 3 / 12e12, 1e-22);
    near(e.section_modulus, b * h ** 2 / 6e9, 1e-19);
  }
  near(-receipt.tipM * 1000, tip, 1e-12);
  near(receipt.energyJ, -force * receipt.tipM / 2, 1e-14);
}

function checkWinner(record) {
  const { savedJob: saved, winners: [best] } = record;
  if (!best) return assert.equal(saved, undefined);
  const designs = record.batches[best.round - 1].report.designs;
  const design = designs.find(d => d.id === best.id);
  assert.equal(design.material.name, best.material);
  assert.equal(design.widthMm, best.widthMm);
  assert.equal(design.thicknessMm, best.thicknessMm);
  const row = design.results.find(r => r.scenario === "adverse" && r.tipForceN === -3.3);
  assert.equal(saved?.jobId, row.jobId);
  assert.equal(saved.forceN, row.tipForceN);
  assert.equal(saved.modulusGPa, best.material === "A" ? 66.93 : 190);
  near(saved.widthMm, best.widthMm - 0.025);
  near(saved.thicknessMm, best.thicknessMm - 0.025);
  near(saved.inertiaMm4, saved.widthMm * saved.thicknessMm ** 3 / 12);
  near(saved.tipMm, -best.displacementMm);
  near(saved.stressMPa, best.stressMPa);
}

// All values below are derived from the fixed study definition, not from a
// candidate's own pass flags. Compare the actual solver rows, including the
// light designs that failed; an omitted endpoint must not improve the ranking.
export function verifyBeamStudy(record, receipts) {
  const { sample, progress, winners, batches } = record;
  assert.equal(sample, "cantilever-load-sweep");
  const byId = new Map(receipts.map(r => [r.jobId, r]));
  assert.equal(byId.size, receipts.length);
  assert.equal(byId.size, progress.jobs);
  const jobs = new Set(), checked = new Map(), workers = new Map();
  const key = d => [d.material, d.widthMm, d.thicknessMm].join("/");
  for (const [i, { report, round, points }] of batches.entries()) {
    assert.equal(i + 1, round);
    assert.equal(report.status, "completed");
    const widths = new Set(Object.values(points).map(p => p.width_um));
    const depths = new Set(Object.values(points).map(p => p.thickness_um));
    assert.equal(report.lengthMm, 200);
    assert.equal(report.objective, "min_upper_mass");
    assert.deepEqual(report.plan, {
      materials: [{ name: "A", modulusGPa: 69, densityKgM3: 2700 }, { name: "B", modulusGPa: 200, densityKgM3: 7800 }],
      widthsMm: [...widths].sort((a, b) => a - b).map(v => v / 1000),
      thicknessesMm: [...depths].sort((a, b) => a - b).map(v => v / 1000),
      uncertainty: { widthMm: 0.025, thicknessMm: 0.025, loadPct: 10, modulusPct: [3, 5] },
      maxDisplacementMm: 1, maxStressMPa: 15,
    });
    const expected = new Set();
    for (const m of ["A", "B"]) for (const w of widths) for (const h of depths) {
      assert.ok(Number.isInteger(w) && w >= 12000 && w <= 24000);
      assert.ok(Number.isInteger(h) && h >= 3000 && h <= 5000);
      expected.add([m, w / 1000, h / 1000].join("/"));
    }
    assert.equal(report.total, 6 * expected.size);
    assert.equal(report.completed, report.total);
    for (const d of report.designs) {
      const material = d.material.name, a = material === "A";
      const { widthMm, thicknessMm, id } = d;
      const section = key({ material, widthMm, thicknessMm });
      assert.ok(expected.delete(section), "Unexpected or duplicate section: " + section);
      const massG = (widthMm + 0.025) * (thicknessMm + 0.025) * (a ? 2700 : 7800) / 5000;
      assert.deepEqual(d.material, report.plan.materials[a ? 0 : 1]);
      near(d.massG, widthMm * thicknessMm * (a ? 2700 : 7800) / 5000);
      near(d.envelope.maxMassG, massG);
      near(d.envelope.adverse.widthMm, widthMm - 0.025);
      near(d.envelope.adverse.thicknessMm, thicknessMm - 0.025);
      assert.equal(d.envelope.adverse.material.modulusGPa, a ? 66.93 : 190);
      let peak = 0, stress = 0;
      assert.equal(d.results.length, 6);
      for (const [j, row] of d.results.entries()) {
        const bad = j >= 3, force = ((j % 3) + 1) * (bad ? 11 : 10) / 10;
        const b = widthMm - (bad ? 0.025 : 0), h = thicknessMm - (bad ? 0.025 : 0);
        const modulus = a ? bad ? 66930 : 69000 : bad ? 190000 : 200000;
        const tip = 4 * force * 200 ** 3 / (modulus * b * h ** 3);
        const sigma = 6 * force * 200 / (b * h ** 2);
        assert.ok(row.jobId && !jobs.has(row.jobId));
        jobs.add(row.jobId);
        assert.ok(row.workerId && byId.has(row.jobId));
        checkJob(byId.get(row.jobId), d, row, { b, h, modulus, force, tip });
        workers.set(row.workerId, (workers.get(row.workerId) ?? 0) + 1);
        assert.equal(row.status, "completed");
        assert.equal(row.scenario, bad ? "adverse" : "nominal");
        assert.equal(row.tipForceN, -force);
        near(row.maxDisplacement * 1000, tip);
        near(row.maxStress / 1e6, sigma);
        assert.equal(row.passed, tip <= 1 && sigma <= 15);
        peak = Math.max(peak, tip);
        stress = Math.max(stress, sigma);
      }
      const passed = peak <= 1 && stress <= 15;
      assert.equal(d.passed, passed);
      if (record.compactReview) assert.ok(!checked.has(section));
      if (!checked.has(section)) checked.set(section, { round, id, massG, peak, stress, passed });
    }
    assert.equal(expected.size, 0);
  }
  assert.equal(jobs.size, progress.jobs);
  assert.deepEqual(Object.fromEntries(workers), progress.workers);
  checkWinner(record);
  const remaining = new Map(checked);
  for (const d of progress.candidates) {
    const value = remaining.get(key(d));
    assert.ok(value && remaining.delete(key(d)));
    assert.deepEqual([d.round, d.id, d.passed], [value.round, value.id, value.passed]);
    near(d.massG, value.massG);
    near(d.displacementMm, value.peak);
    near(d.stressMPa, value.stress);
  }
  assert.equal(remaining.size, 0);
  if (progress.phase !== "done") {
    assert.deepEqual(winners, []);
    return;
  }
  const valid = [...checked].filter(([, d]) => d.passed);
  const best = Math.min(...valid.map(([, d]) => d.massG));
  const lightest = valid.filter(([, d]) => Math.abs(d.massG - best) < 1e-10);
  assert.deepEqual(winners.map(key).sort(), lightest.map(([k]) => k).sort());
  for (const w of winners) assert.deepEqual(w, progress.candidates.find(c => key(c) === key(w)));
  const optima = beamOracle();
  for (const c of progress.candidates.filter(d => d.passed)) {
    const ref = optima.find(row => row.material === c.material);
    assert.ok(c.massG + 1e-10 >= ref.best.upperMassG);
    if (c.widthMm >= 12.025 && c.widthMm <= 23.975 && c.thicknessMm >= 3.025 && c.thicknessMm <= 4.975) {
      assert.ok(c.massG + 1e-10 >= ref.bestInside.upperMassG);
    }
  }
  const minimum = Math.min(...optima.map(ref => ref.best.upperMassG));
  const reserve = [...checked.values()].filter(d => d.peak <= 0.95 && d.stress <= 14.25);
  const minReserve = Math.min(...reserve.map(c => c.massG));
  const reserveFloor = Math.min(...beamOracle(95).map(ref => ref.best.upperMassG));
  assert.ok(minReserve + 1e-10 >= reserveFloor);
  return { tested: checked.size, passing: valid.length,
    reserve: reserve.length, reserveExcessMassG: reserve.length ? +(minReserve - reserveFloor).toFixed(9) : undefined,
    excessMassG: winners.length ? +(best - minimum).toFixed(9) : undefined };
}
