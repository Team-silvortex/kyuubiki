import { localServices } from "./hub-runtime-snapshot.js";

// The only native mutation in this grant is starting a known stopped local stack.
// Missing, partial, remote, or contradictory reports are not permission to restart.
async function bounded(action, timeout, signal) {
  let timer, abort;
  try {
    if (signal?.aborted) return;
    return await Promise.race([action(), new Promise(resolve => {
      abort = () => resolve(undefined);
      timer = setTimeout(abort, timeout);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    })]);
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

export async function prepareResearchRuntime({ read, start, allowStart, signal, approved,
  readMs = 12_000, startMs = 90_000 }) {
  const active = () => !signal.aborted && approved?.() === true;
  let started = false;
  for (let pass = 0; pass < 12; pass++) {
    if (!active()) return false;
    const report = await bounded(read, readMs, signal);
    if (!active()) return false;
    const local = localServices(report);
    const summary = report?.summary;
    if (summary?.deployment_mode !== "local" || !local.counts?.total) return false;
    if (local.ready && summary.frontend_status === "running" && summary.orchestrator_status === "running" &&
        local.counts.active > 0) return true;
    if (local.status === "stopped" && allowStart && !started && local.services.every(s => s.status === "stopped")) {
      started = true;
      // A submitted native start isn't cancellable. Wait for its own receipt but
      // never submit another start or accept a late receipt after the deadline.
      if ((await bounded(start, startMs))?.status !== "completed" || !active()) return false;
    } else if (local.status !== "starting" && !(started && ["partial", "stopped"].includes(local.status))) {
      return false;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return false;
}
