import { installShellAutomation } from "./shared/gui-automation.js";
import { mountShellPalette } from "./shared/command-palette.js";
import { mountShellActionMenus } from "./shared/action-menu.js";
import { desktopSettings } from "./shared/desktop-preferences.js";
import { mountEditorPreferences } from "./shared/editor-preferences.js";
import {
  applyDesktopState,
  invokeTauri,
  loadDesktopBrand,
  loadDesktopLanguagePreference,
  normalizeDesktopLanguage,
  reportPackagedBootReady,
  saveDesktopLanguagePreference,
  setText,
  syncDesktopStates,
  watchDesktopLanguagePreference,
} from "./shared/tauri-bridge.js";
import { normalizeDesktopPlatform, productDisplayVersion } from "./shared/platform.js";
import { createRuntimeStatusView, formatRuntimeStatusReport } from "./shared/runtime-status-summary.js";
import { assistantRuntimeCopy } from "./shared/runtime-status-copy.js";
import { loadDesktopLanguagePack } from "./shared/language-pack-loader.js";
import { installWorkbenchPanelLayoutHost } from "./shared/workbench-panel-layout-bridge.js";
import { installStoreAccountHost } from "./shared/store-account-bridge.js";
import { installStoreIdentityHost } from "./shared/store-identity-bridge.js";
import { installStoreDownloadHost } from "./shared/store-download-bridge.js";
import { installWorkbenchCheckpointHost } from "./shared/checkpoint-recovery-bridge.js";
import { installDirectExecutionJournalHost } from "./shared/direct-execution-journal-bridge.js";
import { installProjectHandoff } from "./project-handoff.js";
import { bindFirstResearch } from "./first-research.js";

const shellCopy = {
  en: {
    language: "Language",
    shellPages: { control: "Control", workbench: "Workbench" },
    runtime: "Runtime",
    runtimeConsole: "Runtime Console",
    viewerControls: "Viewer controls",
    status: "Status",
    logs: "Logs",
    startLocal: "Start local",
    restartLocal: "Restart local",
    refresh: "Refresh",
    stop: "Stop",
    refreshLog: "Refresh log",
    reloadFrame: "Reload frame",
    loadLocalUi: "Load local UI",
    openWorkbenchPage: "Open Workbench page",
    embeddedWorkbench: "Embedded workbench",
    back: "Back",
    mode: "Mode",
  },
  zh: {
    language: "语言",
    shellPages: { control: "控制", workbench: "分析" },
    runtime: "运行时",
    runtimeConsole: "运行控制台",
    viewerControls: "视图控制",
    status: "状态",
    logs: "日志",
    startLocal: "启动本地",
    restartLocal: "重启本地",
    refresh: "刷新",
    stop: "停止",
    refreshLog: "刷新日志",
    reloadFrame: "重载界面",
    loadLocalUi: "载入本地界面",
    openWorkbenchPage: "打开分析页",
    embeddedWorkbench: "内嵌 Workbench",
    back: "返回",
    mode: "部署模式",
  },
  ja: {
    language: "言語",
    shellPages: { control: "コントロール", workbench: "解析" },
    runtime: "ランタイム",
    runtimeConsole: "ランタイムコンソール",
    viewerControls: "ビュー制御",
    status: "状態",
    logs: "ログ",
    startLocal: "ローカル起動",
    restartLocal: "ローカル再起動",
    refresh: "更新",
    stop: "停止",
    refreshLog: "ログ更新",
    reloadFrame: "画面再読み込み",
    loadLocalUi: "ローカル UI を開く",
    openWorkbenchPage: "解析ページを開く",
    embeddedWorkbench: "埋め込み Workbench",
    back: "戻る",
    mode: "モード",
  },
  es: {
    language: "Idioma",
    shellPages: { control: "Control", workbench: "Análisis" },
    runtime: "Runtime",
    runtimeConsole: "Consola de runtime",
    viewerControls: "Controles de vista",
    status: "Estado",
    logs: "Registros",
    startLocal: "Iniciar local",
    restartLocal: "Reiniciar local",
    refresh: "Actualizar",
    stop: "Detener",
    refreshLog: "Actualizar registro",
    reloadFrame: "Recargar interfaz",
    loadLocalUi: "Abrir UI local",
    openWorkbenchPage: "Abrir análisis",
    embeddedWorkbench: "Workbench incrustado",
    back: "Volver",
    mode: "Modo",
  },
};

