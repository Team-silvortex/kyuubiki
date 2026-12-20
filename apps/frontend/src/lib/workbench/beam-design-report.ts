import { loadCaseReport, type CaseSource } from "./load-case-report.ts";
import type { CaseSeries } from "./load-case-series.ts";
import { designRowName } from "./beam-design-uncertainty.ts";
import type { BeamGrid } from "./beam-design-plan.ts";

export function beamDesignReport(grid: BeamGrid, series: CaseSeries, source: CaseSource) {
  const { spec, cases, scenarios } = grid;
  const batch = loadCaseReport(series, source);
  const robust = !!spec.uncertainty;
  if (batch.cases.length !== grid.jobs) throw new Error("beam_design:row_mismatch");
  const designs = grid.designs.map((design, i) => {
    const results = scenarios.map((scenario, j) => {
      const row = batch.cases[i * scenarios.length + j];
      if (row.name !== designRowName(design.id, scenario, robust)) throw new Error("beam_design:row_mismatch");
      const result = { ...row, name: scenario.entry.name,
        ...(robust && { scenario: scenario.kind, tipForceN: scenario.tipForceN }) };
      if (row.maxDisplacement === undefined || row.maxStress === undefined) {
        return { ...result, passed: null };
      }
      const overDisplacement = row.maxDisplacement > spec.maxDisplacementMm / 1000;
      const overStress = row.maxStress > spec.maxStressMPa * 1e6;
      return { ...result, maxDisplacement: row.maxDisplacement, maxStress: row.maxStress,
        overDisplacement, overStress, passed: !overDisplacement && !overStress };
    });
    const nominal = results.slice(0, cases.length);
    const nominalPassed = nominal.every(row => row.passed !== null) ? nominal.every(row => row.passed) : null;
    const complete = results.every(row => row.passed !== null);
    const peak = (metric: "maxDisplacement" | "maxStress") => {
      if (!complete) return null;
      const row = results.reduce((a, b) => b[metric]! > a[metric]! ? b : a);
      return { value: row[metric]!, caseName: row.name, ...(robust && { scenario: row.scenario, tipForceN: row.tipForceN }) };
    };
    const peakDisplacement = peak("maxDisplacement");
    const peakStress = peak("maxStress");
    const margins = peakDisplacement && peakStress ? {
      displacement: spec.maxDisplacementMm / 1000 - peakDisplacement.value,
      stress: spec.maxStressMPa * 1e6 - peakStress.value,
    } : null;
    return { ...design, results, ...(robust && { nominalPassed }), passed: complete ? results.every(row => row.passed) : null,
      peakDisplacement, peakStress, margins };
  });
  const eligible = designs.filter(d => d.passed);
  // Unconfirmed cases can change the winner. Do not rank a partial batch.
  const complete = batch.status === "completed" && designs.every(d => d.passed !== null);
  function lightest(byUpperBound: boolean) {
    if (!complete || !eligible.length) return [];
    const mass = (d: typeof eligible[number]) => byUpperBound ? d.envelope!.maxMassG : d.massG;
    const best = Math.min(...eligible.map(mass));
    return eligible.filter(d => mass(d) === best).map(d => d.id);
  }
  const lightestIds = lightest(robust);
  return {
    format: robust ? "kyuubiki.beam-design-envelope/v1" : "kyuubiki.beam-design-sweep/v1",
    ...(robust && { objective: "min_upper_mass", lightestByNominalMassIds: lightest(false),
      nominalFeasibleCount: complete ? designs.filter(d => d.nominalPassed).length : null,
      envelope: "independent_symmetric_bounds_static_tip_force", scenariosPerCase: 2 }),
    study: batch.study, editor: batch.editor,
    runId: batch.runId, resumedFrom: batch.resumedFrom, status: batch.status, maxParallel: batch.maxParallel,
    units: { ...batch.units, peakDisplacement: "m", peakStress: "Pa",
      margins: { displacement: "m", stress: "Pa" }, load_y: "N", moment_z: "N m", distributed_load_y: "N/m" },
    stressMeasure: batch.stressMeasure, section: "uniform_solid_rectangle", lengthMm: grid.lengthMm,
    plan: spec, loadCases: cases, total: batch.total, completed: batch.completed,
    outcome: !complete ? "incomplete" : eligible.length ? "feasible" : "infeasible",
    feasibleCount: complete ? eligible.length : null, lightestIds, designs,
  };
}

export type BeamDesignReport = ReturnType<typeof beamDesignReport>;

export function beamDesignSelection(grid: BeamGrid, runner: CaseSeries) {
  const report = beamDesignReport(grid, runner, { projectId: null, modelId: null, selectedVersionId: null });
  if (report.outcome === "incomplete") throw new Error("beam_design:incomplete_selection");
  const best = report.designs.find(d => d.id === report.lightestIds[0]);
  const sources = new Map<string, number>();
  for (const { results } of report.designs) for (const row of results) {
    if (!row.sourceRunId) throw new Error("beam_design:missing_origin");
    sources.set(row.sourceRunId, (sources.get(row.sourceRunId) ?? 0) + 1);
  }
  const lineage = {
    runs: sources.size, inherited: report.completed - (sources.get(report.runId) ?? 0),
    // Keep the GUI read bounded. The complete row-level ledger stays in the report.
    ...(sources.size <= 8 && { counts: Object.fromEntries(sources) }),
  };
  return { lineage, outcome: report.outcome, feasibleCount: report.feasibleCount, lightestIds: report.lightestIds,
    ...(report.plan.uncertainty && { objective: report.objective, nominalFeasibleCount: report.nominalFeasibleCount,
      uncertainty: report.plan.uncertainty }),
    first: best && { id: best.id, massG: best.massG,
      ...(best.envelope && { maxMassG: best.envelope.maxMassG }), widthMm: best.widthMm,
      thicknessMm: best.thicknessMm, material: best.material, peakDisplacement: best.peakDisplacement,
      peakStress: best.peakStress, margins: best.margins } };
}
