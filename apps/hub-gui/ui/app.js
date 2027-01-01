import { installShellAutomation } from "./shared/gui-automation.js";
import { bindShellVisits } from "./shared/leselang-gui-observation.js";
import { mountShellPalette } from "./shared/command-palette.js";
import { mountShellActionMenus } from "./shared/action-menu.js";
import { desktopSettings } from "./shared/desktop-preferences.js";
import { bindLibraryTasks } from "./hub-library-tasks.js";
import { createLeselangHubControls, createLeselangLibraryLookup, createLeselangStudyControls,
  createLeselangLibraryTask } from "./shared/leselang-hub.js";
import { mountGuiCommandPanel } from "./shared/gui-command-panel.js";
import {
  applyDesktopState,
  invokeTauri,
  loadDesktopLanguagePreference,
  normalizeDesktopLanguage,
  reportPackagedBootReady,
  saveDesktopLanguagePreference,
  setText,
  syncDesktopStates,
  watchDesktopLanguagePreference,
} from "./shared/tauri-bridge.js";
import { loadDesktopLanguagePack } from "./shared/language-pack-loader.js";
import { createHubWorkflowPanel } from "./hub-workflow-panel.js";
import { createHubAssistantAuditPanel } from "./hub-assistant-audit-panel.js";
import { createHubActionRunner } from "./hub-action-runner.js";
import { createHubAssistantPanel } from "./hub-assistant-panel.js";
import {
  inferDownloadFilename,
  mergeHubWorkloadLibrary as mergeStoredHubWorkloadLibrary,
  normalizeHubWorkloadEntry as normalizeStoredHubWorkloadEntry,
  normalizeRemoteWorkloadCatalogPayload,
  projectSummaryFromInspectPayload,
  validateHubCatalogUrl,
  validateRemoteWorkloadCatalogPayload,
  workloadDomainLabel,
  workloadFamilyLabel,
  workloadIdentity as buildWorkloadIdentity,
  workloadProvenanceHost,
  workloadProvenanceLabel,
  workloadSourceBadge,
} from "./hub-workload-library.js";
import {
  copySanitizedRuntimeLogToClipboard,
  inferHotRuntimeState as inferHotRuntimeStateHelper,
  sanitizeRuntimeLogForClipboard as sanitizeRuntimeLogForClipboardHelper,
} from "./hub-runtime-helpers.js";
import { createHubRuntimeLogController } from "./hub-runtime-log-controller.js";
import { renderRuntimeMetrics } from "./hub-runtime-metrics.js";
import { createHubRuntimePanel } from "./hub-runtime-panel.js";
import { HUB_I18N } from "./hub-i18n-core.js";
import { collectHubElements } from "./hub-elements.js";
import { bindHubAppEvents } from "./hub-app-events.js";
import { createHubShellPanel } from "./hub-shell-panel.js";
import { createHubLocalizedShell } from "./hub-localized-shell.js";
import { createHubBrandPanel } from "./hub-brand-panel.js";
import { createHubOutputPanel } from "./hub-output-panel.js";
import { createHubNetworkContext } from "./hub-network-context.js";
import { appendAssistantCardHeader, appendTextElement } from "./hub-dom-builders.js";
import { createHubWorkloadAdapter } from "./hub-workload-adapter.js";
import { createHubState } from "./hub-state.js";
import { hubMessage } from "./hub-message.js";
import { createToolsPlatformLabelRenderer } from "./hub-tools-platform-label.js";
import {
  clearLegacyHubAssistantSecrets,
  loadHubAssistantAudit,
  loadHubAssistantSettings,
  loadHubDensitySettings,
  loadHubHotLogSettings,
  loadHubRecents,
  loadHubRuntimeLogSettings,
  loadHubWorkloadLibrary,
  persistHubAssistantAudit,
  persistHubAssistantSettings,
  persistHubAssistantTrustedHosts,
  persistHubHotLogSettings,
  persistHubRecents,
  persistHubRuntimeLogSettings,
  persistHubTrustedHosts,
  persistHubWorkloadLibrary,
} from "./hub-storage.js";
import {
  hubActionBinding,
  HUB_ASSISTANT_ACTIONS,
  HUB_ASSISTANT_AUDIT_LIMIT,
  HUB_DENSITY_DEFAULTS,
  HUB_DENSITY_SETTINGS_KEY,
  HUB_DIRECT_ACTION_RISK,
  HUB_HOT_LOG_POLL_MS,
  HUB_REMOTE_TRUSTED_HOSTS_KEY,
  HUB_WORKLOAD_LIBRARY_LIMIT,
  PROJECT_ACTION_LABELS,
} from "./hub-app-config.js";
import { bindHubLibraryControls } from "./hub-library-controls.js";
import { bindHubRecentActionControls } from "./hub-recent-actions.js";
import {
  formatProjectActionTime,
  mergeProjectActionHistory,
} from "./hub-project-history.js";
import { createHubProjectHistoryPanel } from "./hub-project-history-panel.js";
import { createHubWorkloadPanel } from "./hub-workload-panel.js";
import { bundledHubCopy, resolveHubCopy } from "./hub-copy-registry.js";
import { downloadHubBlob, downloadHubJson } from "./hub-downloads.js";
import { formatHubOperatorError } from "./hub-operator-errors.js";
import {
  loadRegressionGateReportPanel,
} from "./hub-guides-panel.js";
import {
  bindHubLocalizationPanel,
} from "./hub-localization-panel.js";
import { runHubStartupPhases } from "./hub-startup-phases.js";
import { setupHubStreamingRuntime } from "./hub-streaming-setup.js";
import { bindHubBundleCreation } from "./hub-bundle-creation.js";

