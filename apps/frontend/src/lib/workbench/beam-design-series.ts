import type { Beam1dJobInput } from "../api/fem-1d.ts";
import { checkedParallelism, createCaseSeries, type CaseSeries, type WithCaseSolver } from "./load-case-series.ts";
import { designModel, designProjection, planBeamDesigns, type BeamGrid } from "./beam-design-plan.ts";
import { beamDesignReport, beamDesignSelection } from "./beam-design-report.ts";
import { beamPilotPlan, isPilotSample, pilotJobLimit } from "./beam-pilot.ts";
import type { CaseSource } from "./load-case-report.ts";

type Session = {
  grid: BeamGrid;
  source: "manual" | "pilot";
  runner: CaseSeries;
  selection?: ReturnType<typeof beamDesignSelection>;
  dispose(): void;
};

export function createBeamSweep(parent: CaseSeries) {
  if (parent.kind !== "beam_1d") throw new Error("beam_design:unsupported");
  const model = parent.model as Beam1dJobInput;
  let session: Session | null = null;
  let pending: symbol | null = null;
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
  function startGrid(solve: WithCaseSolver, limit: number, grid: BeamGrid, source: Session["source"]) {
    const runner = createCaseSeries("beam_1d", model, designProjection(model, grid));
    session?.dispose();
    const detach = runner.attach();
    const unsubscribe = runner.subscribe(notify);
    session = { grid, source, runner, dispose() { unsubscribe(); detach(); } };
    return runner.compare(solve, limit);
  }
  function start(solve: WithCaseSolver, input: unknown, parallel: unknown = 1) {
    return startGrid(solve, ready(parallel), plan(input), "manual");
  }
  return {
    plan, summary, busy, start,
    isPilotRun: () => session?.source === "pilot",
    isPilotSample: () => isPilotSample(model),
    async pilot(solve: WithCaseSolver, propose: () => Promise<unknown>, signal: AbortSignal) {
      if (pending) throw new Error("load_case:busy");
      const scope = parent.summary();
      const ticket = Symbol();
      const verify = () => {
        if (signal.aborted) throw new Error("beam_design:cancelled");
        parent.assertScope(scope);
        if (ticket !== pending || session || parent.busy() || !isPilotSample(model)) {
          throw new Error("load_case:stale_model");
        }
      };
      pending = ticket;
      try {
        verify();
        const proposal = await propose();
        verify();
        const spec = beamPilotPlan(proposal);
        const grid = plan(spec);
        if (grid.jobs > pilotJobLimit || grid.lengthMm !== 200) throw new Error("beam_design:invalid_proposal");
        // No await between the final scope check and start. Once admitted, use
        // the normal stop-and-drain operation, not the model request's signal.
        return startGrid(solve, ready(4), grid, "pilot");
      } finally {
        if (pending === ticket) pending = null;
      }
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
    dispose() { pending = null; session?.dispose(); session = null; },
  };
}
export type BeamSweep = ReturnType<typeof createBeamSweep>;
