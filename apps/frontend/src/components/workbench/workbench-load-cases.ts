"use client";

import { useLayoutEffect, useMemo } from "react";
import { isLoadStudy } from "@/lib/workbench/load-cases";
import { createCaseSeries, type WithCaseSolver } from "@/lib/workbench/load-case-series";
import type { WorkbenchModelBatchController } from "./workbench-model-batch-controller";

export function useLoadCaseController(batch: WorkbenchModelBatchController, solve: WithCaseSolver,
  token: string | undefined, route: string) {
  const { model, studyKind } = batch;
  const series = useMemo(() => model && isLoadStudy(studyKind)
    ? createCaseSeries(studyKind, model) : null, [model, studyKind, token, route]);
  useLayoutEffect(() => series?.attach(), [series]);
  if (!series || !token) return null;

  function edit(change: Parameters<typeof batch.editCase>[0]) {
    if (series?.busy()) throw new Error("load_case:busy");
    return batch.editCase(change);
  }
  const compare = () => series.compare(solve);
  return {
    series, edit, compare, token,
    async invoke(action: string, payload: Record<string, unknown>) {
      if (payload.token !== undefined && payload.token !== token) throw new Error("load_case:stale_model");
      const name = payload.name as string;
      switch (action) {
        case "state/listLoadCases":
          return { token, cases: series.entries.map(item => ({ name: item.name, count: item.conditions.length,
            missing: item.missing })), progress: structuredClone(series.getSnapshot()) };
        case "state/saveLoadCase":
          if (payload.replace !== undefined && typeof payload.replace !== "boolean") throw new Error("load_case:invalid_replace");
          return { changed: edit({ op: payload.replace ? "replace" : "create", name }) };
        case "state/applyLoadCase": return { changed: edit({ op: "apply", name }) };
        case "state/deleteLoadCase": return { changed: edit({ op: "delete", name }) };
        case "state/compareLoadCases": return { progress: structuredClone(await compare()) };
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