const state = createHubState();

let hubActionRunner;
let hubStreamingRuntime;

const hubLanguages = { ...HUB_I18N };

function hubCopy() {
  return resolveHubCopy(hubLanguages, state.language);
}

async function ensureHubLanguagePack(language) {
  const result = await loadDesktopLanguagePack("hub", normalizeDesktopLanguage(language));
  if (result.status === "loaded" && result.pack) {
    hubLanguages[result.language] = bundledHubCopy(HUB_I18N.en, result.language, result.pack);
  }
  return result;
}

const elements = collectHubElements(document);

const updateRuntimeMetrics = () => renderRuntimeMetrics(elements, state, hubCopy(), applyDesktopState);
const renderToolsPlatformLabel = createToolsPlatformLabelRenderer({ elements, hubCopy, state });

const {
  currentLocalWorkloadCatalogUrl,
  currentOrchestratorBaseUrl,
  currentWorkflowCatalogUrl,
  ensureDefaultWorkloadCatalogUrl,
} = createHubNetworkContext({ elements });

const {
  mergeHubWorkloadLibrary,
  normalizeHubWorkloadEntry,
  workloadIdentity,
} = createHubWorkloadAdapter({
  buildWorkloadIdentity,
  libraryLimit: HUB_WORKLOAD_LIBRARY_LIMIT,
  mergeStoredHubWorkloadLibrary,
  normalizeStoredHubWorkloadEntry,
});

const {
  applyBrand,
  formatRuntimeReport,
} = createHubBrandPanel({ state });

const {
  localizedHistoryFilterLabel,
  localizedWorkflowCatalogLabel,
  localizedWorkloadFamilyFilterLabel,
  localizedWorkloadFilterLabel,
  renderDesktopLanguagePreference,
  renderPanelLanguage,
  rerenderLocalizedHubShell,
} = createHubLocalizedShell({
  applyActionState,
  applyDesktopState,
  elements,
  fallbackCopy: HUB_I18N.en,
  hubCopy,
  renderRuntimeMetrics: updateRuntimeMetrics,
  renderRuntimePlane: () => renderRuntimePlane(),
  renderAssistantContext: (...args) => renderAssistantContext(...args),
  renderAssistantPanel: (...args) => renderAssistantPanel(...args),
  renderHubAssistantAudit: (...args) => renderHubAssistantAudit(...args),
  renderHubAssistantLocalCards: (...args) => renderHubAssistantLocalCards(...args),
  renderHubRecents: (...args) => renderHubRecents(...args),
  renderHubDensityToggles: () => renderHubDensityToggles(),
  renderToolsPlatformLabel,
  renderWorkflowCatalog: (...args) => renderWorkflowCatalog(...args),
  setText,
  state,
});

const {
  setDesktopStatusOutput,
  setEventMessage,
  setHotRuntimeLogOutput,
  setHotRuntimeStatusOutput,
  setObserveRuntimeLogOutput,
  setOperationOutput,
  setRuntimeStatusOutput,
} = createHubOutputPanel({
  elements,
  formatRuntimeReport,
});

