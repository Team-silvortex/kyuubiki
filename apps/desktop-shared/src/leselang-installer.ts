import type { installShellAutomation } from "./gui-automation.ts";
import { createLeselangPageObservation, navigation } from "./leselang-gui-observation.ts";

// Each session gets one fixed destination, never a generic dispatcher.
export function createLeselangInstallerControls(shell: ReturnType<typeof installShellAutomation>) {
  if (shell.host.surface !== "installer") throw new Error("Expected Installer GUI");
  const current = createLeselangPageObservation(shell.host);
  return { current_page: current, open_services: navigation("Open Services", current,
    (page, clicks) => page === "overview" && clicks === 0, () => shell.openPage("services")) };
}
