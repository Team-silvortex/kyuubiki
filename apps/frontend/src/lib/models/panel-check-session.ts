import type { ParametricPanelConfig } from "./modeler-types";
import { REFERENCE_PANEL, type MeshLevel, type PanelCheck, type PanelKind } from "./panel-convergence.ts";
import { PanelSupportError, type PanelSupportIssue } from "./panel-support-check.ts";

type Source = "draft" | "reference" | "editor";
type Status = "idle" | "running" | "stable" | "unstable" | "failed";
export type PanelCheckSnapshot = {
  contextId: string; revision: number; kind: PanelKind; source: Source; parameters: ParametricPanelConfig | null;
  status: Status; rows: MeshLevel[]; next: ReturnType<PanelCheck>["nextGrid"] | null; targetLevels: number; error: string;
  supportIssue: PanelSupportIssue | null;
};
export type PanelSession = ReturnType<typeof createPanelCheckSession>;

// Owned by one workspace/parameter scope, not the visibility of its generator card.
export function createPanelCheckSession(kind: PanelKind, draft: ParametricPanelConfig) {
  // An old observation must not regain authority after a reload. getRandomValues also works on LAN HTTP.
  const contextId = "panel-" + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
  const initial = (source: Source): PanelCheckSnapshot => ({
    contextId, revision: 0, kind, source, parameters: source === "editor" ? null : { ...(source === "reference" ? REFERENCE_PANEL : draft) },
    status: "idle", rows: [], next: null, targetLevels: 3, error: "", supportIssue: null,
  });
  let state = initial("draft"), live = true;
  let series: ReturnType<PanelCheck> | null = null;
  let token: AbortController | null = null;
  const listeners = new Set<() => void>();
  function publish(patch: Partial<PanelCheckSnapshot>) {
    state = { ...state, ...patch, revision: state.revision + 1 };
    for (const notify of listeners) notify();
  }
  function select(source: Source) {
    if (!live || state.status === "running") throw new Error("Panel check unavailable or busy.");
    token?.abort(); series = null;
    publish(initial(source));
  }
  function invoke(action: string, payload: Record<string, unknown>, check: PanelCheck) {
    if (!live || payload.contextId !== contextId || payload.revision !== state.revision) throw new Error("Panel observation is stale.");
    if (state.status === "running") throw new Error("Panel check already running.");
    const start = action === "model/checkPanelMeshes";
    const keys = start ? ["contextId", "revision", "source"] : ["contextId", "revision", "afterJobId"];
    if ((!start && action !== "model/refinePanelMesh") || Object.keys(payload).some(key => !keys.includes(key))) throw new Error("Invalid panel action.");
    if (start) {
      if (payload.source !== "reference" && payload.source !== "draft" && payload.source !== "editor") throw new Error("Expected reference, draft or editor panel inputs.");
      select(payload.source);
    } else if (state.status !== "unstable" || !state.next?.allowed || !series || payload.afterJobId !== state.rows.at(-1)?.jobId) {
      throw new Error("Cannot refine the observed panel level.");
    }
    const active = token = start || !token ? new AbortController() : token;
    publish({ status: "running", next: null, targetLevels: start ? 3 : state.rows.length + 1 });
    return advance(active, check);
  }
  async function advance(active: AbortController, check: PanelCheck) {
    try {
      series ??= check(state.parameters, active.signal);
      const status = await series.advance(row => {
        if (!active.signal.aborted) publish({ rows: [...state.rows, row] });
      });
      if (active.signal.aborted) throw new Error("Panel check superseded.");
      const next = series.nextGrid;
      if (status === "stable" || !next.allowed) series = null;
      publish({ status, next });
      return structuredClone(state);
    } catch (error) {
      if (!active.signal.aborted) {
        series = null;
        publish({ status: "failed", error: error instanceof Error ? error.message : String(error),
          supportIssue: error instanceof PanelSupportError ? error.issue : null });
      }
      throw error;
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(notify: () => void) { listeners.add(notify); return () => { listeners.delete(notify); }; },
    select, invoke,
    attach() {
      live = true;
      return () => { live = false; token?.abort(); series = null; publish(initial("draft")); };
    },
  };
}
