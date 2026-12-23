import { installShellAutomation } from "./shared/gui-automation.js";
import { bindShellVisits } from "./shared/leselang-gui-observation.js";
import { createInstallerReadouts, createLeselangInstallerControls } from "./shared/leselang-installer.js";
import { createRuntimeObservations } from "./shared/leselang-runtime.js";
import { mountShellPalette } from "./shared/command-palette.js";
import { mountShellActionMenus } from "./shared/action-menu.js";
import { desktopSettings } from "./shared/desktop-preferences.js";
import { bindServicesViewHandoff } from "./services-view-handoff.js";
import { mountGuiCommandPanel } from "./shared/gui-command-panel.js";
import {
  invokeTauri as invoke,
  listenTauri as listen,
  loadDesktopBrand,
  loadDesktopLanguagePreference,
  normalizeDesktopLanguage,
  reportPackagedBootReady,
  saveDesktopLanguagePreference,
  setText,
  syncDesktopStates,
  watchDesktopLanguagePreference,
} from "./shared/tauri-bridge.js";
import {
  ensureInstallerLanguagePack,
  installerShellCopyFor,
  populateInstallerLanguageSelect,
} from "./installer-shell-copy.js";
import {
  DEFAULT_PRESET,
  SENSITIVE_ENV_FIELD_IDS,
  createInstallerEnvState,
} from "./installer-env-state.js";
import {
  desktopReleaseRootPattern,
  normalizeDesktopPlatform,
  populateDesktopPlatformSelect,
  syncDesktopReleaseTargetInput,
} from "./shared/platform.js";
import {
  applyPreset,
  applyRemoteNodeToForm,
  currentRemoteAgentPayload,
  currentRemoteBootstrapPayload,
  currentRemoteNodeRegistryPayload,
  currentRemotePolicyPayload,
  hydrateRemoteNodeRegistry,
  hydrateRemotePolicy,
  renderDoctor,
  withRemoteNodeStatus,
} from "./installer-workflows.js";
import { mountCertificatePanel } from "./certificate-panel.js";
import { renderRegressionGateReport } from "./regression-gate-panel.js";
import { mountRemotePanel } from "./remote-panel.js";
import { mountRemoteNodePanel } from "./remote-node-panel.js";
import { createRuntimeLogController } from "./runtime-log-panel.js";
import {
  bindInstallerActionHandlers,
  bindInstallerSensitiveFields,
  bindInstallerSidebarTabs,
} from "./installer-event-bindings.js";
import { panelReader, runInstallerStartup } from "./installer-startup.js";
import { bindReportViews, onDemandReport } from "./installer-reports.js";
import { mountIntegrityPanel, renderIntegrityReport, resetIntegrityReport } from "./integrity-panel.js";
import {
  currentRuntimePayloadSource,
  currentUpdateSourcePayload,
  hydrateUpdateSourceConfig,
  mountUpdatePanel,
  renderLatestAppliedUpdate,
  renderLatestDownloadedUpdate,
  renderLatestStagedUpdate,
  renderInstallerProvenanceStatus,
  renderRuntimePayloadStatus,
  renderUpdatePlan,
  renderUpdatePreview,
  resetUpdatePreview,
  selectedUpdateChannel,
} from "./update-panel.js";
import { formatRuntimeStatusReport, renderRuntimeStatusPlane } from "./shared/runtime-status-summary.js";
import { renderInstallerSetupCopy } from "./installer-setup-copy.js";
import { inventoryReader, mountInstallerOverview, packageInventory, runtimeInventory } from "./installer-overview.js";
import { installerOverviewCopy } from "./installer-overview-copy.js";
import { mountInstallerWizard } from "./installer-wizard.js";
import { installerWizardCopy } from "./installer-wizard-copy.js";