let regressionGateLoadPromise = null;
const loadRegressionGateReport = () => {
  if (state.regressionGateReport) {
    return Promise.resolve(state.regressionGateReport);
  }
  if (!regressionGateLoadPromise) {
    regressionGateLoadPromise = loadRegressionGateReportPanel({
      applyDesktopState, elements, hubCopy, invokeTauri, state,
    }).finally(() => {
      regressionGateLoadPromise = null;
    });
  }
  return regressionGateLoadPromise;
};

function persistHubDensitySettings() {
  window.localStorage.setItem(HUB_DENSITY_SETTINGS_KEY, JSON.stringify(state.density));
}

function assistantRiskLevel(action) {
  return hubActionBinding(action)?.risk ?? "high";
}

function assistantRiskStateClass(risk) {
  switch (risk) {
    case "high":
      return "desktop-shell-state desktop-shell-state--danger";
    case "sensitive":
      return "desktop-shell-state desktop-shell-state--warning";
    default:
      return "desktop-shell-state desktop-shell-state--healthy";
  }
}

const {
  renderHubAssistantAudit,
  rememberHubAssistantAudit,
  updateHubAssistantAuditDelivery,
} = createHubAssistantAuditPanel({
  appendTextElement,
  assistantRiskStateClass,
  auditLimit: HUB_ASSISTANT_AUDIT_LIMIT,
  currentOrchestratorBaseUrl,
  elements,
  loadHubAssistantAudit,
  persistHubAssistantAudit,
  renderEmptyHistoryState: (...args) => renderEmptyHistoryState(...args),
  state,
});

function storeAndRenderHubRecents(recents) {
  persistHubRecents(recents);
  renderHubRecents(recents);
}

function setWorkloadLibraryOutput(value) {
  if (elements.workloadLibraryOutput) {
    elements.workloadLibraryOutput.textContent = value;
  }
}

const {
  enhanceHubAccessibility,
  renderHubDensityToggles,
  renderPanelPages,
  renderProjectsPages,
  setPanelPage,
  setProjectsPage,
  setSection,
  toggleHubDensityPanel,
} = createHubShellPanel({
  densityDefaults: HUB_DENSITY_DEFAULTS,
  elements,
  fetchWorkflowCatalog: (...args) => fetchWorkflowCatalog(...args),
  hubCopy,
  loadRegressionGateReport,
  persistHubDensitySettings,
  renderAssistantContext: (...args) => renderAssistantContext(...args),
  renderHubAssistantLocalCards: (...args) => renderHubAssistantLocalCards(...args),
  state,
  streamingRuntime: () => hubStreamingRuntime,
  syncHotRuntimeLogPolling: (...args) => syncHotRuntimeLogPolling(...args),
  syncObserveRuntimeLogPolling: (...args) => syncObserveRuntimeLogPolling(...args),
});

const {
  answerWithLocalGuide,
  applyAssistantSettings,
  assistantHostRequiresTrust,
  assistantTrustHostOrigin,
  buildHubAssistantLocalCards,
  buildLocalGuideResponse,
  currentAssistantSnapshot,
  ensureAssistantHostTrust,
  ensureRemoteHostTrust,
  executeHubAssistantPlan,
  extractAssistantJsonBlock,
  renderAssistantContext,
  renderAssistantPanel,
  renderHubAssistantLocalCards,
  renderHubAssistantPlan,
  requestHubAssistantPlan,
  setAssistantMode,
  setAssistantPanelOpen,
  syncAssistantSettingsFromInputs,
  updateAssistantEndpointPolicy,
  validateAssistantBaseUrl,
} = createHubAssistantPanel({
  appendAssistantCardHeader,
  appendTextElement,
  applyDesktopState,
  assistantActions: HUB_ASSISTANT_ACTIONS,
  assistantRiskLevel,
  assistantRiskStateClass,
  clearLegacyHubAssistantSecrets,
  elements,
  hubCopy,
  hubDynamic,
  loadHubAssistantSettings,
  loadHubRecents,
  persistHubAssistantSettings,
  persistHubAssistantTrustedHosts,
  persistHubTrustedHosts,
  rememberHubAssistantAudit,
  remoteTrustedHostsKey: HUB_REMOTE_TRUSTED_HOSTS_KEY,
  renderEmptyHistoryState: (...args) => renderEmptyHistoryState(...args),
  renderHubAssistantAudit,
  runAction: (...args) => runAction(...args),
  runActionWithOptions: (...args) => runActionWithOptions(...args),
  setAssistantLocalOutput,
  setAssistantOutput,
  setProjectBundleOutput,
  setProjectsPage,
  setSection,
  setText,
  state,
  streamingRuntime: () => hubStreamingRuntime,
});