const workbenchShellLanguageOptions = [
  ["en", "English"],
  ["zh", "中文（简体）"],
  ["ja", "日本語"],
  ["es", "Español"],
  ["ar", "العربية · Arabic"],
  ["bn", "বাংলা · Bengali"],
  ["cs", "Čeština · Czech"],
  ["da", "Dansk · Danish"],
  ["de", "Deutsch · German"],
  ["el", "Ελληνικά · Greek"],
  ["fa", "فارسی · Persian"],
  ["fi", "Suomi · Finnish"],
  ["fr", "Français · French"],
  ["he", "עברית · Hebrew"],
  ["hi", "हिन्दी · Hindi"],
  ["id", "Bahasa Indonesia"],
  ["it", "Italiano · Italian"],
  ["ko", "한국어 · Korean"],
  ["ms", "Bahasa Melayu"],
  ["nl", "Nederlands · Dutch"],
  ["no", "Norsk · Norwegian"],
  ["pl", "Polski · Polish"],
  ["pt-BR", "Português (Brasil)"],
  ["ro", "Română · Romanian"],
  ["ru", "Русский · Russian"],
  ["sv", "Svenska · Swedish"],
  ["sw", "Kiswahili · Swahili"],
  ["ta", "தமிழ் · Tamil"],
  ["th", "ไทย · Thai"],
  ["tr", "Türkçe · Turkish"],
  ["uk", "Українська · Ukrainian"],
  ["ur", "اردو · Urdu"],
  ["vi", "Tiếng Việt"],
  ["zh-TW", "繁體中文 · Traditional Chinese"],
];

const state = {
  workbenchUrl: "http://127.0.0.1:3000",
  orchestratorUrl: "http://127.0.0.1:4000",
  shellPage: "workbench",
  consoleTab: "status",
  logService: "frontend",
  releaseVersion: "",
  releaseCodename: "",
  language: "en",
};

const lazyShellCopy = {};

function translatedString(overrides, key, fallback) {
  return typeof overrides?.[key] === "string" ? overrides[key] : fallback;
}

function shellCopyFromLanguagePack(pack) {
  const base = shellCopy.en;
  const overrides = pack?.overrides || {};
  const sections = overrides.sections || {};
  return {
    ...base,
    language: translatedString(overrides, "language", base.language),
    shellPages: {
      control: translatedString(overrides, "controls", base.shellPages.control),
      workbench: translatedString(sections, "study", base.shellPages.workbench),
    },
    runtime: translatedString(overrides, "runtime", base.runtime),
    mode: translatedString(overrides, "mode", base.mode),
    runtimeConsole: `${translatedString(overrides, "runtime", base.runtime)} · ${translatedString(overrides, "status", base.status)}`,
    viewerControls: translatedString(overrides, "controls", base.viewerControls),
    status: translatedString(overrides, "status", base.status),
    refresh: translatedString(overrides, "refresh", base.refresh),
    loadLocalUi: translatedString(overrides, "load", base.loadLocalUi),
  };
}

async function ensureShellLanguage(language) {
  if (shellCopy[language] || lazyShellCopy[language]) return;
  const result = await loadDesktopLanguagePack("workbench", language);
  if (result.status === "loaded" && result.pack) {
    lazyShellCopy[language] = shellCopyFromLanguagePack(result.pack);
  }
}

const elements = {
  shellRoot: document.getElementById("shell-root"),
  workbenchUrl: document.getElementById("workbench-url"),
  orchestratorUrl: document.getElementById("orchestrator-url"),
  deploymentMode: document.getElementById("deployment-mode"),
  statusPlane: document.getElementById("status-plane"),
  statusOutput: document.getElementById("status-output"),
  logsPanel: document.getElementById("logs-panel"),
  logOutput: document.getElementById("log-output"),
  frame: document.getElementById("workbench-frame"),
  viewerCaption: document.getElementById("viewer-caption"),
  languageLabel: document.getElementById("shell-language-label"),
  languageSelect: document.getElementById("shell-language-select"),
  shellTabs: Array.from(document.querySelectorAll("[data-shell-page]")),
  shellTargets: Array.from(document.querySelectorAll("[data-shell-target]")),
  shellPanes: Array.from(document.querySelectorAll("[data-shell-pane]")),
};

const services = createRuntimeStatusView(elements.statusPlane);

function shellText() {
  const normalized = normalizeDesktopLanguage(state.language);
  if (shellCopy[normalized] || lazyShellCopy[normalized]) return shellCopy[normalized] || lazyShellCopy[normalized];
  if (normalized.toLowerCase().startsWith("zh")) return shellCopy.zh;
  if (normalized.toLowerCase().startsWith("es")) return shellCopy.es;
  return shellCopy.en;
}

