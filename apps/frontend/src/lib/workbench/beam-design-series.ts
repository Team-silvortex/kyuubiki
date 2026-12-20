import type { Beam1dJobInput } from "../api/fem-1d.ts";
import { checkedParallelism, createCaseSeries, type CaseSeries, type WithCaseSolver } from "./load-case-series.ts";
import { designModel, designProjection, planBeamDesigns, type BeamGrid } from "./beam-design-plan.ts";
import { beamDesignReport, beamDesignSelection } from "./beam-design-report.ts";
import type { CaseSource } from "./load-case-report.ts";

type Session = {
  grid: BeamGrid;
  runner: CaseSeries;
  selection?: ReturnType<typeof beamDesignSelection>;
  dispose(): void;
};

export function createBeamSweep(parent: CaseSeries) {
  if (parent.kind !== "beam_1d") throw new Error("beam_design:unsupported");
  const model = parent.model as Beam1dJobInput;
  let session: Session | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const fn of listeners) fn(); };
  const busy = () => !!session?.runner.busy();

  function summary() {
    const progress = session?.runner.summary();
    // A completed runner is immutable. Publish the decision with its progress, not
    // with the status captured when a caller first opened the observer.
    if (session && progress?.status === "completed") {
      session.selection ??= beamDesignSelection(session.grid, session.runner);
    }
    return { contextId: parent.summary().contextId, runId: progress?.runId ?? null,
      ...(session?.selection && { selection: structuredClone(session.selection) }),
      resumedFrom: progress?.resumedFrom ?? null, status: progress?.status ?? "idle",
      active: progress?.active ?? 0, completed: progress?.completed ?? 0, maxParallel: progress?.maxParallel ?? 1,
      designs: session?.grid.designs.length ?? 0, total: progress?.total ?? 0 };
  }
  function check(runId: unknown) {
    parent.assertScope({});
    if (!session || !runId || runId !== session.runner.getSnapshot().runId) throw new Error("load_case:stale_run");
    return session;
  }
  function ready(maxParallel: unknown) {
    parent.assertScope({});
    if (parent.busy() || busy()) throw new Error("load_case:busy");
    return checkedParallelism(maxParallel);
  }
  function plan(input: unknown) {
    parent.assertScope({});
    return planBeamDesigns(model, input);
  }
  return {
    plan, summary, busy,
    start(solve: WithCaseSolver, input: unknown, parallel: unknown = 1) {
      const limit = ready(parallel);
      const grid = plan(input);
      const runner = createCaseSeries("beam_1d", model, designProjection(model, grid));
      session?.dispose();
      const detach = runner.attach();
      const unsubscribe = runner.subscribe(notify);
      session = { grid, runner, dispose() { unsubscribe(); detach(); } };
      return runner.compare(solve, limit);
    },
    resume(solve: WithCaseSolver, runId: unknown, parallel: unknown = 1) {
      const limit = ready(parallel);
      return check(runId).runner.compare(solve, limit, { runId });
    },
    stop(runId: unknown) { return check(runId).runner.stop(); },
    report(runId: unknown, source: CaseSource) {
      const { grid, runner } = check(runId);
      return beamDesignReport(grid, runner, source);
    },
    exportCandidate(runId: unknown, designId: unknown, scenario: unknown = "nominal") {
      const { grid, runner } = check(runId);
      const design = grid.designs.find(d => d.id === designId);
      if (!design || runner.getSnapshot().status !== "completed") throw new Error("beam_design:unavailable");
      if (scenario === "adverse" && design.envelope) {
        const cases = grid.scenarios.filter(s => s.kind === "adverse").map(s => s.entry);
        const actual = { id: design.id, ...design.envelope.adverse };
        return { design: actual, beam: designModel(model, actual, cases) };
      }
      if (scenario !== "nominal") throw new Error("beam_design:unavailable");
      return { design, beam: designModel(model, design, grid.cases) };
    },
    getSnapshot: () => session?.runner.getSnapshot() ?? null,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    dispose() { session?.dispose(); session = null; },
  };
}
export type BeamSweep = ReturnType<typeof createBeamSweep>;
