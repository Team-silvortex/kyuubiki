import { exportStudyModel } from "@/lib/models/modeler-export";
import type { BeamSweep } from "@/lib/workbench/beam-design-series";
import type { CaseSource } from "@/lib/workbench/load-case-report";
import type { WithCaseSolver } from "@/lib/workbench/load-case-series";

export function beamDesignController(sweep: BeamSweep, solve: WithCaseSolver, source: CaseSource) {
  const report = (runId: unknown) => sweep.report(runId, source);
  const exportModel = (runId: unknown, designId: unknown, scenario?: unknown) => {
    const { beam, design } = sweep.exportCandidate(runId, designId, scenario);
    const name = [scenario === "adverse" ? design.id + " W" : design.id, design.material.name, design.widthMm + "x" + design.thicknessMm + "mm"].join(" ");
    return exportStudyModel("beam_1d", { name, beam, material: "custom", youngsModulusGpa: design.material.modulusGPa });
  };
  const start = (input: unknown, parallel?: unknown) => sweep.start(solve, input, parallel);
  const resume = (id: unknown, parallel?: unknown) => sweep.resume(solve, id, parallel);
  return {
    sweep, start, resume, report, exportModel,
    pilot: (propose: () => Promise<unknown>, signal: AbortSignal) => sweep.pilot(solve, propose, signal),
    async invoke(action: string, payload: Record<string, unknown>) {
      const { runId, contextId, maxParallel, wait, plan } = payload;
      const before = sweep.summary();
      if (contextId !== undefined && contextId !== before.contextId) throw new Error("load_case:stale_model");
      if (runId !== undefined && runId !== before.runId) throw new Error("load_case:stale_run");
      switch (action) {
        case "state/planBeamDesignSweep": {
          const grid = sweep.plan(plan);
          return { plan: grid.spec, lengthMm: grid.lengthMm, designs: grid.designs.length,
            cases: grid.cases.map(c => c.name), jobs: grid.jobs, scenariosPerCase: grid.scenarios.length / grid.cases.length, progress: before };
        }
        case "state/runBeamDesignSweep":
        case "state/resumeBeamDesignSweep": {
          if (wait !== undefined && typeof wait !== "boolean") throw new Error("load_case:invalid_wait");
          const work = action === "state/runBeamDesignSweep" ? start(plan, maxParallel) : resume(runId, maxParallel);
          const submitted = sweep.summary();
          if (wait === false && submitted.runId !== before.runId) {
            void work.catch(() => {});
            return { progress: submitted };
          }
          const done = await work;
          const progress = sweep.summary();
          if (done.runId !== progress.runId) throw new Error("load_case:stale_run");
          return { progress };
        }
        case "state/stopBeamDesignSweep":
          sweep.stop(runId);
          return { progress: sweep.summary() };
        case "state/beamDesignReport":
          return { report: structuredClone(report(runId)) };
        case "state/exportBeamDesign":
          return { model: JSON.parse(exportModel(runId, payload.designId, payload.scenario)) };
        default: throw new Error("beam_design:unknown_action");
      }
    },
  };
}

export type BeamDesignController = ReturnType<typeof beamDesignController>;