function populateWorkbenchShellLanguageSelect(select, language) {
  const normalized = normalizeDesktopLanguage(language);
  const seen = new Set();
  const options = workbenchShellLanguageOptions.filter(([value]) => {
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });

  if (!seen.has(normalized)) {
    options.push([normalized, normalized]);
  }

  select.replaceChildren(
    ...options.map(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      return option;
    }),
  );
  select.value = normalized;
}

const study = bindFirstResearch(invokeTauri, {
  labels: shellText,
  showControl(action) {
    setShellPage("control");
    state.consoleTab = "status";
    renderConsoleTabs();
    const button = action === "restart-local"
      ? document.querySelector('.panel--console [data-action="restart-local"]')
      : document.querySelector('.panel--console [data-action="start-local"]');
    button?.focus();
  },
});

function labelShortcut(selector, chord) {
  document.querySelectorAll(selector).forEach(button => {
    button.setAttribute("aria-keyshortcuts", `Control+${chord} Meta+${chord}`);
    button.title = `${button.textContent.trim()} (Ctrl/⌘+${chord})`;
  });
}

function renderLanguage() {
  const t = shellText();
  services.localize(state.language);
  document.documentElement.lang = state.language;
  study.translate(state.language);
  if (elements.languageLabel) elements.languageLabel.textContent = t.language;
  if (elements.languageSelect) populateWorkbenchShellLanguageSelect(elements.languageSelect, state.language);

  document.querySelector('[data-shell-page="control"]')?.replaceChildren(t.shellPages.control);
  document.querySelector('[data-shell-page="workbench"]')?.replaceChildren(t.shellPages.workbench);
  document.querySelector(".panel--runtime .panel__title")?.replaceChildren(t.runtime);
  document.querySelector(".panel--console .panel__title")?.replaceChildren(t.runtimeConsole);
  document.querySelector(".panel--controls .panel__title")?.replaceChildren(t.viewerControls);
  document.querySelector('[data-console-tab="status"]')?.replaceChildren(t.status);
  document.querySelector('[data-console-tab="logs"]')?.replaceChildren(t.logs);
  document.querySelector('.panel--console [data-action="start-local"]')?.replaceChildren(t.startLocal);
  document.querySelector('.panel--console [data-action="restart-local"]')?.replaceChildren(t.restartLocal);
  document.querySelector('.panel--console [data-action="refresh"]')?.replaceChildren(t.refresh);
  document.querySelector('.panel--console [data-action="stop"]')?.replaceChildren(t.stop);
  document.querySelector('[data-action="refresh-log"]')?.replaceChildren(t.refreshLog);
  document.querySelectorAll('[data-action="reload-frame"]').forEach((button) => button.replaceChildren(t.reloadFrame));
  document.querySelector('.panel--controls [data-action="open-local"]')?.replaceChildren(t.loadLocalUi);
  setText("workflow-step-enter", t.openWorkbenchPage);
  setText("deployment-mode-label", t.mode);
  document.querySelector(".viewer__headline strong")?.replaceChildren(t.embeddedWorkbench);
  document.querySelector(".viewer__back-button")?.replaceChildren(t.back);
  labelShortcut('[data-action="reload-frame"]', "R");
  labelShortcut('[data-console-tab="status"]', "1");
  labelShortcut('[data-console-tab="logs"]', "2");
  labelShortcut('[data-action="refresh-log"]', "L");
  labelShortcut('[data-action="restart-local"]', "Shift+R");
  labelShortcut('#workflow-step-enter, [data-shell-page="workbench"]', "3");
}

function postLanguageToWorkbench() {
  elements.frame.contentWindow?.postMessage(
    {
      type: "kyuubiki:set-language",
      language: state.language,
    },
    "*",
  );
}

function renderShellPages() {
  for (const button of elements.shellTabs) {
    const active = button.dataset.shellPage === state.shellPage;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }

  for (const pane of elements.shellPanes) {
    pane.classList.toggle("hidden", pane.dataset.shellPane !== state.shellPage);
  }

  elements.shellRoot?.classList.toggle("shell-shell--workbench", state.shellPage === "workbench");
}

let navigation = new AbortController();
let viewerOpener = null;
function supersedeHandoff() {
  navigation.abort();
  navigation = new AbortController();
}

