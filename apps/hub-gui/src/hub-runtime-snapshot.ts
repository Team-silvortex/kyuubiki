export type RuntimeReport = { rendered: string; summary: unknown; failed?: boolean };
type RuntimeState = "running" | "stopped" | "blocked" | "starting" | "disabled" | "unknown";
export type Service = { label: string; status: RuntimeState };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function runtimeState(value: unknown): RuntimeState {
  return ["running", "stopped", "blocked", "starting", "disabled"].includes(typeof value === "string" ? value : "")
    ? value as RuntimeState : "unknown";
}

export function serviceSummary(value: unknown) {
  const summary = record(value);
  if (!summary || !(typeof summary.frontend_status === "string" ||
    typeof summary.orchestrator_status === "string" || Array.isArray(summary.agents))) return null;
  return summary;
}

export function localServices(report: RuntimeReport | null) {
  const summary = report?.failed ? null : serviceSummary(report?.summary);
  const services: Service[] = summary ? [
    { label: "orchestrator", status: runtimeState(summary.orchestrator_status) },
    { label: "frontend", status: runtimeState(summary.frontend_status) },
    ...(Array.isArray(summary.agents) ? summary.agents.flatMap((entry): Service[] => {
      const agent = record(entry);
      return agent ? [{ label: typeof agent.label === "string" ? agent.label : typeof agent.id === "string" ? agent.id : "agent",
        status: runtimeState(agent.status) }] : [];
    }) : []),
  ] : [];
  const agents = services.slice(2);
  const active = agents.filter(agent => agent.status === "running").length;
  const listKnown = Array.isArray(summary?.agents) && summary.agents.length === agents.length
    && agents.every(agent => agent.status !== "unknown");
  const stated = pair(summary?.active_agent_count, summary?.agent_count);
  const hasCounts = summary && ("active_agent_count" in summary || "agent_count" in summary);
  const consistent = !hasCounts || (stated?.active === active && stated.total === agents.length);
  const counts = listKnown && consistent ? { active, total: agents.length }
    : summary?.agents === undefined ? stated : null;
  const running = services.filter(service => service.status === "running").length;
  // A partial list or contradictory counters can never prove readiness.
  const complete = listKnown ? consistent
    : summary?.agents === undefined && stated?.total === 0;
  const ready = complete && running > 0 &&
    services.every(service => service.status === "running" || service.status === "disabled");
  const includes = (state: RuntimeState) => services.some(service => service.status === state);
  const status = report === null ? "pending" : !summary ? "unavailable"
    : includes("blocked") ? "blocked" : includes("starting") ? "starting"
    : !complete || includes("unknown") ? "unknown"
    : ready ? "running" : !includes("stopped") ? "disabled" : running ? "partial" : "stopped";
  return { services, running, counts, ready, status, available: Boolean(summary), pending: report === null };
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function pair(activeValue: unknown, totalValue: unknown) {
  const active = count(activeValue);
  const total = count(totalValue);
  return active !== null && total !== null && active <= total ? { active, total } : null;
}

// Registry totals include stale agents. Do not infer a remote agent count from solver endpoints.
export function controlPlaneMetrics(health: unknown) {
  const data = record(health);
  const registry = record(data?.remote_solver_registry);
  const counts = pair(registry?.active_agents, registry?.total_agents);
  const modes = record(registry?.control_modes);
  const managed = count(modes?.orch_managed);
  const mesh = count(modes?.offline_mesh);
  const validModes = counts && managed !== null && mesh !== null && managed + mesh === counts.total;
  const watchdog = record(data?.watchdog);
  const scan = watchdog?.available === true && record(watchdog.last_scan)?.available !== false
    ? watchdog : null;
  const state = scan?.watchdog_state;
  return {
    counts, managed: validModes ? managed : null, mesh: validModes ? mesh : null,
    watchdog: !scan ? "unavailable" : state === "healthy" || state === "watch" || state === "critical"
      ? state : "unknown",
    active: count(scan?.active_jobs), stalled: count(scan?.stalled_jobs), timedOut: count(scan?.timed_out_jobs),
  };
}