const guiShell = (function () {
  mountRemotePanel();
  const ids = (id) => document.getElementById(id);
  const ui = {
    output: ids("output"),
    serviceStatus: ids("service-status"),
    serviceStatusPlane: ids("service-status-plane"),
    runtimeLog: ids("runtime-log"),
    completionBanner: ids("completion-banner"),
    completionMessage: ids("completion-message"),
    doctorGrid: ids("doctor-grid"),
    platformLabel: ids("platform-label"),
    releasePlatformSelect: ids("release-platform"),
    releaseTargetInput: ids("release-target"),
    workspaceLabel: ids("workspace-label"),
    currentModeLabel: ids("current-mode-label"),
    languageLabel: ids("shell-language-label"), languageSelect: ids("shell-language-select"),
    serviceModePill: ids("service-mode-pill"), completionGuide: ids("completion-guide"),
    regressionGateTitle: ids("regression-gate-title"), regressionGateCopy: ids("regression-gate-copy"),
    regressionGateStatus: ids("regression-gate-status"), regressionGateWarningCount: ids("regression-gate-warning-count"),
    regressionGateFailingCount: ids("regression-gate-failing-count"), regressionGateCatalogPath: ids("regression-gate-catalog-path"),
    regressionGateSummary: ids("regression-gate-summary"), regressionGateReasons: ids("regression-gate-reasons"),
    liveTailToggle: ids("log-autorefresh"), logServiceSelect: ids("log-service"),
  };
  let brandConfig = null;
  let currentLanguage = "en";
  let completionSource = null;
  const setupCopy = () => installerShellCopyFor(currentLanguage).setup;

  mountIntegrityPanel(); mountUpdatePanel(); populateDesktopPlatformSelect(ui.releasePlatformSelect);
  const navigation = bindInstallerSidebarTabs();
  const overview = mountInstallerOverview(navigation);
  overview.localize(currentLanguage, installerShellCopyFor(currentLanguage));
  const { currentCertificateIssuePayload, currentCertificatePolicyPayload, currentCertificateRevokePayload, getActiveCertificates, hydrateCertificateAuthority } = mountCertificatePanel();
  const {
    currentEnvPayload,
    currentMode,
    hydrateEnv,
    setModeCard,
  } = createInstallerEnvState({ ids, ui, applyPreset, setupCopy });
  const wizard = mountInstallerWizard({ navigation, currentMode, hydrateEnv });
  wizard.localize(currentLanguage, installerShellCopyFor(currentLanguage));

  const releaseLabel = () => {
    const version = String(brandConfig?.releaseVersion || "").replace(/^v/u, "");
    const codename = String(brandConfig?.releaseCodename || "").trim();
    return [codename, version].filter(Boolean).join(" ") ? `Kyuubiki Installer · ${[codename, version].filter(Boolean).join(" ")}` : "Kyuubiki Installer";
  };

  const renderDesktopLanguagePreference = () => {
    const copy = installerShellCopyFor(currentLanguage);
    renderInstallerSetupCopy(document, copy.setup, { hasCompletionResult: Boolean(completionSource) });
    document.documentElement.lang = currentLanguage;
    setText(ui.languageLabel, copy.language);
    populateInstallerLanguageSelect(ui.languageSelect, currentLanguage);
    setText("brand-installer-role-chip", copy.roleChip);
    setText("brand-desktop-setup", copy.headings.wizard);
    setText("brand-installer-console", copy.headings.output);
    setText("brand-installer-description", copy.description);
    setText("brand-installer-pwdt-status", copy.pwdtStatus);
    setText(document.querySelector(".hero-meta .meta-card:nth-child(2) > span"), copy.platform);
    setText(document.querySelector(".hero-meta .meta-card:nth-child(3) > span"), copy.workspace);
    setText(document.querySelector(".hero-meta .meta-card:nth-child(4) > span"), copy.currentMode);
    setText(document.querySelector(".completion-banner strong"), copy.completion);
    if (!completionSource) setText("completion-message", copy.ready);
    setText(document.querySelector('[data-panel="wizard"] h2'), copy.headings.wizard);
    setText(document.querySelector('[data-panel="setup"] .section-header h2'), copy.headings.setup);
    setText(document.querySelector(".form-shell .panel-header h2"), copy.headings.environment);
    setText(document.querySelector(".doctor-shell .panel-header h2"), copy.headings.doctor);
    setText(document.querySelector('[data-panel="services"] .section-header h2'), copy.headings.services);
    setText(document.querySelector(".status-shell .panel-header h2"), copy.headings.status);
    setText(document.querySelector(".log-shell .panel-header h2"), copy.headings.logs);
    setText(document.querySelector('[data-panel="release"] .section-header h2'), copy.headings.release);
    setText("release-platform-label", copy.platform);
    setText(document.querySelector('[data-panel="output"] .section-header h2'), copy.headings.output);
    document.querySelectorAll('[data-action="doctor"]').forEach((node) => setText(node, copy.actions.doctor));
    document.querySelectorAll('[data-action="bootstrap"]').forEach((node) => setText(node, copy.actions.bootstrap));
    document.querySelectorAll('[data-action="service-status"]').forEach((node) => setText(node, copy.actions.serviceStatus));
    document.querySelectorAll('[data-action="write-env"]').forEach((node) => setText(node, copy.actions.writeEnv));
    document.querySelectorAll('[data-action="validate-env"]').forEach((node) => setText(node, copy.actions.validateEnv));
    document.querySelectorAll('[data-action="stage-release"]').forEach((node) => setText(node, copy.actions.stageRelease));
    document.querySelectorAll('[data-action="build-installer"]').forEach((node) => setText(node, copy.actions.buildInstaller));
    document.querySelectorAll('[data-action="clear-output"]').forEach((node) => setText(node, copy.actions.clearOutput));
    overview.localize(currentLanguage, copy);
    wizard.localize(currentLanguage, copy);
  };

  const applyBrandConfig = (brand) => {
    brandConfig = brand;
    if (brand?.installerName) {
      const version = String(brand.releaseVersion || "").replace(/^v/u, "");
      const codename = String(brand.releaseCodename || "").trim();
      const tag = [codename, version].filter(Boolean).join(" ");
      document.title = tag ? `${brand.installerName} · ${tag}` : brand.installerName;
    }
    setText("brand-page-title", brand?.installerName);
    setText("brand-desktop-setup", brand?.desktopSetupLabel);
    setText("brand-engine-tagline", brand?.engineTagline);
    setText("brand-installer-role-chip", brand?.shellRoleLabel);
    setText("brand-installer-name", brand?.installerShortName || "Installer");
    setText("brand-installer-description", brand?.installerDescription);
    setText("brand-product-name", brand?.installerShortName || "Installer");
    setText("brand-installer-console", brand?.installerConsoleName);
    if (brand?.releaseVersion || brand?.releaseCodename) {
      const tag = [
        String(brand.releaseCodename || "").trim(),
        String(brand.releaseVersion || "").replace(/^v/u, ""),
      ].filter(Boolean).join(" ");
      setText("brand-installer-version", tag);
    }
    renderDesktopLanguagePreference();
  };

  const setOutput = (value) => {
    ui.output.textContent = value;
  };

  const appendOutput = (title, value) => {
    const chunks = [ui.output.textContent.trim(), `## ${title}\n${value}`].filter(Boolean);
    ui.output.textContent = chunks.join("\n\n");
  };

  const showCompletion = (message, severity = "normal", source = "action") => {
    if (source === "startup" && completionSource === "action") return;
    completionSource = source;
    ui.completionBanner.dataset.severity = severity;
    ui.completionMessage.textContent = message;
    ui.completionBanner.hidden = false;
    if (ui.completionGuide) ui.completionGuide.textContent = message;
  };

  const highImpactGuardedActions = new Set([
    "remote_bootstrap",
    "remote_start_agent",
    "write_remote_policy",
    "write_remote_nodes",
    "write_certificate_policy",
    "initialize_certificate_authority",
    "issue_node_certificate",
    "revoke_node_certificate",
    "stage_release",
    "prepare_staged_update",
    "write_update_source_config",
    "download_update",
    "apply_downloaded_update",
    "install_runtime_payload",
    "rollback_runtime_payload",
    "build_installer_bundle",
  ]);

  const invokeGuardedMutation = (action, payload = {}) =>
    invoke("guarded_mutation_action", {
      payload: {
        action,
        ...payload,
        ...(highImpactGuardedActions.has(action) ? { confirmationNonce: `confirmed:${action}` } : {}),
      },
    });

  const processes = createRuntimeObservations();
  let processRevision = 0;
  const renderServiceStatus = (report) => {
    wizard.renderServices(report?.summary ?? null);
    renderRuntimeStatusPlane(ui.serviceStatusPlane, report?.summary);
    ui.serviceStatus.textContent = formatRuntimeStatusReport({
      title: releaseLabel(),
      rendered: report?.rendered,
      summary: report?.summary,
    });
    processes.presented(processRevision, report?.summary);
  };

  const renderRuntimeLog = (rendered) => {
    ui.runtimeLog.textContent = rendered;
    ui.runtimeLog.scrollTop = ui.runtimeLog.scrollHeight;
  };

  const syncReleaseTarget = (platform = ui.releasePlatformSelect?.value) => {
    syncDesktopReleaseTargetInput(ui.releaseTargetInput, normalizeDesktopPlatform(platform));
    if (ui.releaseTargetInput && !ui.releaseTargetInput.dataset.desktopPlaceholderBound) {
      ui.releaseTargetInput.placeholder = desktopReleaseRootPattern();
      ui.releaseTargetInput.dataset.desktopPlaceholderBound = "true";
    }
  };

  const runAction = async (name, callback, options = {}) => {
    try {
      const result = await callback();
      if (typeof result === "string" && !options.skipOutput) appendOutput(name, result);
      return result;
    } catch (error) {
      appendOutput(name, error.message || String(error));
      throw error;
    }
  };

  let releaseTargetEdited = false;
  ui.releasePlatformSelect?.addEventListener("change", () => { releaseTargetEdited = true; });
  ui.releaseTargetInput?.addEventListener("input", () => { releaseTargetEdited = true; });
  const readouts = createInstallerReadouts();
  let doctorRevision, integrityRevision;
  const refreshDoctor = panelReader(() => {
    doctorRevision = readouts.doctor.begin();
    return invoke("doctor_report");
  }, (report) => {
    if (report) {
      renderDoctor(report, ui.platformLabel, ui.workspaceLabel, ui.doctorGrid);
      readouts.doctor.presented(doctorRevision, report);
      if (!releaseTargetEdited && ui.releasePlatformSelect) {
        ui.releasePlatformSelect.value = normalizeDesktopPlatform(report.platform);
        syncReleaseTarget();
      }
    } else {
      ui.platformLabel.textContent = "--";
      ui.workspaceLabel.textContent = "--";
      ui.doctorGrid.textContent = `${installerShellCopyFor(currentLanguage).headings.doctor}: ${installerOverviewCopy(currentLanguage).unavailable}`;
    }
    wizard.refreshSummary();
  }, { clearOnError: true });
  const integrity = onDemandReport({
    load: () => invoke("installation_integrity_report"),
    render: report => {
      renderIntegrityReport(report);
      readouts.integrity.presented(integrityRevision, report);
    },
    reset: state => {
      if (state !== "unavailable") integrityRevision = readouts.integrity.begin();
      resetIntegrityReport(state, installerOverviewCopy(currentLanguage));
    },
  });
  const refreshIntegrityReport = integrity.refresh;
  const refreshUpdatePlan = inventoryReader(
    () => invoke("unified_update_plan", { channel: selectedUpdateChannel() }),
    packageInventory, renderUpdatePlan, overview.renderPackages,
  );
  const refreshUpdateSourceConfig = panelReader(
    () => invoke("update_source_config"), hydrateUpdateSourceConfig,
    { fields: document.querySelectorAll('input[id^="update-source-"]') },
  );
  const preview = onDemandReport({
    load: () => invoke("unified_update_preview", { channel: selectedUpdateChannel() }),
    render: renderUpdatePreview,
    reset: state => resetUpdatePreview(state, installerOverviewCopy(currentLanguage)),
  });
  const refreshUpdatePreview = preview.refresh;
  const viewOnly = bindReportViews(navigation, integrity, preview, refreshUpdatePlan);
  const refreshLatestStagedUpdate = panelReader(
    () => invoke("latest_staged_update_record").catch(() => null), renderLatestStagedUpdate,
    { describe: record => record?.rendered || "no staged update record" },
  );
  const refreshLatestDownloadedUpdate = panelReader(
    () => invoke("latest_downloaded_update_record").catch(() => null), renderLatestDownloadedUpdate,
    { describe: record => record?.rendered || "no downloaded update record" },
  );
  const refreshLatestAppliedUpdate = panelReader(
    () => invoke("latest_applied_update_record").catch(() => null), renderLatestAppliedUpdate,
    { describe: record => record?.rendered || "no applied update record" },
  );
  const refreshRuntimePayloadStatus = inventoryReader(
    () => invoke("runtime_payload_status"), runtimeInventory, renderRuntimePayloadStatus, overview.renderRuntime,
  );
  const refreshInventory = async () => {
    const reports = await Promise.allSettled([refreshRuntimePayloadStatus(), refreshUpdatePlan()]);
    const failure = reports.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
  };
  const refreshInstallerProvenance = panelReader(
    () => invoke("installer_provenance_status"), renderInstallerProvenanceStatus,
    { describe: status => `${status.status}: ${status.record_count} provenance record(s)` },
  );
  const refreshUpdateState = async () => {
    const values = await Promise.all([
      refreshUpdatePlan(),
      refreshUpdatePreview(),
      refreshLatestStagedUpdate(),
      refreshLatestDownloadedUpdate(),
      refreshLatestAppliedUpdate(),
      refreshRuntimePayloadStatus(),
      refreshInstallerProvenance(),
    ]);
    return values.filter(Boolean).join("\n\n");
  };
  const refreshServiceStatus = panelReader(
    () => {
      processRevision = processes.begin();
      return invoke("service_status");
    }, renderServiceStatus, { clearOnError: true },
  );
  const refreshRemotePolicy = panelReader(
    () => invoke("remote_deploy_policy"), hydrateRemotePolicy,
    { fields: document.querySelectorAll('[id^="remote-policy-allowed-"]') },
  );
  const refreshCertificateAuthority = panelReader(
    () => invoke("certificate_authority_policy"), hydrateCertificateAuthority,
    { fields: document.querySelectorAll('input[id^="certificate-policy-"], select[id^="certificate-policy-"]') },
  );

  const { refreshRuntimeLog, startRuntimeLogStream } = createRuntimeLogController({
    invoke,
    listen,
    logServiceSelect: ui.logServiceSelect,
    liveTailToggle: ui.liveTailToggle,
    renderRuntimeLog,
    showCompletion,
    getCopy: setupCopy,
  });
  const { renderRemoteNodeCards } = mountRemoteNodePanel({
    invoke,
    runAction,
    invokeGuardedMutation,
    applyRemoteNodeToForm,
    getActiveCertificates,
    showCompletion,
    currentRemoteBootstrapPayload,
    currentRemoteAgentPayload,
    currentRemoteNodeRegistryPayload,
    hydrateRemoteNodeRegistry,
    withRemoteNodeStatus,
  });
  const applyRemoteRegistry = (registry) => {
    hydrateRemoteNodeRegistry(registry);
    renderRemoteNodeCards(registry?.nodes || []);
  };
  const refreshRemoteNodes = panelReader(
    () => invoke("remote_node_registry"), applyRemoteRegistry,
    { fields: [ids("remote-node-registry")] },
  );

  let languageChanged = false;
  const loadLanguage = async () => {
    const language = await loadDesktopLanguagePreference().catch(() => "en");
    if (languageChanged) return;
    currentLanguage = language || currentLanguage;
    await ensureInstallerLanguagePack(currentLanguage);
    if (!languageChanged) renderDesktopLanguagePreference();
  };
  ui.languageSelect?.addEventListener("change", async (event) => {
    languageChanged = true;
    currentLanguage = await saveDesktopLanguagePreference(normalizeDesktopLanguage(event.target.value));
    const packResult = await ensureInstallerLanguagePack(currentLanguage);
    renderDesktopLanguagePreference();
    const copy = installerShellCopyFor(currentLanguage);
    if (!completionSource || packResult.status === "missing" || packResult.status === "invalid") {
      showCompletion(`${packResult.message} ${copy.restartHint}`);
    }
  });
  watchDesktopLanguagePreference({
    getCurrentLanguage: () => currentLanguage,
    onChange: async (language) => {
      languageChanged = true;
      currentLanguage = language;
      await ensureInstallerLanguagePack(currentLanguage);
      renderDesktopLanguagePreference();
    },
  });
  ids("deployment-mode").addEventListener("change", () => setModeCard(currentMode()));
  ui.releasePlatformSelect?.addEventListener("change", (event) => syncReleaseTarget(event.target.value));
  bindInstallerSensitiveFields(ids, SENSITIVE_ENV_FIELD_IDS);

  const actionHandlers = {
    "refresh-inventory": () => runAction("refresh-inventory", refreshInventory),
    doctor: () => runAction("doctor", refreshDoctor),
    "prepare-layout": () => runAction("prepare-layout", () => invokeGuardedMutation("prepare_layout")),
    bootstrap: () => runAction("bootstrap", async () => {
      const result = await invokeGuardedMutation("bootstrap");
      await refreshDoctor();
      showCompletion("Bootstrap complete. You can validate env or start services next.");
      return result;
    }),
    "init-env": () => runAction("init-env", async () => {
      const result = await invokeGuardedMutation("init_env", { force: false });
      wizard.hydrateEnv(await invoke("read_env_file"));
      return result;
    }),
    "validate-env": () => runAction("validate-env", () => invokeGuardedMutation("validate_env")),
    "refresh-integrity": () => runAction("refresh-integrity", refreshIntegrityReport),
    "repair-installation": () => runAction("repair-installation", async () => {
      const result = await invokeGuardedMutation("repair_installation");
      preview.invalidate();
      await refreshIntegrityReport();
      showCompletion("Installation contract repaired and residue cleanup completed.");
      return result;
    }),
    "refresh-update-plan": () => runAction("refresh-update-plan", refreshUpdatePlan),
    "refresh-update-source": () => runAction("refresh-update-source", refreshUpdateSourceConfig),
    "refresh-update-preview": () => runAction("refresh-update-preview", refreshUpdatePreview),
    "save-update-source": () => runAction("save-update-source", async () => {
      const result = await invokeGuardedMutation("write_update_source_config", currentUpdateSourcePayload());
      preview.invalidate();
      await refreshUpdateSourceConfig();
      showCompletion("Update source saved. Refresh the channel plan to validate the selected catalog.");
      return result;
    }),
    "download-update": () => runAction("download-update", async () => {
      const result = await invokeGuardedMutation("download_update", {
        channel: selectedUpdateChannel(),
        platform: ui.releasePlatformSelect?.value || "macos",
      });
      await refreshLatestDownloadedUpdate();
      showCompletion("Selected channel artifacts downloaded into the configured update cache.");
      return result;
    }),
    "refresh-downloaded-update": () => runAction("refresh-downloaded-update", refreshLatestDownloadedUpdate),
    "apply-downloaded-update": () => runAction("apply-downloaded-update", async () => {
      const result = await invokeGuardedMutation("apply_downloaded_update");
      await refreshLatestAppliedUpdate();
      showCompletion("Downloaded update promoted into the applied-update handoff record.");
      return result;
    }),
    "refresh-applied-update": () => runAction("refresh-applied-update", refreshLatestAppliedUpdate),
    "refresh-runtime-payload": () => runAction("refresh-runtime-payload", refreshRuntimePayloadStatus),
    "refresh-installer-provenance": () => runAction("refresh-installer-provenance", refreshInstallerProvenance),
    "install-runtime-payload": () => runAction("install-runtime-payload", async () => {
      const result = await invokeGuardedMutation("install_runtime_payload", {
        targetDir: currentRuntimePayloadSource(),
      });
      await refreshRuntimePayloadStatus();
      showCompletion("Runtime payload verified and activated. Restart services to use the selected version.");
      return result;
    }),
    "rollback-runtime-payload": () => runAction("rollback-runtime-payload", async () => {
      const result = await invokeGuardedMutation("rollback_runtime_payload");
      await refreshRuntimePayloadStatus();
      showCompletion("Previous verified runtime activated. Restart services to complete rollback.");
      return result;
    }),
    "refresh-staged-update": () => runAction("refresh-staged-update", refreshLatestStagedUpdate),
    "prepare-update": () => runAction("prepare-update", async () => {
      const result = await invokeGuardedMutation("prepare_staged_update", {
        channel: selectedUpdateChannel(),
        platform: ui.releasePlatformSelect?.value || "macos",
        targetDir: ui.releaseTargetInput?.value.trim() || null,
      });
      integrity.invalidate();
      preview.invalidate();
      await Promise.all([refreshIntegrityReport(), refreshUpdateState()]);
      showCompletion("Staged update prepared. Review the refreshed integrity and channel state before distributing artifacts.");
      return result;
    }),
    "reprepare-update": () => runAction("prepare-update", async () => {
      const result = await invokeGuardedMutation("prepare_staged_update", {
        channel: selectedUpdateChannel(),
        platform: ui.releasePlatformSelect?.value || "macos",
        targetDir: ui.releaseTargetInput?.value.trim() || null,
      });
      integrity.invalidate();
      preview.invalidate();
      await Promise.all([refreshIntegrityReport(), refreshUpdateState()]);
      showCompletion("Staged update prepared. Review the refreshed integrity and channel state before distributing artifacts.");
      return result;
    }),
    "write-env": () => runAction("write-env", async () => {
      const result = await invokeGuardedMutation("write_env_file", { envPayload: currentEnvPayload() });
      const form = await invoke("read_env_file");
      if (!form) throw new Error("Environment readback unavailable");
      if (wizard.hydrateEnv(form)) showCompletion(`.env.local · ${installerWizardCopy(currentLanguage).saved}`);
      return result;
    }),
    "reload-env": () => runAction("reload-env", async () => {
      wizard.hydrateEnv(await invoke("read_env_file"));
      return "reloaded current environment";
    }),
    "use-local-mode": () => { applyPreset("local", DEFAULT_PRESET); setModeCard("local"); showCompletion(setupCopy().localSelected); appendOutput("mode", setupCopy().localSelected); },
    "use-cloud-mode": () => { applyPreset("cloud", DEFAULT_PRESET); setModeCard("cloud"); showCompletion(setupCopy().cloudSelected); appendOutput("mode", setupCopy().cloudSelected); },
    "use-distributed-mode": () => { applyPreset("distributed", DEFAULT_PRESET); setModeCard("distributed"); showCompletion(setupCopy().distributedSelected); appendOutput("mode", setupCopy().distributedSelected); },
    "service-status": () => runAction("service-status", async () => {
      const result = await refreshServiceStatus();
      if (navigation.page() === "wizard") {
        showCompletion(`${installerShellCopyFor(currentLanguage).actions.serviceStatus} · ${installerOverviewCopy(currentLanguage).completed}`);
      }
      return result;
    }),
    "service-start-local": () => runAction("service-start-local", async () => { const result = await invokeGuardedMutation("service_start", { mode: "local" }); await refreshServiceStatus(); showCompletion(setupCopy().localStarted); return result; }),
    "service-restart-local": () => runAction("service-restart-local", async () => { const result = await invokeGuardedMutation("service_restart", { mode: "local" }); await refreshServiceStatus(); showCompletion(setupCopy().localRestarted); return result; }),
    "service-start-cloud": () => runAction("service-start-cloud", async () => { const result = await invokeGuardedMutation("service_start", { mode: "cloud" }); await refreshServiceStatus(); showCompletion(setupCopy().cloudStarted); return result; }),
    "service-start-distributed": () => runAction("service-start-distributed", async () => { const result = await invokeGuardedMutation("service_start", { mode: "distributed" }); await refreshServiceStatus(); showCompletion(setupCopy().distributedStarted); return result; }),
    "service-restart-cloud": () => runAction("service-restart-cloud", async () => { const result = await invokeGuardedMutation("service_restart", { mode: "cloud" }); await refreshServiceStatus(); showCompletion(setupCopy().cloudRestarted); return result; }),
    "service-stop": () => runAction("service-stop", async () => { const result = await invokeGuardedMutation("service_stop"); await refreshServiceStatus(); showCompletion(setupCopy().allStopped); return result; }),
    "load-log": () => runAction("load-log", () => ui.liveTailToggle.checked ? startRuntimeLogStream() : refreshRuntimeLog()),
    "wizard-start-active": () => runAction("wizard-start-active", async () => {
      const mode = currentMode();
      const result = await invokeGuardedMutation("service_start", { mode });
      const started = setupCopy()[{ local: "localStarted", cloud: "cloudStarted", distributed: "distributedStarted" }[mode]];
      try {
        await refreshServiceStatus();
        showCompletion(started);
      } catch {
        const unavailable = installerOverviewCopy(currentLanguage).unavailable;
        showCompletion(`${started} ${installerShellCopyFor(currentLanguage).actions.serviceStatus}: ${unavailable}`, "warning");
      }
      return result;
    }),
    "remote-bootstrap": () => runAction("remote-bootstrap", async () => {
      const result = await invokeGuardedMutation("remote_bootstrap", { remoteBootstrap: currentRemoteBootstrapPayload() });
      showCompletion("Remote workspace bootstrapped.");
      return result;
    }),
    "remote-start-agent": () => runAction("remote-start-agent", async () => {
      const result = await invokeGuardedMutation("remote_start_agent", { remoteAgent: currentRemoteAgentPayload() });
      showCompletion("Remote solver agent started.");
      return result;
    }),
    "refresh-remote-policy": () => runAction("refresh-remote-policy", refreshRemotePolicy),
    "save-remote-policy": () => runAction("save-remote-policy", async () => {
      const result = await invokeGuardedMutation("write_remote_policy", { remotePolicy: currentRemotePolicyPayload() });
      await refreshRemotePolicy();
      showCompletion("Remote deployment policy saved.");
      return result;
    }),
    "refresh-certificate-policy": () => runAction("refresh-certificate-policy", refreshCertificateAuthority),
    "save-certificate-policy": () => runAction("save-certificate-policy", async () => {
      const result = await invokeGuardedMutation("write_certificate_policy", {
        certificatePolicy: currentCertificatePolicyPayload(),
      });
      await refreshCertificateAuthority();
      showCompletion("Certificate policy saved. PKI storage and enforcement toggles are now aligned.");
      return result;
    }),
    "initialize-certificate-authority": () => runAction("initialize-certificate-authority", async () => {
      const result = await invokeGuardedMutation("initialize_certificate_authority");
      await refreshCertificateAuthority();
      showCompletion("Certificate authority initialized. You can now issue node certificates.");
      return result;
    }),
    "issue-node-certificate": () => runAction("issue-node-certificate", async () => {
      const result = await invokeGuardedMutation("issue_node_certificate", {
        certificateIssue: currentCertificateIssuePayload(),
      });
      await refreshCertificateAuthority();
      showCompletion("Node certificate issued and added to the installer inventory.");
      return result;
    }),
    "revoke-node-certificate": () => runAction("revoke-node-certificate", async () => {
      const result = await invokeGuardedMutation("revoke_node_certificate", {
        certificateRevoke: currentCertificateRevokePayload(),
      });
      await refreshCertificateAuthority();
      showCompletion("Selected certificate marked as revoked in the installer inventory.");
      return result;
    }),
    "refresh-remote-nodes": () => runAction("refresh-remote-nodes", refreshRemoteNodes),
    "save-remote-nodes": () => runAction("save-remote-nodes", async () => {
      const result = await invokeGuardedMutation("write_remote_nodes", { remoteNodes: currentRemoteNodeRegistryPayload() });
      await refreshRemoteNodes();
      showCompletion("Remote node registry saved.");
      return result;
    }),
    "use-first-remote-node": () => runAction("use-first-remote-node", async () => {
      const registry = await invoke("remote_node_registry");
      if (!Array.isArray(registry.nodes) || registry.nodes.length === 0) throw new Error("no remote nodes configured");
      applyRemoteNodeToForm(registry.nodes[0]);
      showCompletion(`Loaded remote node ${registry.nodes[0].label || registry.nodes[0].target_host}.`);
      return `loaded ${registry.nodes[0].label || registry.nodes[0].target_host}`;
    }),
    "probe-remote-node": () => runAction("probe-remote-node", async () => {
      const result = await invokeGuardedMutation("probe_remote_node", { remoteBootstrap: currentRemoteBootstrapPayload() });
      showCompletion("Remote node probe completed.");
      return result;
    }),
    "stage-release": async () => {
      await runAction("stage-release", () => invokeGuardedMutation("stage_release", {
        platform: ui.releasePlatformSelect.value,
        targetDir: ui.releaseTargetInput.value.trim() || null,
      }));
      showCompletion("Release scaffold staged. You can export launch config or build the installer next.");
    },
    "build-installer": async () => {
      await runAction("build-installer", () => invokeGuardedMutation("build_installer_bundle", {
        bundleMode: ids(navigation.page() === "wizard" ? "build-mode" : "release-build-mode").value,
      }));
      showCompletion(`${installerShellCopyFor(currentLanguage).actions.stageRelease} · ${installerOverviewCopy(currentLanguage).completed}`);
    },
    "export-launch": () => runAction("export-launch", () => invoke("export_launch", { platform: ui.releasePlatformSelect.value })),
    "clear-output": () => setOutput(""),
  };

  const dispatch = bindInstallerActionHandlers(actionHandlers);
  const shell = installShellAutomation({
    surface: "installer", ...navigation,
    commands: {
      "diagnostics/doctor": () => dispatch("doctor"),
      "integrity/inspect": () => dispatch("refresh-integrity"),
      "runtime/refreshStatus": () => dispatch("service-status"),
    },
  });
  const { host } = shell;
  mountShellActionMenus();
  mountShellPalette(host, Array.from(document.querySelectorAll(".sidebar-tab"),
    button => ({ button, page: button.dataset.tab })), desktopSettings?.show);
  mountGuiCommandPanel(document.querySelector("[data-gui-command-panel]"), host);
  bindServicesViewHandoff(invoke, navigation);

  void runInstallerStartup({
    invoke,
    reportPackagedBootReady,
    runAction,
    loadLanguage,
    loadDesktopBrand,
    applyBrandConfig,
    syncDesktopStates,
    refreshDoctor,
    refreshServiceStatus,
    refreshInventory,
    refreshUpdateSourceConfig,
    refreshLatestDownloadedUpdate,
    refreshLatestAppliedUpdate,
    refreshLatestStagedUpdate,
    refreshInstallerProvenance,
    loadInitialEnvironment: (form) => {
      if (wizard.hydrateEnv(form, true) && !form) {
        applyPreset("local", DEFAULT_PRESET);
        setModeCard("local");
      }
    },
    refreshRemotePolicy,
    refreshCertificateAuthority,
    refreshRemoteNodes,
    refreshRuntimeLog,
    renderRuntimeLog,
    liveTailToggle: ui.liveTailToggle,
    startRuntimeLogStream,
    renderRegressionGateReport: (report) => renderRegressionGateReport(ui, report),
    showCompletion: (message, severity) => showCompletion(message, severity, "startup"),
    brandConfigName: () => brandConfig?.installerName || "Installer GUI",
  });
  const visit = bindShellVisits(navigation.revision, () => window.__kyuubikiInstallerActiveAction);
  const panels = { host, openPage:viewOnly(shell.openPage) };
  return { ...shell, processControls: () => processes.controls(shell.host, visit()),
    navigationControls: profile => createLeselangInstallerControls(panels, profile, visit()),
    reportControls: profile => readouts.controls(shell.host, profile, visit()) };
})();

export function createInstallerLeselangSessionControls(profile = "services") {
  if (profile === "processes") return guiShell.processControls();
  if (profile === "doctor" || profile === "integrity") return guiShell.reportControls(profile);
  return guiShell.navigationControls(profile);
}
