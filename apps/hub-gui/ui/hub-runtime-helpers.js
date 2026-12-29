import { formatRuntimeStatusReport } from "./shared/runtime-status-summary.js";
import { serviceSummary } from "./hub-runtime-snapshot.js";

export function sanitizeRuntimeLogForClipboard(text) {
  return String(text || "")
    .replace(/(authorization\s*[:=]\s*)(bearer\s+)?([^\s]+)/giu, "$1[redacted]")
    .replace(/(api[_-]?key\s*[:=]\s*)([^\s]+)/giu, "$1[redacted]")
    .replace(/(token\s*[:=]\s*)([^\s]+)/giu, "$1[redacted]")
    .replace(/(password\s*[:=]\s*)([^\s]+)/giu, "$1[redacted]")
    .replace(/(secret\s*[:=]\s*)([^\s]+)/giu, "$1[redacted]");
}

export async function copySanitizedRuntimeLogToClipboard(text) {
  await navigator.clipboard.writeText(sanitizeRuntimeLogForClipboard(text));
}

export function inferHotRuntimeState(rendered, fallbackMode = "local") {
  const text = String(rendered || "");
  const stateMatch = /^hot-loop:\s+([a-z-]+)/im.exec(text);
  const states = {
    running: "running", stopped: "idle", starting: "starting",
    blocked: "failed", degraded: "degraded",
  };
  const modeMatch =
    /started managed hot-reload loop \((cloud|distributed|local)\)/i.exec(text) ||
    /Mode\W*(cloud|distributed|local)/i.exec(text);

  return {
    status: states[stateMatch?.[1]?.toLowerCase()] || "unknown",
    mode: modeMatch?.[1].toLowerCase() || fallbackMode,
  };
}

async function fetchMeshRuntimeHealth(orchestratorBaseUrl) {
  const baseUrl = String(orchestratorBaseUrl || "").trim().replace(/\/+$/u, "");
  if (!/^https?:\/\//i.test(baseUrl)) return null;

  const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) {
    throw new Error(`mesh runtime health request failed with ${response.status}`);
  }

  return response.json();
}

export async function refreshRuntimeStatusPanel({
  invokeTauri, orchestratorBaseUrl, setRuntimeStatusOutput,
  onRuntimeReport, isCurrent = () => true,
}) {
  const [local, meshRuntime] = await Promise.all([
    Promise.resolve().then(() => invokeTauri("service_status"))
      .then(payload => {
        const summary = serviceSummary(payload?.summary);
        if (!summary) {
          return { rendered: String(payload?.rendered ?? ""), summary: null, failed: true };
        }
        return { rendered: String(payload.rendered ?? ""), summary };
      })
      .catch(error => ({ rendered: String(error), summary: null, failed: true })),
    fetchMeshRuntimeHealth(orchestratorBaseUrl).catch(() => null),
  ]);
  if (!isCurrent()) return false;
  onRuntimeReport?.(local, meshRuntime);
  const report = formatRuntimeStatusReport({ title: "Kyuubiki Hub Runtime", ...local }, meshRuntime);
  setRuntimeStatusOutput(local.failed ? local.rendered : [report, local.rendered].filter(Boolean).join("\n"));
  return !local.failed;
}

export async function refreshHotRuntimeStatusPanel({
  invokeTauri, setHotRuntimeStatusOutput, onHotReport, syncHotRuntimeLogPolling,
  refreshHotRuntimeLog, isCurrent = () => true,
}) {
  let payload;
  try {
    payload = await invokeTauri("hot_service_status");
    if (typeof payload?.rendered !== "string") throw new Error("hot_service_status: missing report");
  } catch (error) {
    if (!isCurrent()) return false;
    setHotRuntimeStatusOutput(String(error));
    onHotReport({ status: "failed" });
    syncHotRuntimeLogPolling();
    return false;
  }
  if (!isCurrent()) return false;
  setHotRuntimeStatusOutput(payload.rendered);
  const snapshot = inferHotRuntimeState(payload.rendered, "unknown");
  onHotReport(snapshot);
  syncHotRuntimeLogPolling();
  await refreshHotRuntimeLog({ silent: true });
  return isCurrent() && snapshot.status !== "unknown";
}

export async function refreshRuntimeLogPanel({
  invokeTauri,
  state,
  inFlightKey,
  service,
  silent = false,
  setOutput,
  hubDynamic,
  formatHubOperatorError,
}) {
  const pending = state[inFlightKey];
  if (pending?.service === service) {
    // A manual refresh can join a poll but must still see its error.
    if (!silent) pending.silent = false;
    return pending.result;
  }

  const request = { service, silent };
  state[inFlightKey] = request;
  if (!silent) setOutput("");
  request.result = Promise.resolve()
    .then(() => invokeTauri("read_runtime_log", { payload: { service } }))
    .then(payload => {
      if (state[inFlightKey] !== request) return false;
      if (payload?.service !== service) throw new Error("read_runtime_log: unexpected service");
      if (typeof payload?.rendered !== "string") throw new Error("read_runtime_log: missing report");
      setOutput(payload.rendered.trim() || hubDynamic("noLogLines", { service }));
      return true;
    })
    .catch(error => {
      if (state[inFlightKey] === request && !request.silent) {
        setOutput(formatHubOperatorError(error, { actionLabel: "Reading runtime logs", context: "log-read", service }));
      }
      return false;
    })
    .finally(() => {
      if (state[inFlightKey] === request) state[inFlightKey] = null;
    });
  return request.result;
}

export async function refreshDesktopStatusPanel({
  throwOnError = false,
  invokeTauri,
  platform,
  setDesktopStatusOutput,
  formatHubOperatorError,
}) {
  try {
    setDesktopStatusOutput(
      await invokeTauri("desktop_status", {
        payload: { platform },
      }),
    );
  } catch (error) {
    setDesktopStatusOutput(
      formatHubOperatorError(error, {
        actionLabel: "Refreshing desktop packaging status",
        context: "desktop-status",
      }),
    );
    if (throwOnError) throw error;
  }
}
