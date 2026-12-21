import type { installGuiAutomation, installShellAutomation } from "./gui-automation.ts";
import { readStudyFailure } from "./beam-mission.ts";

function observation(title: string, value: () => string) {
  // The registered Rust host accepts text_field or button, not a DOM label.
  return { read: () => ({ role: "text_field", title, value: value(), enabled: true, editable: false, clicks: 0 }) };
}

// A trusted embedder registers this control with @leselang/bridge. Do not give
// the language runtime a WebView, DOM root, Tauri invoke or general JS evaluator.
export function createLeselangPageObservation(host: ReturnType<typeof installGuiAutomation>["host"]) {
  return observation(host.surface, () => {
    const snapshot = host.state() as { page?: string; sidebarSection?: string };
    const page = host.surface === "workbench" ? snapshot.sidebarSection : snapshot.page;
    if (typeof page !== "string") throw new Error("GUI page unavailable");
    return page;
  });
}

function navigation(title: string, current: ReturnType<typeof observation>, allowed: (value: string, clicks: number) => boolean,
  navigate: () => void) {
  let clicks = 0;
  return {
    read() {
      const value = current.read().value;
      return { role: "button", title, value, enabled: allowed(value, clicks), editable: false, clicks };
    },
    click(context: { commit(mutation: () => void): void }) {
      context.commit(() => {
        if (!allowed(current.read().value, clicks)) throw new Error("GUI navigation not available from this location");
        navigate();
        clicks++;
      });
    },
  };
}

// The embedder binds one project ID; the VM cannot list paths, change the query or sync a catalog.
export function createLeselangLibraryLookup(host: ReturnType<typeof installGuiAutomation>["host"],
  projectId: string, lookup: (id: string) => "found" | "not_found" | "loading" | "load_failed") {
  if (host.surface !== "hub" || typeof projectId !== "string" || !projectId.trim() || projectId !== projectId.trim()) {
    throw new Error("Expected a Hub project ID");
  }
  return { project_lookup: observation("Project lookup", () => {
    const { page, tab } = host.state() as { page: string; tab: string };
    return page === "projects" && tab === "library" ? lookup(projectId) : "not_in_library";
  }) };
}

// The embedder may pre-bind a model profile. Lese sees only a destination and
// counters and coarse failure codes, never a connection, approval or prompt.
export function createLeselangStudyControls(host: ReturnType<typeof installGuiAutomation>["host"], study: {
  read(): { visible: boolean; phase: string; round: number; jobs: number; feasible: boolean | null; failure?: unknown };
  open(): void;
  canOpen(): boolean;
}) {
  if (host.surface !== "hub") throw new Error("Expected Hub GUI");
  const read = () => {
    host.state();
    const { visible, phase, round, jobs, feasible, failure } = study.read();
    const issue = phase === "failed" && readStudyFailure(failure);
    return { visible, phase, round, jobs, feasible,
      ...(issue && { failure: { code: issue.code, status: issue.status,
        ...(issue.providerCode && { providerCode: issue.providerCode }) } }) };
  };
  const current = observation("Study view", () => read().visible ? "open" : "closed");
  return {
    study_view: current,
    study_progress: observation("Study progress", () => JSON.stringify(read())),
    open_study: navigation("View study", current,
      (value, clicks) => value === "closed" && clicks === 0 && study.canOpen(), study.open),
  };
}

// Each session gets one fixed destination, never a generic dispatcher.
export function createLeselangInstallerControls(shell: ReturnType<typeof installShellAutomation>) {
  if (shell.host.surface !== "installer") throw new Error("Expected Installer GUI");
  const current = createLeselangPageObservation(shell.host);
  return { current_page: current, open_services: navigation("Open Services", current,
    (page, clicks) => page === "overview" && clicks === 0, () => shell.openPage("services")) };
}

export function createLeselangHubControls(shell: ReturnType<typeof installShellAutomation>, profile: "tools" | "library" = "tools") {
  if (shell.host.surface !== "hub") throw new Error("Expected Hub GUI");
  if (profile === "library") {
    const location = observation("Hub location", () => {
      const { page, tab } = shell.host.state() as { page?: string; tab?: string };
      if (!page || !tab) throw new Error("GUI location unavailable");
      return page + "/" + tab;
    });
    return { current_location: location, open_library: navigation("Open Library", location,
      value => value === "projects/start", () => shell.openTab("projects", "library")) };
  }
  if (profile !== "tools") throw new Error("Unknown Hub navigation profile");
  const current = createLeselangPageObservation(shell.host);
  return { current_page: current, open_tools: navigation("Open Tools", current,
    page => page !== "tools", () => shell.openPage("tools")) };
}
