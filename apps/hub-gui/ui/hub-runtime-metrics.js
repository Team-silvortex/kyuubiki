import { assistantRuntimeCopy } from "./hub-assistant-runtime-copy.js";
import { localServices } from "./hub-runtime-snapshot.js";
export function renderRuntimeMetrics(elements, state, copy, applyState) {
    const labels = copy.panels.status;
    const service = assistantRuntimeCopy(state.language);
    const label = (code) => labels[code] ?? service[code] ?? service.unknown;
    const badge = (el, code, text, tone) => {
        if (!el)
            return;
        el.dataset.runtimeCode = code;
        applyState(el, tone, { kind: "health" });
        el.textContent = text;
    };
    const status = (el, code) => {
        const tone = ["blocked", "critical", "failed"].includes(code) ? "failed"
            : ["partial", "degraded", "watch", "starting"].includes(code) ? "warning"
                : ["healthy", "running"].includes(code) ? "healthy"
                    : code === "following" ? "active" : "idle";
        badge(el, code, label(code), tone);
    };
    const ratio = (el, counts) => {
        if (!counts)
            return status(el, "unknown");
        const { active, total } = counts;
        const code = total === 0 ? "idle" : active === total ? "healthy" : "warning";
        badge(el, code, active + " / " + total, code);
    };
    const number = (el, n, warn = false) => {
        if (n == null)
            return status(el, "unknown");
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
    for (const el of [elements.hotRuntimeStatus, elements.observeHotStatus])
        status(el, state.hotStatus ?? "pending");
    for (const el of [elements.hotRuntimeMode, elements.observeHotMode]) {
        if (el)
            el.textContent = state.hotMode ? label(state.hotMode) : service.unknown;
    }
    const follow = state.followingHot ? "following" : "frozen";
    status(elements.hotRuntimeLogFollowState, follow);
    status(elements.observeHotFollowState, follow);
    status(elements.observeRuntimeLogFollowState, state.followingStack ? "following" : "frozen");
}