function showShellPage(page) {
  state.shellPage = page === "workbench" ? "workbench" : "control";
  renderShellPages();
}
function setShellPage(page, opener = null) {
  // Returning to the same page is still a newer explicit intent.
  supersedeHandoff();
  viewerOpener = page === "workbench" ? opener : null;
  showShellPage(page);
}

function renderConsoleTabs() {
  for (const button of document.querySelectorAll("[data-console-tab]")) {
    button.classList.toggle("is-active", button.dataset.consoleTab === state.consoleTab);
  }

  const showLogs = state.consoleTab === "logs";
  elements.statusOutput.classList.toggle("is-hidden", showLogs);
  elements.logsPanel.classList.toggle("is-hidden", !showLogs);
}

function renderLogServiceTabs() {
  for (const button of document.querySelectorAll("[data-log-service]")) {
    button.classList.toggle("is-active", button.dataset.logService === state.logService);
  }
}

async function loadEnvironment() {
  const environment = await invokeTauri("workbench_environment");
  state.workbenchUrl = environment.workbench_url;
  state.orchestratorUrl = environment.orchestrator_url;
  elements.workbenchUrl.textContent = environment.workbench_url;
  elements.orchestratorUrl.textContent = environment.orchestrator_url;
  applyDesktopState(elements.deploymentMode, environment.deployment_mode, { kind: "activity" });
  if (elements.shellRoot) {
    elements.shellRoot.dataset.hostPlatform = normalizeDesktopPlatform(environment.host_platform);
  }
}

function loadWorkbenchFrame() {
  supersedeHandoff();
  const nextUrl = new URL(state.workbenchUrl);
  nextUrl.searchParams.set("desktopLanguage", state.language);
  nextUrl.searchParams.set("desktopLayout", "1");
  elements.frame.src = nextUrl.toString();
  elements.viewerCaption.textContent = state.workbenchUrl;
}

function isShortcutModifier(event) {
  return event.metaKey || event.ctrlKey;
}

function releaseLabel() {
  const releaseTag = [state.releaseCodename, state.releaseVersion].filter(Boolean).join(" ");
  return releaseTag ? `Kyuubiki Workbench · ${releaseTag}` : "Kyuubiki Workbench";
}

function formatStatusReport(rendered, summary, meshRuntime) {
  // The shared formatter accepts summaries, not exceptions or a plain rendered string.
  if (!summary) return [releaseLabel(), rendered].filter(Boolean).join("\n");
  return formatRuntimeStatusReport({
    title: releaseLabel(),
    rendered,
    summary,
  }, meshRuntime);
}

async function fetchMeshRuntimeHealth(orchestratorBaseUrl) {
  const baseUrl = String(orchestratorBaseUrl || "").trim().replace(/\/+$/u, "");
  if (!baseUrl) return null;

  const response = await fetch(`${baseUrl}/api/health`);
  if (!response.ok) {
    throw new Error(`mesh runtime health request failed with ${response.status}`);
  }

  return response.json();
}

function invokeGuardedMutation(action, payload = {}) {
  return invokeTauri("guarded_mutation_action", {
    payload: {
      action,
      ...payload,
    },
  });
}

let pendingStatus = null;
async function refreshStatus() {
  const request = {};
  pendingStatus = request;
  try {
    const payload = await invokeTauri("service_status");
    if (request !== pendingStatus) return "cancelled";
    if (typeof payload?.summary?.frontend_status !== "string" ||
        typeof payload.summary.orchestrator_status !== "string" || !Array.isArray(payload.summary.agents)) {
      throw new Error(`${assistantRuntimeCopy(state.language).unavailable} · ${shellText().refresh}`);
    }
    const meshRuntime = await fetchMeshRuntimeHealth(state.orchestratorUrl).catch(() => null);
    if (request !== pendingStatus) return "cancelled";
    services.show(payload.summary, meshRuntime);
    elements.statusOutput.textContent = formatStatusReport(payload.rendered, payload.summary, meshRuntime);
    return "completed";
  } catch (error) {
    if (request !== pendingStatus) return "cancelled";
    services.show(null);
    elements.statusOutput.textContent = formatStatusReport(String(error));
    return "failed";
  } finally {
    if (request === pendingStatus) pendingStatus = null;
  }
}

