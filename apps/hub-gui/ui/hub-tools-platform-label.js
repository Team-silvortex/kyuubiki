import {
  desktopPlatformContextLabel,
  normalizeDesktopPlatform,
} from "./shared/platform.js";

export function createToolsPlatformLabelRenderer({ elements, hubCopy, state }) {
  return function renderToolsPlatformLabel() {
    if (!elements.toolsPackagesPlatformLabel) {
      return;
    }

    const { platform: baseLabel, all } = hubCopy().panels.tools.packages;
    const option = elements.releasePlatform?.querySelector?.('option[value="all"]');
    if (option) option.textContent = all;
    const selectedPlatform = elements.releasePlatform?.value || state.hostPlatform;
    elements.toolsPackagesPlatformLabel.textContent = selectedPlatform === "all"
      ? `${baseLabel} · ${all}` : desktopPlatformContextLabel(
      baseLabel,
      normalizeDesktopPlatform(selectedPlatform, state.hostPlatform, { allowAll: true }),
      "",
    );
  };
}
