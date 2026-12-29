import { builtinInstallerSetupCopy } from "./installer-setup-copy.js";
import { installerOverviewCopy } from "./installer-overview-copy.js";

export function createRuntimeLogController({
  invoke,
  listen,
  logServiceSelect,
  liveTailToggle,
  renderRuntimeLog,
  showCompletion,
  getCopy = () => builtinInstallerSetupCopy.en,
  getOverview = () => installerOverviewCopy("en"),
}) {
  let readRevision = 0;
  let pendingRead = null;
  let follower = null;
  let stopping = Promise.resolve();
  const message = (key, service) => getCopy()[key].replaceAll("{service}", () => service);
  const logCommand = (command, service) => invoke(command, { payload: { service } });

  async function refreshRuntimeLog() {
    const service = logServiceSelect.value;
    const revision = ++readRevision;
    pendingRead = revision;
    const current = () => revision === readRevision && service === logServiceSelect.value;
    try {
      const report = await logCommand("read_runtime_log", service);
      if (!current()) return;
      if (report?.service !== service || typeof report.rendered !== "string") {
        throw new Error(getOverview().unavailable);
      }
      renderRuntimeLog(report.rendered || message("logEmpty", service));
      return message("logLoaded", service);
    } catch (error) {
      if (!current()) return;
      renderRuntimeLog(getOverview().unavailable);
      throw error;
    } finally {
      if (pendingRead === revision) pendingRead = null;
    }
  }

  async function detachListener(off) {
    // Retired listeners already ignore events. Even if the webview has removed
    // its callback, the separate native stream still needs to be stopped.
    try { await off?.(); } catch {}
  }

  function stopRuntimeLogStream() {
    const previous = follower;
    follower = null;
    readRevision++;
    pendingRead = null;
    if (!previous) return stopping;
    if (previous.timer != null) clearInterval(previous.timer);
    void detachListener(previous.off);
    // The native registry is keyed by service, not request. A new start must
    // never race a delayed stop of the same service after switching away/back.
    if (previous.start) {
      stopping = previous.start.then(() => logCommand("stop_log_stream", previous.service)).catch(() => {});
    }
    return stopping;
  }

  async function startRuntimeLogStream() {
    const stopped = stopRuntimeLogStream();
    const service = logServiceSelect.value;
    const owner = { service };
    follower = owner;
    const current = () => follower === owner && service === logServiceSelect.value;
    await stopped;
    if (!current()) return;
    try {
      const off = await listen("runtime-log-update", (event) => {
        const payload = event.payload;
        if (!current() || payload?.service !== service || typeof payload.rendered !== "string") return;
        readRevision++;
        renderRuntimeLog(payload.rendered || message("logEmpty", service));
      });
      if (!current()) return detachListener(off);
      owner.off = off;
      owner.start = logCommand("start_log_stream", service);
      await owner.start;
      if (!current()) return;
      await refreshRuntimeLog();
    } catch {
      if (!current()) return;
      const stopped = stopRuntimeLogStream();
      const poll = { service };
      follower = poll;
      await stopped;
      if (follower !== poll) return;
      poll.timer = window.setInterval(() => {
        if (follower === poll && pendingRead === null) refreshRuntimeLog().catch(() => {});
      }, 3000);
      const status = message("logPolling", service);
      showCompletion(status);
      return status;
    }
    if (!current()) return;
    const status = message("logAttached", service);
    showCompletion(status);
    return status;
  }

  async function followSelection() {
    if (liveTailToggle.checked) return startRuntimeLogStream();
    const stopped = stopRuntimeLogStream();
    const revision = readRevision;
    await stopped;
    if (revision === readRevision) await refreshRuntimeLog().catch(() => {});
  }

  liveTailToggle.addEventListener("change", followSelection);
  logServiceSelect.addEventListener("change", () => {
    renderRuntimeLog(getOverview().loading);
    return followSelection();
  });

  return {
    initializeRuntimeLog() {
      if (readRevision !== 0) return;
      return liveTailToggle.checked ? startRuntimeLogStream() : refreshRuntimeLog();
    },
    refreshRuntimeLog,
    startRuntimeLogStream,
    stopRuntimeLogStream,
  };
}
