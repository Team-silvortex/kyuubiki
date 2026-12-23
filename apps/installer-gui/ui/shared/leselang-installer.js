import { createLeselangPageObservation, fixedTransition } from "./leselang-gui-observation.js";
import { doctorCounts, integrityCounts } from "./installer-report-counts.js";
import { createPanelReadout } from "./leselang-runtime.js";
const pages = {
    services: "services", "setup-page": "setup", "integrity-page": "integrity", overview: "overview",
};
// Each session gets one fixed destination, never a generic dispatcher.
export function createLeselangInstallerControls(shell, profile, visit) {
    if (shell.host.surface !== "installer")
        throw new Error("Expected Installer GUI");
    if (typeof profile !== "string" || !Object.hasOwn(pages, profile))
        throw Error("Unknown Installer profile");
    const target = pages[profile];
    const allowed = target === "overview"
        ? (page) => ["services", "setup", "integrity"].includes(page)
        : (page) => page === "overview";
    const move = fixedTransition(createLeselangPageObservation(shell.host), visit, "Open " + target, target, allowed, () => shell.openPage(target));
    return { current_page: move.location, ["open_" + target]: move.button };
}
export function createInstallerReadouts() {
    const doctor = createPanelReadout(value => JSON.stringify(doctorCounts(value)));
    const integrity = createPanelReadout(value => JSON.stringify(integrityCounts(value)));
    return {
        doctor, integrity,
        controls(host, profile, visit) {
            if (host.surface !== "installer" || (profile !== "doctor" && profile !== "integrity"))
                throw Error("installer:invalid_check");
            const diagnostics = profile === "doctor";
            const route = () => host.state().page === (diagnostics ? "setup" : "integrity") ? visit() : undefined;
            const { status, refresh } = diagnostics
                ? doctor.bind(route, () => host.invoke("diagnostics/doctor"), "Environment counts", "Refresh checks")
                : integrity.bind(route, () => host.invoke("integrity/inspect"), "Installation counts", "Refresh integrity");
            return { report_counts: status, refresh_report: refresh };
        },
    };
}
