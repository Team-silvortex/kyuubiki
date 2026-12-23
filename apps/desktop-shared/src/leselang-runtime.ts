import type { installGuiAutomation } from "./gui-automation.ts";
import { observation } from "./leselang-gui-observation.ts";

type Host = ReturnType<typeof installGuiAutomation>["host"];
type Visit = () => number | undefined;
const state = (value: unknown) => typeof value === "string" &&
  ["running","starting","blocked","stopped","disabled"].includes(value) ? value : null;

// This is evidence about local processes only, not a solver-identity check.
// No labels, raw reports, endpoints or errors cross the bridge.
function snapshot(value: unknown) {
  if (!value || typeof value !== "object") return;
  const s = value as Record<string,unknown>;
  const frontend = state(s.frontend_status), orchestrator = state(s.orchestrator_status);
  if (!frontend || !orchestrator || !Array.isArray(s.agents)) return;
  const agents = s.agents.map(v => state(v?.status));
  if (agents.includes(null)) return;
  const running = agents.filter(v => v === "running").length;
  if (s.agent_count !== agents.length || s.active_agent_count !== running) return;
  return JSON.stringify({ scope:"local_processes", frontend, orchestrator, running, total:agents.length });
}

export function createRuntimeObservations() {
  const panel = createPanelReadout(snapshot);
  return {
    begin: panel.begin,
    presented: panel.presented,
    controls(host: Host, visit: Visit) {
      const hub = host.surface === "hub";
      if (!hub && host.surface !== "installer") throw Error("runtime:wrong_surface");
      const { status, refresh } = panel.bind(() => {
        const {page, tab} = host.state() as {page:string; tab?:string};
        return (hub ? page === "runtimes" && tab === "local" : page === "services") ? visit() : undefined;
      }, () => host.invoke("runtime/refreshStatus"), "Local process counts", "Refresh processes");
      return { process_status: status, refresh_status: refresh };
    },
  };
}

// Only the trusted UI supplies the read operation. Scripts receive a single
// button and the sanitized observation, never this factory or the raw report.
export function createPanelReadout(format: (value: unknown) => string | undefined) {
  let revision = 0;
  let value: string | undefined;
  return {
    // Every request, including a manual refresh that fails, expires old grants.
    begin() { value = undefined; return ++revision; },
    presented(id: number, summary: unknown) {
      if (id === revision && id > 0) value = format(summary);
    },
    bind(route: Visit, requestRead: () => Promise<unknown>, title: string, refreshTitle: string) {
      const start = route(), before = revision;
      let phase: "unchecked" | "pending" | "checked" | "unavailable" = "unchecked";
      const current = () => start !== undefined && start === route() &&
        (phase === "unchecked" ? revision === before : revision === before + 1);
      const status = () => !current() ? "expired" : phase === "checked" ? value ?? "unavailable" : phase;
      const allowed = () => phase === "unchecked" && current();
      return {
        status: observation(title, status),
        refresh: {
          read: () => ({ role:"button", title:refreshTitle, value:"refresh",
            clicks:Number(phase !== "unchecked"), enabled:allowed(), editable:false }),
          async click(context: { commit(apply: () => void): void }) {
            let request: Promise<unknown> | undefined;
            context.commit(() => {
              if (!allowed()) throw Error("runtime:expired");
              phase = "pending";
              request = requestRead();
            });
            if (!request) throw Error("runtime:uncommitted");
            try {
              await request;
              phase = value && current() ? "checked" : "unavailable";
            } catch {
              phase = "unavailable";
            }
          },
        },
      };
    },
  };
}
