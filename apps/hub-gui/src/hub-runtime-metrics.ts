import { assistantRuntimeCopy } from "./hub-assistant-runtime-copy.js";
import type { HubI18nCopy } from "./hub-i18n-types.js";
import { controlPlaneMetrics, localServices, type RuntimeReport } from "./hub-runtime-snapshot.js";

type State = {
  language: string;
  assistantRuntimeReport?: RuntimeReport | null;
  controlPlaneMetrics?: ReturnType<typeof controlPlaneMetrics>;
  hotStatus?: string;
  hotMode?: string;
  followingHot?: boolean;
  followingStack?: boolean;
};

type ApplyState = (el: Element, value: string, options: { kind: string }) => void;
type Elements = Record<string, HTMLElement | undefined>;

export function renderRuntimeMetrics(
  elements: Elements, state: State, copy: HubI18nCopy, applyState: ApplyState,
): void {
  const labels = copy.panels.status;
  const service = assistantRuntimeCopy(state.language);
  const label = (code: string) => labels[code] ?? service[code as keyof typeof service] ?? service.unknown;
  const badge = (el: HTMLElement | undefined, code: string, text: string, tone: string) => {
    if (!el) return;
    el.dataset.runtimeCode = code;
    applyState(el, tone, { kind: "health" });
    el.textContent = text;
  };
  const status = (el: HTMLElement | undefined, code: string) => {
    const tone = ["blocked", "critical", "failed"].includes(code) ? "failed"
      : ["partial", "degraded", "watch", "starting"].includes(code) ? "warning"
      : ["healthy", "running"].includes(code) ? "healthy"
      : code === "following" ? "active" : "idle";
    badge(el, code, label(code), tone);
  };
  const ratio = (el: HTMLElement | undefined, counts?: {active: number; total: number} | null) => {
    if (!counts) return status(el, "unknown");
    const {active, total} = counts;
    const code = total === 0 ? "idle" : active === total ? "healthy" : "warning";
    badge(el, code, active + " / " + total, code);
  };
  const number = (el: HTMLElement | undefined, n: number | null | undefined, warn = false) => {
    if (n == null) return status(el, "unknown");
    const code = warn && n > 0 ? "warning" : "idle";
    badge(el, code, String(n), code);
  };

  const local = localServices(state.assistantRuntimeReport ?? null);
  status(elements.localRuntimeStatus, local.status);
  status(elements.observeRuntimeStatus, local.status);
  ratio(elements.localAgentCount, local.counts);
  const plane = state.controlPlaneMetrics;
  ratio(elements.registryCount, plane?.counts);
  number(elements.registryManaged, plane?.managed);
  number(elements.registryMesh, plane?.mesh);
  status(elements.watchdogStatus, plane?.watchdog ?? "pending");
  number(elements.activeJobs, plane?.active);
  number(elements.stalledJobs, plane?.stalled, true);
  number(elements.timedOutJobs, plane?.timedOut, true);

  for (const el of [elements.hotRuntimeStatus, elements.observeHotStatus]) status(el, state.hotStatus ?? "pending");
  for (const el of [elements.hotRuntimeMode, elements.observeHotMode]) {
    if (el) el.textContent = state.hotMode ? label(state.hotMode) : service.unknown;
  }
  const follow = state.followingHot ? "following" : "frozen";
  status(elements.hotRuntimeLogFollowState, follow);
  status(elements.observeHotFollowState, follow);
  status(elements.observeRuntimeLogFollowState, state.followingStack ? "following" : "frozen");
}