let pendingLog = null;
async function refreshLog() {
  const request = {};
  pendingLog = request;
  const service = state.logService;
  try {
    const payload = await invokeTauri("read_runtime_log", { payload: { service } });
    if (request !== pendingLog) return "cancelled";
    if (payload?.service !== service || typeof payload.rendered !== "string") {
      throw new Error(`${service} · ${assistantRuntimeCopy(state.language).unavailable} · ${shellText().refresh}`);
    }
    elements.logOutput.textContent = payload.rendered || `${service} log is empty.`;
    return "completed";
  } catch (error) {
    if (request !== pendingLog) return "cancelled";
    elements.logOutput.textContent = String(error);
    return "failed";
  } finally {
    if (request === pendingLog) pendingLog = null;
  }
}

let actionRevision = 0;
async function runAction(action) {
  const revision = ++actionRevision;
  window.__kyuubikiWorkbenchLastAction = action;
  window.__kyuubikiWorkbenchActionStartedAt = Date.now();
  window.__kyuubikiWorkbenchActionStatus = "running";
  let outcome = "completed";
  try {
    switch (action) {
      case "refresh":
      case "open-local":
        if (action === "open-local") loadWorkbenchFrame();
        outcome = await refreshStatus();
        if (revision !== actionRevision) return false;
        if (outcome === "completed" && state.consoleTab === "logs") outcome = await refreshLog();
        break;
      case "reload-frame":
        loadWorkbenchFrame();
        break;
      case "refresh-log":
        outcome = await refreshLog();
        break;
      case "stop":
      case "start-local":
      case "restart-local": {
        if (action === "stop") await invokeGuardedMutation("service_stop");
        else if (action === "start-local") await invokeGuardedMutation("service_start", { mode: "local" });
        else await invokeGuardedMutation("service_restart", { mode: "local" });
        // Changing the viewed service supersedes a read, not an acknowledged command.
        if (await refreshStatus() === "failed") {
          outcome = "failed";
          break;
        }
        if (action !== "stop") loadWorkbenchFrame();
        if (state.consoleTab === "logs" && await refreshLog() === "failed") outcome = "failed";
        break;
      }
      default:
        elements.statusOutput.textContent = `No Workbench action handler is registered for: ${action}`;
        outcome = "missing";
    }
  } catch (error) {
    if (revision !== actionRevision) return false;
    elements.statusOutput.textContent = String(error);
    outcome = "failed";
  }
  if (revision !== actionRevision) return false;
  window.__kyuubikiWorkbenchActionSettledAt = Date.now();
  window.__kyuubikiWorkbenchActionStatus = outcome;
  if (outcome !== "completed") return false;
  window.__kyuubikiWorkbenchActionCompletedAt = window.__kyuubikiWorkbenchActionSettledAt;
  window.__kyuubikiWorkbenchLastCompletedAction = action;
  return true;
}

document.addEventListener("click", (event) => {
  const button = event.target?.closest?.("[data-action]");
  if (!button) return;
  void runAction(button.dataset.action);
});

document.addEventListener("click", async (event) => {
  const button = event.target?.closest?.("[data-console-tab]");
  if (!button) return;
    state.consoleTab = button.dataset.consoleTab;
    renderConsoleTabs();
    if (state.consoleTab === "logs") {
      await refreshLog();
    }
});

document.addEventListener("click", async (event) => {
  const button = event.target?.closest?.("[data-log-service]");
  if (!button) return;
  if (state.logService !== button.dataset.logService) elements.logOutput.textContent = "";
  state.logService = button.dataset.logService;
  renderLogServiceTabs();
  await refreshLog();
});

const shellGui = installShellAutomation({
  surface: "workbench-shell",
  pages: Array.from(elements.shellTabs, button => button.dataset.shellPage),
  page: () => state.shellPage,
  navigate: setShellPage,
});
mountShellActionMenus();
mountShellPalette(shellGui.host, elements.shellTabs.map(button => ({ button, page: button.dataset.shellPage })), desktopSettings?.show);
for (const button of elements.shellTabs) {
  button.addEventListener("click", () => {
    setShellPage(button.dataset.shellPage, button);
  });
}

for (const button of elements.shellTargets) {
  button.addEventListener("click", () => {
    const returning = button.classList.contains("viewer__back-button");
    const returnTo = viewerOpener || elements.shellTabs.find(tab => tab.dataset.shellPage === "control");
    setShellPage(button.dataset.shellTarget, button);
    if (returning) returnTo?.focus();
  });
}

elements.languageSelect?.addEventListener("change", async (event) => {
  const nextLanguage = normalizeDesktopLanguage(event.target.value);
  state.language = await saveDesktopLanguagePreference(nextLanguage);
  await ensureShellLanguage(state.language);
  renderLanguage();
  postLanguageToWorkbench();
});

