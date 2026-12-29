import test from "node:test";
import assert from "node:assert/strict";
import { assertMatches } from "../../desktop-shared/test/smoke-test-helpers.mjs";
import { inferHotRuntimeState } from "../ui/hub-runtime-helpers.js";
import {
  HUB_APP_RUNTIME_PATTERNS,
  HUB_MODULE_PATTERNS,
  read,
} from "./smoke-fixtures.mjs";

test("hot runtime status preserves native blocked and transitional states", () => {
  for (const [native, expected] of Object.entries({
    running: "running", stopped: "idle", starting: "starting",
    blocked: "failed", degraded: "degraded", configured: "unknown",
  })) {
    const state = inferHotRuntimeState(`hot-loop: ${native} (native runtime control)\ndeployment-mode: distributed`);
    assert.equal(state.status, expected);
    assert.equal(state.mode, "distributed");
  }
});

test("hub shell registers section switching behavior", () => {
  const js = read("ui/app.js");
  const actionRunner = read("ui/hub-action-runner.js");
  const assistantAuditStore = read("ui/hub-assistant-audit.js");
  const assistantAudit = read("ui/hub-assistant-audit-panel.js");
  const assistantLocal = read("ui/hub-assistant-local.js");
  const assistantPanel = read("ui/hub-assistant-panel.js");
  const appEvents = read("ui/hub-app-events.js");
  const bootProbe = read("ui/hub-boot-probe.js");
  const bridge = read("ui/shared/tauri-bridge.js");
  const elements = read("ui/hub-elements.js");
  const libraryCopy = read("ui/hub-library-copy.js");
  const localizedShell = read("ui/hub-localized-shell.js");
  const networkContext = read("ui/hub-network-context.js");
  const operatorErrors = read("ui/hub-operator-errors.js");
  const outputPanel = read("ui/hub-output-panel.js");
  const projectBundles = read("ui/hub-project-bundles.js");
  const projectHistory = read("ui/hub-project-history.js");
  const projectHistoryPanel = read("ui/hub-project-history-panel.js");
  const runtimeHelpers = read("ui/hub-runtime-helpers.js");
  const runtimeLogController = read("ui/hub-runtime-log-controller.js");
  const runtimePanel = read("ui/hub-runtime-panel.js");
  const shellPanel = read("ui/hub-shell-panel.js");
  const state = read("ui/hub-state.js");
  const workflowCatalog = read("ui/hub-workflow-catalog.js");
  const workflowPanel = read("ui/hub-workflow-panel.js");
  const workloadAdapter = read("ui/hub-workload-adapter.js");
  const assistantEngine = read("ui/hub-assistant-engine.js");
  const englishCopy = read("ui/hub-i18n-en.js");
  const assistantI18n = read("ui/hub-i18n-assistant.js");
  const homeCopy = read("ui/hub-home-copy.js");
  const recentActions = read("ui/hub-recent-actions.js");
  const workloadLibrary = read("ui/hub-workload-library.js");
  const workloadRuntime = read("ui/hub-workload-runtime.js");
  const workloadActions = read("ui/hub-workload-actions.js");
  const runtimeActions = read("ui/hub-runtime-actions.js");
  const projectActions = read("ui/hub-project-actions.js");
  const desktopActions = read("ui/hub-desktop-actions.js");
  const startupPhases = read("ui/hub-startup-phases.js");
  const languagePackDocs = read("ui/docs/language-packs.html");
  const localizationPosture = read("../../config/localization/surface-posture.json");
  const appRuntimeSource = [
    js,
    startupPhases,
    actionRunner,
    assistantAuditStore,
    assistantAudit,
    assistantEngine,
    read("ui/hub-model-control.js"),
    assistantI18n,
    englishCopy,
    assistantLocal,
    assistantPanel,
    appEvents,
    elements,
    libraryCopy,
    localizedShell,
    networkContext,
    operatorErrors,
    outputPanel,
    projectBundles,
    projectActions,
    projectHistory,
    projectHistoryPanel,
    recentActions,
    runtimeActions,
    runtimeHelpers,
    runtimeLogController,
    runtimePanel,
    shellPanel,
    state,
    workflowCatalog,
    workflowPanel,
    workloadActions,
    workloadAdapter,
    workloadLibrary,
    workloadRuntime,
    desktopActions,
    homeCopy,
  ].join("\n");

  assertMatches(appRuntimeSource, HUB_APP_RUNTIME_PATTERNS);
  assert.match(read("ui/hub-localization-panel.js"), /"pt-BR": "Português \(Brasil\)"/);
  assert.match(read("ui/hub-localization-panel.js"), /"zh-TW": "繁體中文 · Traditional Chinese"/);
  assert.match(languagePackDocs, /30 Workbench packs plus 30 Hub packs/);
  assert.match(languagePackDocs, /surface-posture\.json/);
  assert.match(languagePackDocs, /Installer reuses Hub packs through an adapter/);
  assert.match(languagePackDocs, /No standalone Installer language-pack catalog yet/);
  assert.match(localizationPosture, /"workbench"[\s\S]*"posture": "shipped-pack-surface"/);
  assert.match(localizationPosture, /"hub"[\s\S]*"posture": "shipped-pack-surface"/);
  assert.match(localizationPosture, /"installer"[\s\S]*"posture": "adapter-surface"/);
  assert.match(appEvents, /function languageChangeSummary/);
  assert.doesNotMatch(bootProbe, /project_bundle_create/);
  assert.match(bootProbe, /project_bundle_inspect/);
  assert.match(bootProbe, /project_bundle_validate/);
  assert.match(bootProbe, /project-bundle-path/);
  assert.match(bootProbe, /__kyuubikiHubClaimedAction/);
  assert.doesNotMatch(bootProbe, /action === "project-inspect" \|\| action === "project-validate"/);
  assert.ok(
    appEvents.indexOf('closest?.("[data-action]")') < appEvents.indexOf("elements.navItems.forEach"),
    "core action delegation must mount before optional panel bindings",
  );
  assert.match(
    appEvents,
    /closest\?\.\("\[data-action\]"\)[\s\S]*?await runAction\(action\);[\s\S]*?true,\s*\);/,
  );
  for (const module of ["hub-bundles-copy", "hub-library-copy", "hub-assistant-shell"]) {
    assert.doesNotMatch(read(`ui/${module}.js`), /\b\w+Output\.textContent\s*=/,
      "localization must never replace an action receipt");
  }
  assert.doesNotMatch(appEvents, /Language changed to/);
  assertMatches(bridge, HUB_MODULE_PATTERNS.bridge);
  assertMatches(projectBundles, HUB_MODULE_PATTERNS.projectBundles);
  assert.doesNotMatch(projectHistoryPanel, /button\.innerHTML/);
  assert.match(projectHistoryPanel, /titleElement\.textContent = title/);
  assert.match(projectHistoryPanel, /for \(const text of details\)[\s\S]*?detail\.textContent = text/);
  assert.match(projectHistoryPanel, /badge\.textContent = statusLabel\(entry\.status\)/);
  assert.match(projectHistoryPanel, /badge\.className = projectActionStateClass\(entry\.status\)/);
  assertMatches(runtimeHelpers, HUB_MODULE_PATTERNS.runtimeHelpers);
  assertMatches(projectActions, HUB_MODULE_PATTERNS.projectActions);
  assertMatches(runtimeActions, HUB_MODULE_PATTERNS.runtimeActions);
  assertMatches(desktopActions, HUB_MODULE_PATTERNS.desktopActions);
  assertMatches(assistantEngine, HUB_MODULE_PATTERNS.assistantEngine);
  assertMatches(assistantI18n, HUB_MODULE_PATTERNS.assistantI18n);
  assertMatches(homeCopy, HUB_MODULE_PATTERNS.homeCopy);
  assertMatches(recentActions, HUB_MODULE_PATTERNS.recentActions);
  assertMatches(workloadLibrary, HUB_MODULE_PATTERNS.workloadLibrary);
  assertMatches(workloadRuntime, HUB_MODULE_PATTERNS.workloadRuntime);
  assertMatches(workloadActions, HUB_MODULE_PATTERNS.workloadActions);
});