const {
  renderEmptyHistoryState,
  renderHistoryFilters,
  renderHubRecents,
  runProjectBundleAction,
  saveHubRecents,
  saveProjectBundleRecents,
  loadReviewedHistory,
  reportHistoryImport,
} = createHubProjectHistoryPanel({
  elements,
  selectRecentBundle: path => hubBundleCreation.selectRecent(path),
  formatProjectActionTime,
  hubCopy,
  hubI18n: HUB_I18N,
  hubMessage,
  invokeTauri,
  loadHubRecents,
  localizedHistoryFilterLabel,
  projectActionLabels: PROJECT_ACTION_LABELS,
  renderAssistantContext,
  renderHubAssistantLocalCards,
  renderHubWorkloadLibrary: (...args) => renderHubWorkloadLibrary(...args),
  runAction,
  saveHubRecents: storeAndRenderHubRecents,
  setHistoryWarning(active) {
    if (active) setEventMessage(elements.bundlesRecentActionsLabel.textContent, "history:warning");
    else if (document.getElementById("hub-event-bar")?.dataset.eventCode === "history:warning") {
      setEventMessage(hubCopy().panels.status.ready, "history:ready");
    }
  },
  setBusy,
  setProjectBundleOutput,
  setProjectBundlePath,
  state,
});

const {
  clearHubWorkloadLibrary,
  exportHubWorkloadLibrary,
  importHubWorkloadLibrary,
  registerCurrentBundleAsWorkload,
  renderHubWorkloadLibrary,
  saveHubWorkloadLibrary,
  syncLocalControlPlaneWorkloads,
  syncRemoteWorkloadCatalog,
  lookupLibraryProject,
} = createHubWorkloadPanel({
  appendTextElement,
  downloadHubBlob,
  downloadHubJson,
  elements,
  ensureDefaultWorkloadCatalogUrl,
  ensureRemoteHostTrust,
  formatHubOperatorError,
  formatProjectActionTime,
  hubCopy,
  hubI18n: HUB_I18N,
  hubMessage,
  inferDownloadFilename,
  invokeTauri,
  loadHubWorkloadLibrary,
  localizedWorkloadFamilyFilterLabel,
  localizedWorkloadFilterLabel,
  mergeHubWorkloadLibrary,
  normalizeHubWorkloadEntry,
  normalizeRemoteWorkloadCatalogPayload,
  persistHubWorkloadLibrary,
  projectSummaryFromInspectPayload,
  renderAssistantContext,
  renderEmptyHistoryState,
  renderHubAssistantLocalCards,
  runAction,
  openEditableProject: id => runActionWithOptions("open-workbench", { existingProjectId: id }),
  openInstallerServices: async () => {
    const outcome = await runActionWithOptions("open-installer", { installerView: "services" });
    return outcome.status === "cancelled" ? "cancelled" : outcome.shownView;
  },
  setWorkloadLibraryOutput,
  state,
  validateHubCatalogUrl,
  validateRemoteWorkloadCatalogPayload,
  workloadDomainLabel,
  workloadFamilyLabel,
  workloadIdentity,
  workloadProvenanceLabel,
  workloadSourceBadge,
});

async function invokeGuardedMutation(action, payload = {}) {
  return hubActionRunner.invokeGuardedMutation(action, payload);
}

const {
  clearHotRuntimeLogView,
  copyHotRuntimeLogView,
  currentHotRuntimeLogService,
  currentObserveRuntimeLogService,
  inferHotRuntimeState,
  persistCurrentHotLogSettings,
  persistCurrentObserveRuntimeLogSettings,
  renderHotRuntimeLogServiceLabel,
  stopHotRuntimeLogPolling,
  syncHotRuntimeLogPolling,
  syncObserveRuntimeLogPolling,
} = createHubRuntimeLogController({
  renderRuntimeMetrics: updateRuntimeMetrics,
  hubDynamic,
  copySanitizedRuntimeLogToClipboard,
  elements,
  fallbackPollMs: HUB_HOT_LOG_POLL_MS,
  inferHotRuntimeStateHelper,
  persistHubHotLogSettings,
  persistHubRuntimeLogSettings,
  refreshHotRuntimeLog: (...args) => refreshHotRuntimeLog(...args),
  refreshObserveRuntimeLog: (...args) => refreshObserveRuntimeLog(...args),
  sanitizeRuntimeLogForClipboardHelper,
  setHotRuntimeLogOutput,
  state,
});

