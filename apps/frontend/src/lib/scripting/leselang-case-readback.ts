import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import type { LoadCase } from "../workbench/load-cases";
import type { CaseSeries } from "../workbench/load-case-series";

export type CaseHost = Pick<ReturnType<typeof installGuiAutomation>["host"], "surface" | "state" | "invoke">;

export function rowsMatch(left: readonly object[], right: unknown) {
  return Array.isArray(right) && left.length === right.length && left.every((row, i) => {
    const source = right[i];
    if (!source || typeof source !== "object") return false;
    // JSON omits optional properties; extra populated properties do matter.
    return Object.entries(row).every(([k,v]) => source[k] === v) &&
      Object.entries(source).every(([k,v]) => row[k as keyof object] === v);
  });
}

// Compare the public, independently enumerated cases as well as the editor's
// internal rows. The caller must still check ownership after this async read.
export async function confirmsIdleCases(host: CaseHost, contextId: string, expected: readonly LoadCase[]) {
  const read = await host.invoke("state/listLoadCases", { contextId, runId: null }) as {
    cases: { name: string; count: number; loadedMembers?: number; missing: number }[];
    progress: ReturnType<CaseSeries["getSnapshot"]>;
  };
  return read?.progress?.contextId === contextId && read.progress.status === "idle" &&
    read.progress.runId === null && Array.isArray(read.cases) && read.cases.length === expected.length &&
    expected.every((entry, i) => {
      const row = read.cases[i];
      return row?.name === entry.name && row.count === entry.conditions.length &&
        row.loadedMembers === entry.member_loads?.length && row.missing === 0;
    });
}
