import type { installGuiAutomation, installShellAutomation } from "./gui-automation.ts";
import { createLeselangPageObservation, fixedTransition, navigation, observation,
  type ShellVisit } from "./leselang-gui-observation.ts";
import { readStudyFailure } from "./study-model-evidence.ts";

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
  read(): { visible: boolean; phase: string; round: number; jobs: number; feasible: boolean | null; failure?: unknown;
    handoff?: { lastPlanner: "primary" | "partner"; transfers: number; remainingCalls: number } };
  open(): void;
  canOpen(): boolean;
}) {
  if (host.surface !== "hub") throw new Error("Expected Hub GUI");
  const read = () => {
    host.state();
    const { visible, phase, round, jobs, feasible, failure, handoff } = study.read();
    const issue = phase === "failed" && readStudyFailure(failure);
    // Role, not identity. The last planner is not authority to issue another request.
    const relay = handoff && Number.isSafeInteger(round) &&
      Number.isSafeInteger(handoff.transfers) && handoff.transfers >= 0 && handoff.transfers < round &&
      handoff.lastPlanner === (handoff.transfers % 2 ? "partner" : "primary") &&
      Number.isSafeInteger(handoff.remainingCalls) && handoff.remainingCalls >= 0;
    return { visible, phase, round, jobs, feasible,
      ...(relay && { handoff: { lastPlanner: handoff.lastPlanner, transfers: handoff.transfers,
        remainingCalls: handoff.remainingCalls } }),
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

// One host-selected transition in a single visit. A user leaving and
// returning to the same tab must not revive an old model instruction.
export function createLeselangLibraryTask(shell:ReturnType<typeof installShellAutomation>,
  destination:"browse"|"workflows", route:()=>number | undefined) {
  if (shell.host.surface!=="hub" || (destination!=="browse" && destination!=="workflows"))
    throw Error("Invalid library task");
  const start=route();
  let expected=start;
  const other=destination==="browse" ? "workflows":"browse";
  const task=observation("Current library task",()=>{
    const {page,tab,task,tasks}=shell.host.state() as {page:string;tab:string;task?:string;tasks?:string[]};
    if (!Number.isSafeInteger(expected) || route()!==expected) return "expired";
    if (page!=="projects" || tab!=="library" || !tasks?.includes(destination)) return "unavailable";
    return task===destination || task===other ? task:"unavailable";
  });
  const initial=task.read().value;
  return {library_task:task,open_task:navigation("Library: "+destination,task,
    (value,n)=>initial===other && value===other && n===0,
    ()=>{
      shell.chooseTask(destination);
      expected=start!+1;
      if (task.read().value!==destination) throw Error("GUI task did not settle");
    })};
}

export function createLeselangHubControls(shell: ReturnType<typeof installShellAutomation>,
  profile: "tools" | "library" | "runtime" | "home", visit: ShellVisit) {
  if (shell.host.surface !== "hub") throw new Error("Expected Hub GUI");
  if (profile === "library" || profile === "runtime" || profile === "home") {
    const location = observation("Hub location", () => {
      const { page, tab } = shell.host.state() as { page?: string; tab?: string };
      if (!page || !tab) throw new Error("GUI location unavailable");
      return page + "/" + tab;
    });
    if (profile === "home") {
      const mayReturn = (where: string) => {
        if (where === "runtimes/local") return true;
        if (where !== "projects/library") return false;
        const {task} = shell.host.state() as {task?:string};
        return task === "browse" || task === "workflows";
      };
      const move = fixedTransition(location, visit, "Return home", "projects/start",
        mayReturn, () => shell.openTab("projects", "start"));
      return { current_location:move.location, open_home:move.button };
    }
    const runtime = profile === "runtime";
    const move = fixedTransition(location, visit, runtime ? "Open local runtime" : "Open Library",
      runtime ? "runtimes/local" : "projects/library", page => page === "projects/start",
      () => runtime ? shell.openTab("runtimes", "local") : shell.openTab("projects", "library"));
    return runtime ? { current_location:move.location, open_runtime:move.button }
      : { current_location:move.location, open_library:move.button };
  }
  if (profile !== "tools") throw new Error("Unknown Hub navigation profile");
  const move = fixedTransition(createLeselangPageObservation(shell.host), visit,
    "Open Tools", "tools", page => page !== "tools", () => shell.openPage("tools"));
  return { current_page:move.location, open_tools:move.button };
}
