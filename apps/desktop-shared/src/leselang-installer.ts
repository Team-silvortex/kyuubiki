import type { installShellAutomation } from "./gui-automation.ts";
import { createLeselangPageObservation, fixedTransition, type ShellVisit } from "./leselang-gui-observation.ts";
import { doctorCounts, integrityCounts } from "./installer-report-counts.ts";
import { createPanelReadout } from "./leselang-runtime.ts";

const pages = {
  services: "services", "setup-page": "setup", "integrity-page": "integrity", overview: "overview",
} as const;

// Each session gets one fixed destination, never a generic dispatcher.
export function createLeselangInstallerControls(shell: Pick<ReturnType<typeof installShellAutomation>, "host" | "openPage">,
  profile: keyof typeof pages, visit: ShellVisit) {
  if (shell.host.surface !== "installer") throw new Error("Expected Installer GUI");
  if (typeof profile !== "string" || !Object.hasOwn(pages, profile)) throw Error("Unknown Installer profile");
  const target = pages[profile];
  const allowed = target === "overview"
    ? (page: string) => ["services", "setup", "integrity"].includes(page)
    : (page: string) => page === "overview";
  const move = fixedTransition(createLeselangPageObservation(shell.host), visit, "Open " + target,
    target, allowed, () => shell.openPage(target));
  return { current_page:move.location, ["open_" + target]:move.button };
}

export function createInstallerReadouts() {
  const doctor = createPanelReadout(value => JSON.stringify(doctorCounts(value)));
  const integrity = createPanelReadout(value => JSON.stringify(integrityCounts(value)));
  return {
    doctor, integrity,
    controls(host: ReturnType<typeof installShellAutomation>["host"], profile: "doctor" | "integrity",
      visit: () => number | undefined) {
      if (host.surface !== "installer" || (profile !== "doctor" && profile !== "integrity"))
        throw Error("installer:invalid_check");
      const diagnostics = profile === "doctor";
      const route = () => (host.state() as {page: string}).page === (diagnostics ? "setup" : "integrity") ? visit() : undefined;
      const { status, refresh } = diagnostics
        ? doctor.bind(route, () => host.invoke("diagnostics/doctor"), "Environment counts", "Refresh checks")
        : integrity.bind(route, () => host.invoke("integrity/inspect"), "Installation counts", "Refresh integrity");
      return { report_counts: status, refresh_report: refresh };
    },
  };
}
