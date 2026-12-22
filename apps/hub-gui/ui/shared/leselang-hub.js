import { createLeselangPageObservation, navigation, observation } from "./leselang-gui-observation.js";
import { readStudyFailure } from "./study-model-evidence.js";
// The embedder binds one project ID; the VM cannot list paths, change the query or sync a catalog.
export function createLeselangLibraryLookup(host, projectId, lookup) {
    if (host.surface !== "hub" || typeof projectId !== "string" || !projectId.trim() || projectId !== projectId.trim()) {
        throw new Error("Expected a Hub project ID");
    }
    return { project_lookup: observation("Project lookup", () => {
            const { page, tab } = host.state();
            return page === "projects" && tab === "library" ? lookup(projectId) : "not_in_library";
        }) };
}
// The embedder may pre-bind a model profile. Lese sees only a destination and
// counters and coarse failure codes, never a connection, approval or prompt.
export function createLeselangStudyControls(host, study) {
    if (host.surface !== "hub")
        throw new Error("Expected Hub GUI");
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
        open_study: navigation("View study", current, (value, clicks) => value === "closed" && clicks === 0 && study.canOpen(), study.open),
    };
}
export function createLeselangHubControls(shell, profile = "tools") {
    if (shell.host.surface !== "hub")
        throw new Error("Expected Hub GUI");
    if (profile === "library") {
        const location = observation("Hub location", () => {
            const { page, tab } = shell.host.state();
            if (!page || !tab)
                throw new Error("GUI location unavailable");
            return page + "/" + tab;
        });
        return { current_location: location, open_library: navigation("Open Library", location, value => value === "projects/start", () => shell.openTab("projects", "library")) };
    }
    if (profile !== "tools")
        throw new Error("Unknown Hub navigation profile");
    const current = createLeselangPageObservation(shell.host);
    return { current_page: current, open_tools: navigation("Open Tools", current, page => page !== "tools", () => shell.openPage("tools")) };
}
