"use client";

import { useLayoutEffect, useMemo } from "react";
import { isLoadStudy, planLoadSweep } from "@/lib/workbench/load-cases";
import { createCaseSeries, type WithCaseSolver } from "@/lib/workbench/load-case-series";
import { loadCaseReport, type CaseSource } from "@/lib/workbench/load-case-report";
import { createBeamSweep } from "@/lib/workbench/beam-design-series";
import { beamDesignController } from "./workbench-beam-design";
import type { WorkbenchModelBatchController } from "./workbench-model-batch-controller";

export function useLoadCaseController(batch: WorkbenchModelBatchController, solve: WithCaseSolver,
  token: string | undefined, route: string, source: CaseSource) {
  const { caseModel: model, studyKind } = batch;
  const series = useMemo(() => model && isLoadStudy(studyKind)
    ? createCaseSeries(studyKind, model) : null, [model, studyKind, token, route]);
  const sweep = useMemo(() => series?.kind === "beam_1d" ? createBeamSweep(series) : null, [series]);
  useLayoutEffect(() => {
    const detach = series?.attach();
    return () => { sweep?.dispose(); detach?.(); };
  }, [series, sweep]);
  if (!series || !token) return null;

  const design = sweep ? beamDesignController(sweep, solve, source) : null;
  function edit(change: Parameters<typeof batch.editCase>[0]) {
    if (series?.busy() || sweep?.busy()) throw new Error("load_case:busy");
    return batch.editCase(change);
  }
  const compare = async (maxParallel?: unknown) => {
    if (sweep?.busy()) throw new Error("load_case:busy");
    return series.compare(solve, maxParallel);
  };
  const resume = async (runId: unknown, maxParallel?: unknown) => {
    if (sweep?.busy()) throw new Error("load_case:busy");
    return series.compare(solve, maxParallel, { runId });
  };
  const report = () => {
    series.assertScope({});
    return loadCaseReport(series, source);
  };
  return {
    series, edit, compare, resume, report, token, design,
    async invoke(action: string, payload: Record<string, unknown>) {
      if (payload.token !== undefined && payload.token !== token) throw new Error("load_case:stale_model");
      if (/beamDesign/i.test(action)) {
        series.assertScope({ contextId: payload.contextId });
        if (!design) throw new Error("beam_design:unsupported");
        return design.invoke(action, payload);
      }
      series.assertScope(payload);
      const name = payload.name as string;
      switch (action) {
        case "state/listLoadCases":
          return { token, cases: series.entries.map(item => ({ name: item.name, count: item.conditions.length,
            ...(item.member_loads && { loadedMembers: item.member_loads.length }),
            missing: item.missing })), progress: structuredClone(series.getSnapshot()) };
        case "state/saveLoadCase":
          if (payload.replace !== undefined && typeof payload.replace !== "boolean") throw new Error("load_case:invalid_replace");
          return { changed: edit({ op: payload.replace ? "replace" : "create", name }) };
        case "state/createLoadSweep": {
          const factors = payload.factors;
          const names = planLoadSweep(series.model, name, factors).map(item => item.name);
          return { changed: edit({ op: "sweep", name, factors }), names };
        }
        case "state/applyLoadCase": return { changed: edit({ op: "apply", name }) };
        case "state/deleteLoadCase": return { changed: edit({ op: "delete", name }) };
        case "state/loadCaseReport": return { report: report() };
        case "state/resumeLoadCases":
        case "state/compareLoadCases": {
          if (payload.wait !== undefined && typeof payload.wait !== "boolean") throw new Error("load_case:invalid_wait");
          const before = series.getSnapshot().runId;
          const result = action === "state/resumeLoadCases" ? resume(payload.runId, payload.maxParallel) : compare(payload.maxParallel);
          const started = series.getSnapshot();
          if (payload.wait === false && started.runId !== before && started.status === "running") {
            // The series publishes failure even when the caller has returned to the workbench.
            void result.catch(() => {});
            return { progress: structuredClone(started) };
          }
          return { progress: structuredClone(await result) };
        }
        case "state/previewLoadCase": {
          if (payload.name !== null && typeof payload.name !== "string") throw new Error("load_case:invalid_name");
          const field = payload.field;
          if (field !== undefined && field !== "deformation" && field !== "stress") throw new Error("load_case:invalid_field");
          const { mode, compareWith } = payload;
          if (mode === undefined && compareWith === undefined) {
            return { preview: structuredClone(series.preview(payload.name, field)) };
          }
          if ((mode !== "split" && mode !== "difference") || typeof compareWith !== "string" || !payload.name) {
            throw new Error("load_case:invalid_view");
          }
          return { preview: structuredClone(series.preview(payload.name, field, { mode, name: compareWith })) };
        }
        case "state/stopLoadCases": return { progress: structuredClone(series.stop()) };
        default: throw new Error("load_case:unknown_action");
      }
    },
  };
}

export type LoadCaseController = ReturnType<typeof useLoadCaseController>;