watchDesktopLanguagePreference({
  getCurrentLanguage: () => state.language,
  onChange: async (language) => {
    state.language = language;
    await ensureShellLanguage(state.language);
    renderLanguage();
    postLanguageToWorkbench();
  },
});

desktopSettings?.bindFields((section, show) => mountEditorPreferences(elements.frame, section, show));
installWorkbenchPanelLayoutHost(elements.frame, invokeTauri);
installStoreAccountHost(elements.frame, invokeTauri);
installStoreIdentityHost(elements.frame, invokeTauri);
installStoreDownloadHost(elements.frame, invokeTauri);
installWorkbenchCheckpointHost(elements.frame, invokeTauri);
installDirectExecutionJournalHost(elements.frame, invokeTauri);

window.addEventListener("message", async (event) => {
  if (event.source !== elements.frame.contentWindow) return;
  if (event.data?.type !== "kyuubiki:language-changed") return;
  const nextLanguage = normalizeDesktopLanguage(event.data.language);
  if (nextLanguage === state.language) return;
  state.language = await saveDesktopLanguagePreference(nextLanguage);
  await ensureShellLanguage(state.language);
  renderLanguage();
});

window.addEventListener("keydown", async (event) => {
  if (event.defaultPrevented || !isShortcutModifier(event)) return;
  const key = event.key.toLowerCase();
  if (document.querySelector("dialog[open]")) {
    if (key === "r") event.preventDefault();
    return;
  }

  if (key === "r" && event.shiftKey) {
    event.preventDefault();
    await runAction("restart-local");
    return;
  }

  if (key === "r") {
    event.preventDefault();
    await runAction("reload-frame");
    return;
  }

  if (key === "1") {
    event.preventDefault();
    state.consoleTab = "status";
    renderConsoleTabs();
    await refreshStatus();
    return;
  }

  if (key === "2") {
    event.preventDefault();
    state.consoleTab = "logs";
    renderConsoleTabs();
    await refreshLog();
    return;
  }

  if (key === "l") {
    event.preventDefault();
    state.consoleTab = "logs";
    renderConsoleTabs();
    await refreshLog();
    return;
  }

  if (key === "3") {
    event.preventDefault();
    setShellPage("workbench");
  }
});

async function boot() {
  void reportPackagedBootReady();
  const brand = await loadDesktopBrand();
  state.language = await loadDesktopLanguagePreference();
  await ensureShellLanguage(state.language);
  if (brand) {
    const releaseVersion = productDisplayVersion(brand);
    const releaseCodename = String(brand.releaseCodename || "").trim();
    const releaseTag = [releaseCodename, releaseVersion].filter(Boolean).join(" ");
    if (brand.applicationName) {
      state.releaseVersion = releaseVersion;
      state.releaseCodename = releaseCodename;
      document.title = releaseTag ? `${brand.applicationName} · ${releaseTag}` : brand.applicationName;
      setText("brand-workbench-name", brand.workbenchShortName || "Workbench");
    }

    if (releaseTag) {
      setText("brand-workbench-version", releaseTag);
    }

    setText("brand-workbench-description", brand.workbenchShellDescription);
    setText("brand-workbench-focus", brand.shellFocusLabel);
  }

  await loadEnvironment();
  renderLanguage();
  loadWorkbenchFrame();
  const checkHandoff = installProjectHandoff(elements.frame, invokeTauri, id => {
    if (state.shellPage !== "workbench") viewerOpener = null;
    showShellPage("workbench");
    elements.viewerCaption.textContent = `Hub → ${id}`;
  }, undefined, () => navigation.signal, study.open);
  const check = () => {
    void checkHandoff(document.getElementById("first-study").open)
      .catch(error => console.warn("Project handoff:", String(error)));
  };
  window.addEventListener("focus", check);
  check();
  elements.frame.addEventListener("load", () => {
    postLanguageToWorkbench();
  });
  syncDesktopStates();
  renderShellPages();
  renderConsoleTabs();
  renderLogServiceTabs();
  await refreshStatus();
  window.setInterval(async () => {
    if (document.visibilityState === "hidden") {
      return;
    }
    check();
    // Only a user request may supersede an in-flight console read.
    if (!pendingStatus) await refreshStatus();
    if (state.consoleTab === "logs" && !pendingLog) {
      await refreshLog();
    }
  }, 5000);
}

boot().catch((error) => {
  elements.statusOutput.textContent = formatStatusReport(String(error));
});
