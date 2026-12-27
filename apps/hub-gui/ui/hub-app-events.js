import { countHubUiPerf } from "./hub-ui-performance.js";
import { bindModelControl } from "./hub-model-control.js";
import { assistantRuntimeCopy } from "./hub-assistant-runtime-copy.js";
import { localServices } from "./hub-runtime-snapshot.js";

export function bindHubAppEvents({
  answerWithLocalGuide,
  bindHubLibraryControls,
  bindHubLocalizationPanel,
  bindHubRecentActionControls,
  clearHubWorkloadLibrary,
  elements,
  executeHubAssistantPlan,
  fetchWorkflowCatalog,
  formatHubOperatorError,
  hubCopy,
  hubDynamic,
  ensureHubLanguagePack,
  importHubWorkloadLibrary,
  loadHubRecents,
  localizedWorkflowCatalogLabel,
  mergeProjectActionHistory,
  normalizeDesktopLanguage,
  persistCurrentHotLogSettings,
  persistCurrentObserveRuntimeLogSettings,
  refreshDesktopStatusOutput,
  refreshHotRuntimeLog,
  refreshObserveRuntimeLog,
  refreshRuntimeStatus,
  renderAssistantContext,
  renderHubAssistantLocalCards,
  renderHubAssistantPlan,
  renderHubRecents,
  renderHubWorkloadLibrary,
  renderHotRuntimeLogServiceLabel,
  renderToolsPlatformLabel,
  renderWorkflowCatalog,
  requestHubAssistantPlan,
  rerenderLocalizedHubShell,
  runAction,
  submitBundleCreation,
  saveDesktopLanguagePreference,
  saveHubRecents,
  setSection,
  setAssistantMode,
  setAssistantOutput,
  setAssistantPanelOpen,
  setEventMessage,
  setOperationOutput,
  setPanelPage,
  setProjectBundleOutput,
  setProjectsPage,
  setWorkflowCatalogOutput,
  setWorkloadLibraryOutput,
  state,
  stopHotRuntimeLogPolling,
  syncAssistantSettingsFromInputs,
  research,
  syncHotRuntimeLogPolling,
  syncObserveRuntimeLogPolling,
  toggleHubDensityPanel,
  updateAssistantEndpointPolicy,
}) {
  const scheduleFrame = (callback) => {
    let frame = 0;
    return () => {
      if (frame) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        callback();
        countHubUiPerf("assistant-context-renders");
      });
    };
  };
  const scheduleAssistantContextRender = scheduleFrame(() => {
    renderAssistantContext();
    renderHubAssistantLocalCards();
  });
  function announcePage(message) {
    if (!state.isBusy) setEventMessage?.(message, "target:page");
  }

  function openSection(section) {
    setSection(section);
    announcePage(hubCopy().sections[section]?.title || section);
  }

  // WebKit can terminate bubbling for controls inside streamed chunks. Claim
  // core actions during capture, before optional panel bindings or target code.
  document.addEventListener(
    "click",
    async (event) => {
      const button = event.target?.closest?.("[data-action]");
      if (!button || button.disabled) {
        return;
      }
      const action = button.dataset.action;
      window.__kyuubikiHubDomClickAt = Date.now();
      window.__kyuubikiHubClaimedAction = action;

      if (button.dataset.bundleCreateSubmit === "true") {
        event.preventDefault();
        await submitBundleCreation();
        return;
      }
      await runAction(action);
    },
    true,
  );

  function followProjectsShortcut(button, destination) {
    setProjectsPage(destination);
    announcePage(hubDynamic("openedHomeTarget", { page: hubCopy().home.tabs[destination] || destination }));
    if (elements.assistantPanel?.contains(button)) setAssistantPanelOpen(false);
    elements.projectsPageButtons.find(tab => tab.dataset.projectsPage === destination)?.focus();
  }

  document.addEventListener("click", async (event) => {
    const button = event.target?.closest?.("[data-mainline-action]");
    if (!button) {
      return;
    }

    const action = button.dataset.mainlineAction;

    if (action === "runtimes") {
      openSection("runtimes");
      return;
    }
    if (action === "library" || action === "bundles" || action === "guides") {
      followProjectsShortcut(button, action);
      return;
    }
    if (action === "open-workbench") {
      await runAction("open-workbench");
    }
  });

  elements.navItems.forEach((item) => {
    item.addEventListener("click", () => openSection(item.dataset.target));
  });
  
  elements.projectsPageButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const page = button.dataset.projectsPage || "start";
      setProjectsPage(page);
      announcePage(hubDynamic("focusedHomePage", { page: hubCopy().home.tabs[page] || page }));
    });
  });
  
  elements.projectsTargetButtons.forEach((button) => {
    button.addEventListener("click", () => {
      followProjectsShortcut(button, button.dataset.projectsTarget || "start");
    });
  });
  
  elements.panelPageButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const group = button.dataset.panelPageGroup || "";
      const page = button.dataset.panelPage || "";
      setPanelPage(group, page);
      announcePage(hubDynamic("focusedPanelPage", {
        page: button.textContent.trim(), group: hubCopy().nav[group] || group,
      }));
    });
  });
  
  elements.assistantFab?.addEventListener("click", () => {
    setAssistantPanelOpen(!state.assistantOpen);
    if (state.assistantOpen && state.assistantMode === "llm") controls.resumeModelConnection();
    announcePage(state.assistantOpen ? hubDynamic("assistantPanelOpened") : hubDynamic("assistantPanelClosed"));
  });
  
  elements.assistantClose?.addEventListener("click", () => {
    setAssistantPanelOpen(false);
    announcePage(hubDynamic("assistantPanelClosed"));
  });
  
  elements.assistantPanel?.addEventListener("click", (event) => {
    if (event.target !== elements.assistantPanel) {
      return;
    }
    setAssistantPanelOpen(false);
    announcePage(hubDynamic("assistantPanelClosed"));
  });
  
  elements.assistantLocalAsk?.addEventListener("click", () => {
    answerWithLocalGuide();
  });
  
  elements.assistantLocalPrompt?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }
    event.preventDefault();
    answerWithLocalGuide();
  });
  
  elements.sectionJumpButtons.forEach((button) => {
    button.addEventListener("click", () => {
      openSection(button.dataset.targetSection);
    });
  });
  
  elements.assistantModeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setAssistantMode(button.dataset.assistantMode || "local");
      if (state.assistantOpen && state.assistantMode === "llm") controls.resumeModelConnection();
    });
  });
  
  elements.assistantModelPreset?.addEventListener("change", () => {
    elements.assistantApiKey.value = "";
    elements.assistantBaseUrl.placeholder = elements.assistantModelPreset.value === "ollama"
      ? "http://127.0.0.1:11434" : "https://model.example/v1";
    syncAssistantSettingsFromInputs();
  });
  
  elements.assistantBaseUrl?.addEventListener("change", () => {
    syncAssistantSettingsFromInputs();
    updateAssistantEndpointPolicy();
  });
  elements.assistantBaseUrl?.addEventListener("input", () => {
    elements.assistantApiKey.value = ""; state.assistantApiKey = ""; updateAssistantEndpointPolicy();
  });
  elements.assistantApiKey?.addEventListener("change", syncAssistantSettingsFromInputs);
  elements.assistantModelName?.addEventListener("change", syncAssistantSettingsFromInputs);
  elements.runtimeRefreshButtons.forEach((button) => {
    button.addEventListener("click", async () => {
      const target = button.dataset.runtimeRefresh;
      for (const item of elements.runtimeRefreshButtons) item.disabled = true;
      button.setAttribute("aria-busy", "true");
      try {
        const localRead = await refreshRuntimeStatus();
        const plane = state.controlPlaneMetrics;
        const valid = target === "local" ? localRead
          : target === "registry" ? Boolean(plane?.counts)
          : ["healthy", "watch", "critical"].includes(plane?.watchdog);
        const copy = hubCopy().panels;
        const title = target === "local" ? copy.runtimes.local.title
          : target === "registry" ? copy.runtimes.targets.title : copy.observe.health.title;
        if (target === "local" && valid && localServices(state.assistantRuntimeReport).status === "unknown") {
          setEventMessage?.(`${title} · ${assistantRuntimeCopy(state.language).unknown}`, "runtime:incomplete");
        } else {
          setEventMessage?.(`${title} · ${valid ? copy.status.completed : copy.status.failed}`,
            valid ? "runtime:refreshed" : "runtime:unavailable");
        }
      } catch {
        setEventMessage?.(hubCopy().panels.status.failed, "runtime:unavailable");
      } finally {
        for (const item of elements.runtimeRefreshButtons) item.disabled = false;
        button.removeAttribute("aria-busy");
      }
    });
  });
  elements.releasePlatform?.addEventListener("change", () => {
    renderToolsPlatformLabel();
    void refreshDesktopStatusOutput();
  });
  elements.hotRuntimeLogService?.addEventListener("change", () => {
    persistCurrentHotLogSettings();
    renderHotRuntimeLogServiceLabel();
    void refreshHotRuntimeLog();
  });
  elements.hotRuntimeLogAuto?.addEventListener("change", () => {
    persistCurrentHotLogSettings();
    syncHotRuntimeLogPolling();
  });
  elements.hotRuntimeLogInterval?.addEventListener("change", () => {
    persistCurrentHotLogSettings();
    stopHotRuntimeLogPolling();
    syncHotRuntimeLogPolling();
  });
  elements.observeRuntimeLogService?.addEventListener("change", () => {
    persistCurrentObserveRuntimeLogSettings();
    void refreshObserveRuntimeLog();
  });
  elements.observeRuntimeLogAuto?.addEventListener("change", () => {
    persistCurrentObserveRuntimeLogSettings();
    syncObserveRuntimeLogPolling();
  });
  elements.projectBundlePath?.addEventListener("input", () => {
    scheduleAssistantContextRender();
  });
  elements.projectBundleComparePath?.addEventListener("input", () => {
    scheduleAssistantContextRender();
  });
  elements.projectBundleOutPath?.addEventListener("input", () => {
    scheduleAssistantContextRender();
  });
  
  const controls = bindModelControl({ elements, state, research, hubDynamic, setAssistantPanelOpen, setAssistantMode, syncAssistantSettingsFromInputs,
    setAssistantOutput, renderHubAssistantPlan, requestHubAssistantPlan, executeHubAssistantPlan, formatHubOperatorError });
  
  bindHubRecentActionControls({
    elements,
    state,
    renderHubRecents,
    setProjectBundleOutput,
    loadHubRecents,
    saveHubRecents,
    mergeProjectActionHistory,
    formatHubOperatorError,
  });
  
  bindHubLibraryControls({
    elements,
    state,
    renderHubWorkloadLibrary,
    setWorkloadLibraryOutput,
    renderWorkflowCatalog,
    setWorkflowCatalogOutput,
    localizedWorkflowCatalogLabel,
  });
  
  elements.densityToggleButtons.forEach((button) => {
    button.addEventListener("click", () => {
      toggleHubDensityPanel(button.dataset.densityToggle || "");
    });
  });
  
  elements.workloadImportInput?.addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const file = input?.files?.[0];
  
    try {
      await importHubWorkloadLibrary(file);
    } catch (error) {
      setWorkloadLibraryOutput(formatHubOperatorError(error, {
        actionLabel: hubCopy().library.import,
      }));
    } finally {
      if (input) {
        input.value = "";
      }
    }
  });
  
  bindHubLocalizationPanel({
    elements,
    hubCopy,
    rerenderLocalizedHubShell,
    setOperationOutput,
  });

  function languageChangeSummary(language, packResult) {
    const labels = hubCopy().panels.status;
    const name = elements.languageSelect.selectedOptions[0]?.textContent || language;
    return `${name} · ${packResult?.status === "missing" ? labels.languageMissing : labels.languageSaved}`;
  }

  elements.languageSelect?.addEventListener("change", async (event) => {
    window.__kyuubikiHubLanguageChangeAt = Date.now();
    const select = event.target;
    const previous = state.language;
    select.disabled = true;
    try {
      const language = await saveDesktopLanguagePreference(normalizeDesktopLanguage(select.value));
      const packResult = await ensureHubLanguagePack?.(language);
      state.language = language;
      rerenderLocalizedHubShell();
      setEventMessage?.(languageChangeSummary(language, packResult),
        packResult?.status === "missing" ? "language:missing" : "language:complete");
    } catch {
      state.language = previous;
      select.value = previous;
      const copy = hubCopy();
      setEventMessage?.(`${copy.shell.language} · ${copy.panels.status.failed}`, "language:failed");
    } finally {
      select.disabled = false;
    }
  });
  return controls;
}