const {
  renderRuntimePlane,
  copyObserveRuntimeLogView,
  loadDirectMeshRegressionSnapshot,
  loadEnvironment,
  refreshDesktopStatusOutput,
  refreshHotRuntimeLog,
  refreshHotRuntimeStatus,
  refreshObserveRuntimeLog,
  processControls,
  refreshRuntimeStatus,
} = createHubRuntimePanel({
  renderRuntimeMetrics: updateRuntimeMetrics,
  applyDesktopState,
  currentHotRuntimeLogService,
  currentObserveRuntimeLogService,
  currentOrchestratorBaseUrl,
  elements,
  ensureDefaultWorkloadCatalogUrl,
  formatHubOperatorError,
  hubCopy,
  hubDynamic,
  invokeTauri,
  renderAssistantContext,
  renderHubAssistantLocalCards,
  renderToolsPlatformLabel,
  setDesktopStatusOutput,
  setHotRuntimeLogOutput,
  setHotRuntimeStatusOutput,
  setObserveRuntimeLogOutput,
  setRuntimeStatusOutput,
  state,
  syncHotRuntimeLogPolling,
});

function setProjectBundleOutput(value) {
  elements.projectBundleOutput.textContent = value;
  const details = document.getElementById("bundle-result-details");
  if (details) details.open = true;
}

function setProjectBundlePath(value) {
  if (!elements.projectBundlePath) {
    return;
  }
  elements.projectBundlePath.value = String(value || "");
  elements.projectBundlePath.dispatchEvent(new Event("input", { bubbles: true }));
}

function setAssistantOutput(value) {
  if (elements.assistantOutput) {
    elements.assistantOutput.textContent = value;
  }
}

function setAssistantLocalOutput(value) {
  if (elements.assistantLocalOutput) {
    elements.assistantLocalOutput.textContent = value;
  }
}

function setWorkflowCatalogOutput(value) {
  if (elements.workflowCatalogOutput) {
    elements.workflowCatalogOutput.textContent = value;
  }
}

const {
  fetchWorkflowCatalog,
  renderWorkflowCatalog,
  runWorkflowCatalogSample,
  waitForWorkflowJob,
} = createHubWorkflowPanel({
  appendTextElement,
  applyDesktopState,
  currentOrchestratorBaseUrl,
  currentWorkflowCatalogUrl,
  elements,
  formatHubOperatorError,
  hubMessage,
  localizedWorkflowCatalogLabel,
  renderEmptyHistoryState,
  setOperationOutput,
  setWorkflowCatalogOutput,
  state,
});

hubStreamingRuntime = setupHubStreamingRuntime({
  elements,
  fetchWorkflowCatalog,
  refreshHotRuntimeLog,
  refreshObserveRuntimeLog,
  state,
});

hubActionRunner = createHubActionRunner({
  applyDesktopState: applyActionState,
  actionMessage(action, status) {
    const button = elements.actionButtons.find(item => item.dataset.action === action && item.textContent.trim());
    return `${hubCopy().panels.status[status]} · ${button?.textContent.trim() || action}`;
  },
  clearHotRuntimeLogView,
  clearHubWorkloadLibrary,
  copyHotRuntimeLogView,
  copyObserveRuntimeLogView,
  currentHotRuntimeLogService,
  currentObserveRuntimeLogService,
  directActionRisk: HUB_DIRECT_ACTION_RISK,
  elements,
  exportHubWorkloadLibrary,
  fetchWorkflowCatalog,
  formatHubOperatorError,
  hubDynamic,
  invokeTauri,
  refreshDesktopStatusOutput,
  refreshHotRuntimeLog,
  refreshHotRuntimeStatus,
  refreshObserveRuntimeLog,
  refreshRuntimeStatus,
  registerCurrentBundleAsWorkload,
  runProjectBundleAction,
  setBusy,
  setEventMessage,
  setOperationOutput,
  setProjectBundlePath,
  setProjectBundleOutput,
  setProjectsPage,
  setSection,
  state,
  syncLocalControlPlaneWorkloads,
  syncRemoteWorkloadCatalog,
});

