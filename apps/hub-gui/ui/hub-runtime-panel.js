import { controlPlaneMetrics, localServices } from "./hub-runtime-snapshot.js";
import { runtimeCardPresenter } from "./hub-runtime-cards.js";
import { createRuntimeObservations } from "./shared/leselang-runtime.js";
import { renderRuntimeStatusPlane } from "./shared/runtime-status-summary.js";
import {
  copySanitizedRuntimeLogToClipboard,
  refreshDesktopStatusPanel,
  refreshHotRuntimeStatusPanel,
  refreshRuntimeLogPanel,
  refreshRuntimeStatusPanel,
} from "./hub-runtime-helpers.js";
import {
  renderDirectMeshRegressionLoadError,
  renderDirectMeshRegressionSnapshot,
} from "./hub-guides-panel.js";
import {
  normalizeDesktopPlatform,
  populateDesktopPlatformSelect,
} from "./shared/platform.js";

export function createHubRuntimePanel(context) {
  async function loadEnvironment() {
    const environment = await context.invokeTauri("hub_environment");
    context.state.hostPlatform = normalizeDesktopPlatform(environment.host_platform);

    populateDesktopPlatformSelect(context.elements.releasePlatform, {
      includeAll: true,
      fallback: context.state.hostPlatform,
    });

    if (context.elements.releasePlatform && !context.elements.releasePlatform.value) {
      context.elements.releasePlatform.value = context.state.hostPlatform;
    }
    context.renderToolsPlatformLabel();

    if (context.elements.workbenchUrl) {
      context.elements.workbenchUrl.textContent = environment.workbench_url;
    }

    if (context.elements.orchestratorUrl) {
      context.elements.orchestratorUrl.textContent = environment.orchestrator_url;
    }

    context.ensureDefaultWorkloadCatalogUrl();
    context.applyDesktopState(context.elements.currentRuntimeMode, "orchestrated_gui", { kind: "activity" });
    context.applyDesktopState(context.elements.currentProfile, environment.deployment_mode, { kind: "activity" });
    context.renderAssistantContext();
  }

  async function loadDirectMeshRegressionSnapshot() {
    try {
      context.state.directMeshRegressionSnapshot = await context.invokeTauri("hub_direct_mesh_regression_snapshot");
      renderDirectMeshRegressionSnapshot({
        elements: context.elements,
        snapshot: context.state.directMeshRegressionSnapshot,
        copy: context.hubCopy(),
        regressionGateReport: context.state.regressionGateReport,
        applyDesktopState: context.applyDesktopState,
      });
    } catch (error) {
      renderDirectMeshRegressionLoadError({
        elements: context.elements,
        copy: context.hubCopy(),
        error,
        applyDesktopState: context.applyDesktopState,
        formatHubOperatorError: context.formatHubOperatorError,
      });
    }
  }

  const processes = createRuntimeObservations();
  let statusRevision = 0;
  let hotRevision = 0;
  let latestHealth = null;

  function renderRuntimePlane() {
    const target = context.elements.runtimeStatusPlane;
    if (!target) return;
    const report = context.state.assistantRuntimeReport;
    renderRuntimeStatusPlane(target, report?.summary, {
      healthPayload: latestHealth,
      present: runtimeCardPresenter(context.hubCopy(), context.state.language, localServices(report).counts),
    });
  }

  async function refreshRuntimeStatus() {
    const revision = statusRevision = processes.begin();
    const refreshed = await refreshRuntimeStatusPanel({
      invokeTauri: context.invokeTauri,
      orchestratorBaseUrl: context.currentOrchestratorBaseUrl(),
      setRuntimeStatusOutput: context.setRuntimeStatusOutput,
      isCurrent: () => revision === statusRevision,
      onRuntimeReport: (report, health) => {
        context.state.assistantRuntimeReport = report;
        latestHealth = health;
        context.state.controlPlaneMetrics = controlPlaneMetrics(health);
        context.renderRuntimeMetrics();
        renderRuntimePlane();
        processes.presented(revision, report.summary);
      },
    });
    context.renderAssistantContext();
    context.renderHubAssistantLocalCards();
    return refreshed;
  }

  async function refreshHotRuntimeStatus() {
    const revision = ++hotRevision;
    return refreshHotRuntimeStatusPanel({
      invokeTauri: context.invokeTauri,
      setHotRuntimeStatusOutput: context.setHotRuntimeStatusOutput,
      isCurrent: () => revision === hotRevision,
      onHotReport: ({ status, mode }) => {
        context.state.hotStatus = status;
        context.state.hotMode = mode;
      },
      syncHotRuntimeLogPolling: context.syncHotRuntimeLogPolling,
      refreshHotRuntimeLog,
    });
  }

  async function refreshHotRuntimeLog(options = {}) {
    return refreshRuntimeLogPanel({
      invokeTauri: context.invokeTauri,
      state: context.state,
      inFlightKey: "hotLogRefreshInFlight",
      service: context.currentHotRuntimeLogService(),
      silent: options?.silent === true,
      setOutput: context.setHotRuntimeLogOutput,
      hubDynamic: context.hubDynamic,
      formatHubOperatorError: context.formatHubOperatorError,
    });
  }

  async function refreshObserveRuntimeLog(options = {}) {
    return refreshRuntimeLogPanel({
      invokeTauri: context.invokeTauri,
      state: context.state,
      inFlightKey: "runtimeLogRefreshInFlight",
      service: context.currentObserveRuntimeLogService(),
      silent: options?.silent === true,
      setOutput: context.setObserveRuntimeLogOutput,
      hubDynamic: context.hubDynamic,
      formatHubOperatorError: context.formatHubOperatorError,
    });
  }

  async function copyObserveRuntimeLogView() {
    await copySanitizedRuntimeLogToClipboard(
      String(context.elements.observeRuntimeLogOutput?.textContent || "").trim(),
    );
  }

  async function refreshDesktopStatusOutput({ throwOnError = false } = {}) {
    await refreshDesktopStatusPanel({
      throwOnError,
      invokeTauri: context.invokeTauri,
      platform: context.elements.releasePlatform?.value || context.state.hostPlatform,
      setDesktopStatusOutput: context.setDesktopStatusOutput,
      formatHubOperatorError: context.formatHubOperatorError,
    });
  }

  return {
    processControls: processes.controls,
    renderRuntimePlane,
    copyObserveRuntimeLogView,
    loadDirectMeshRegressionSnapshot,
    loadEnvironment,
    refreshDesktopStatusOutput,
    refreshHotRuntimeLog,
    refreshHotRuntimeStatus,
    refreshObserveRuntimeLog,
    refreshRuntimeStatus,
  };
}
