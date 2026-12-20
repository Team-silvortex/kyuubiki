function observation(title, value) {
    // The registered Rust host accepts text_field or button, not a DOM label.
    return { read: () => ({ role: "text_field", title, value: value(), enabled: true, editable: false, clicks: 0 }) };
}
// A trusted embedder registers this control with @leselang/bridge. Do not give
// the language runtime a WebView, DOM root, Tauri invoke or general JS evaluator.
export function createLeselangPageObservation(host) {
    return observation(host.surface, () => {
        const snapshot = host.state();
        const page = host.surface === "workbench" ? snapshot.sidebarSection : snapshot.page;
        if (typeof page !== "string")
            throw new Error("GUI page unavailable");
        return page;
    });
}
function navigation(title, current, allowed, navigate) {
    let clicks = 0;
    return {
        read() {
            const value = current.read().value;
            return { role: "button", title, value, enabled: allowed(value, clicks), editable: false, clicks };
        },
        click(context) {
            context.commit(() => {
                if (!allowed(current.read().value, clicks))
                    throw new Error("GUI navigation not available from this location");
                navigate();
                clicks++;
            });
        },
    };
}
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
// Each session gets one fixed destination, never a generic dispatcher.
export function createLeselangInstallerControls(shell) {
    if (shell.host.surface !== "installer")
        throw new Error("Expected Installer GUI");
    const current = createLeselangPageObservation(shell.host);
    return { current_page: current, open_services: navigation("Open Services", current, (page, clicks) => page === "overview" && clicks === 0, () => shell.openPage("services")) };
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