function hubDynamic(key, replacements = {}) {
  return hubMessage(hubCopy().dynamic?.[key] || HUB_I18N.en.dynamic?.[key] || "", replacements);
}

function applyActionState(element, code) {
  applyDesktopState(element, code, { kind: "activity" });
  if (element) {
    element.dataset.actionCode = code;
    const copy = hubCopy();
    element.textContent = code === "idle" ? copy.shell.idle : copy.panels.status[code === "running" ? "busy" : code] || code;
  }
}

function setBusy(isBusy, label = "idle") {
  state.isBusy = isBusy;
  applyActionState(elements.actionState, label);
  elements.actionButtons.forEach((button) => {
    button.disabled = isBusy;
    button.classList.toggle("is-busy", isBusy);
  });
}

async function runAction(action) {
  return hubActionRunner.runAction(action);
}

async function runActionWithOptions(action, options = {}) {
  return hubActionRunner.runActionWithOptions(action, options);
}

function buildHubAppEventsContext() {
  return {
    elements, state, formatHubOperatorError,
    hubCopy, hubDynamic, normalizeDesktopLanguage,
    ensureHubLanguagePack,
    bindHubLibraryControls, bindHubLocalizationPanel, bindHubRecentActionControls,
    loadReviewedHistory, mergeProjectActionHistory, reportHistoryImport, saveDesktopLanguagePreference, saveHubRecents,
    answerWithLocalGuide, executeHubAssistantPlan, requestHubAssistantPlan,
    renderAssistantContext, renderHubAssistantLocalCards, renderHubAssistantPlan,
    setAssistantMode, setAssistantOutput, setAssistantPanelOpen,
    syncAssistantSettingsFromInputs, updateAssistantEndpointPolicy,
    research: { validateAssistantBaseUrl, ensureAssistantHostTrust, assistantHostRequiresTrust,
      rememberHubAssistantAudit, invokeTauri, runActionWithOptions, showStudyHome, hubDynamic },
    clearHubWorkloadLibrary, importHubWorkloadLibrary, renderHubWorkloadLibrary, setWorkloadLibraryOutput,
    fetchWorkflowCatalog, renderWorkflowCatalog,
    refreshDesktopStatusOutput, refreshHotRuntimeLog, refreshObserveRuntimeLog, refreshRuntimeStatus,
    renderHotRuntimeLogServiceLabel, stopHotRuntimeLogPolling,
    persistCurrentHotLogSettings, persistCurrentObserveRuntimeLogSettings,
    syncHotRuntimeLogPolling, syncObserveRuntimeLogPolling,
    renderHubRecents, renderToolsPlatformLabel, rerenderLocalizedHubShell, runAction,
    submitBundleCreation: () => hubBundleCreation.submit(),
    setEventMessage, setOperationOutput, setPanelPage, setProjectBundleOutput, setProjectsPage, setSection,
    toggleHubDensityPanel,
  };
}

function showStudyHome() {
  setSection("projects");
  setProjectsPage("start");
}

const hubBundleCreation = bindHubBundleCreation({
  invokeTauri, runActionWithOptions, setProjectBundlePath,
  routeRevision: () => state.projectRouteRevision,
  showBundleTools: () => setProjectsPage("bundles"),
  showStudyHome,
  showLocalRuntime: (restart) => {
    const section = restart ? "deploy" : "runtimes";
    setSection(section);
    setPanelPage(section, restart ? "modes" : "local");
    const target = restart ? elements.deployActionRestart : elements.heroStartLocal;
    const again = document.getElementById("runtime-first-study");
    if (target && again) {
      target.after(again);
      again.hidden = false;
    }
    target?.focus();
  },
  language: () => state.language, isBusy: () => state.isBusy,
});
const { openModelControl, study } = bindHubAppEvents(buildHubAppEventsContext());
mountShellActionMenus();
watchDesktopLanguagePreference({
  getCurrentLanguage: () => state.language,
  onChange: async (language) => {
    if (elements.languageSelect?.disabled) return;
    const previous = state.language;
    const packResult = await ensureHubLanguagePack(language);
    if (elements.languageSelect?.disabled || previous !== state.language) return;
    state.language = language;
    rerenderLocalizedHubShell();
    const labels = hubCopy().panels.status;
    const missing = packResult.status === "missing";
    setEventMessage(missing ? labels.languageMissing : labels.languageSaved, missing ? "language:missing" : "language:sync");
  },
});
const libraryTasks = bindLibraryTasks(document.getElementById("library-tasks"), () => { state.projectRouteRevision++; });
const guiShell = installShellAutomation({
  surface: "hub",
  pages: elements.navItems.map(item => item.dataset.target),
  page: () => state.activeSection,
  navigate: setSection,
  taskMenu: () => state.activeSection === "projects" && state.projectsPage === "library" ? libraryTasks : null,
  tabs: {
    list: section => section === "projects"
      ? elements.projectsPageButtons.map(button => button.dataset.projectsPage)
      : elements.panelPageButtons.filter(button => button.dataset.panelPageGroup === section).map(button => button.dataset.panelPage),
    current: section => section === "projects" ? state.projectsPage : state.panelPages[section],
    open: (section, tab) => section === "projects" ? setProjectsPage(tab) : setPanelPage(section, tab),
  },
  commands: {
    "runtime/refreshStatus": async () => {
      if (!await refreshRuntimeStatus()) throw new Error("Hub runtime status unavailable");
    },
  },
});
mountShellPalette(guiShell.host, [
  ...elements.navItems.map(button => ({ button, page: button.dataset.target })),
  ...elements.projectsPageButtons.map(button => ({
    button, page: "projects", tab: button.dataset.projectsPage,
    aliases: button.dataset.projectsPage === "library" ? "project library 项目库" : "",
  })),
  ...elements.panelPageButtons.map(button => ({ button, page: button.dataset.panelPageGroup, tab: button.dataset.panelPage })),
], desktopSettings?.show, [
  { button: document.getElementById("model-control-open"), keywords: "model control assistant ai api llm", show: openModelControl },
  { button: document.getElementById("hub-mission-open"), keywords: "study research ai harness lese beam cantilever 自主研究 自动研究 悬臂梁", show: study.open },
]);
const shellVisit = bindShellVisits(() => state.projectRouteRevision, () => state.isBusy);
export function createHubLeselangSessionControls(profile = "tools", modelProfile) {
  if (profile === "processes") {
    if (modelProfile !== undefined) throw Error("Process checks cannot configure a model");
    return processControls(guiShell.host, shellVisit());
  }
  if (profile === "workflows" || profile === "browse") {
    if (modelProfile !== undefined) throw Error("Library navigation cannot configure a model");
    return createLeselangLibraryTask(guiShell, profile, shellVisit());
  }
  if (profile === "study-read") {
    if (modelProfile !== undefined) throw Error("Study observation cannot configure a model");
    const { study_view, study_progress, open_study } = createLeselangStudyControls(guiShell.host, study.controls());
    // A resumed observer can run the same source, but gets no mutation handler.
    return { study_view, study_progress, open_study: { read: () => ({ ...open_study.read(), enabled: false }) } };
  }
  if (profile === "study") return createLeselangStudyControls(guiShell.host, study.controls(modelProfile));
  if (modelProfile !== undefined) throw Error("Navigation cannot configure a model");
  return createLeselangHubControls(guiShell, profile, shellVisit());
}
export function createHubLeselangProjectLookup(projectId) {
  return createLeselangLibraryLookup(guiShell.host, projectId, lookupLibraryProject);
}
mountGuiCommandPanel(document.querySelector("[data-gui-command-panel]"), guiShell.host);
window.__kyuubikiHubAppReadyAt = Date.now();
setEventMessage(hubCopy().panels.status.ready, "app:ready");
void reportPackagedBootReady();

void runHubStartupPhases({
  applyAssistantSettings, applyBrand, elements, enhanceHubAccessibility,
  ensureHubLanguagePack, fetchWorkflowCatalog, loadDesktopLanguagePreference, loadDirectMeshRegressionSnapshot,
  loadEnvironment, loadHubDensitySettings, loadHubHotLogSettings, loadHubRuntimeLogSettings,
  loadRegressionGateReport, refreshDesktopStatusOutput, refreshHotRuntimeStatus,
  refreshRuntimeStatus, renderAssistantPanel, renderHotRuntimeLogServiceLabel,
  renderHubDensityToggles, renderHubRecents, renderPanelPages, rerenderLocalizedHubShell,
  announceReady: () => setEventMessage(hubCopy().panels.status.ready, "startup:ready"),
  setBusy, setSection, state, syncDesktopStates,
});
