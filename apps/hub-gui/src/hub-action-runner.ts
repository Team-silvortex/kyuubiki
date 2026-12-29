import { confirmHub } from "./hub-confirmation.js";
import { HubCancelledAction } from "./hub-operator-errors.js";
import { runHubDesktopAction } from "./hub-desktop-actions.js";
import { runHubProjectAction } from "./hub-project-actions.js";
import { runHubRuntimeAction } from "./hub-runtime-actions.js";
import { runHubWorkloadAction } from "./hub-workload-actions.js";
import {
  buildHubDesktopActionContext,
  buildHubProjectActionContext,
  buildHubRuntimeActionContext,
  buildHubWorkloadActionContext,
} from "./hub-action-contexts.js";
import {
  currentProjectBundleComparePayload,
  currentProjectBundleOutputPayload,
  currentProjectBundlePayload,
} from "./hub-project-bundles.js";
import type { HubActionRisk } from "./hub-app-config.js";

type UnknownRecord = Record<string, unknown>;

type HubActionRunnerOptions = {
  skipConfirmation?: boolean;
  bundleCreate?: { path: string; parentPath: string; name: string };
  existingProjectId?: string;
  installerView?: "services";
  modelStep?: [number, number];
};

export type HubActionOutcomeStatus =
  | "completed"
  | "blocked"
  | "cancelled"
  | "failed"
  | "missing";

export type HubActionOutcome = Readonly<{
  action: string;
  status: HubActionOutcomeStatus;
  selectedProjectId?: string;
  createdBundlePath?: string;
  shownView?: "services";
  reason?: string;
}>;

type HubActionRunnerContext = UnknownRecord & {
  invokeTauri: (command: string, payload?: UnknownRecord) => Promise<unknown>;
  directActionRisk: Record<string, HubActionRisk>;
  state: { isBusy: boolean };
  elements: {
    actionState: Element | null;
    workloadImportInput?: HTMLElement | null;
    projectBundlePath?: HTMLInputElement | null;
    projectBundleOutPath?: HTMLInputElement | null;
    projectBundleComparePath?: HTMLInputElement | null;
  };
  setEventMessage?: (message: string, tag?: string) => void;
  actionMessage?: (action: string, status: "busy" | "cancelled" | "missing" | "completed" | "failed") => string;
  setOperationOutput: (value: unknown) => void;
  applyDesktopState: (element: Element | null, value: unknown, options?: UnknownRecord) => void;
  setBusy: (busy: boolean, state?: string) => void;
  setSection: (section: string) => void;
  setProjectsPage: (page: string) => void;
  runProjectBundleAction: (options: UnknownRecord) => Promise<unknown>;
  setProjectBundlePath: (value: unknown) => void;
  setProjectBundleOutput: (value: unknown) => void;
  refreshRuntimeStatus: () => Promise<unknown>;
  refreshHotRuntimeStatus: () => Promise<unknown>;
  refreshHotRuntimeLog: () => Promise<unknown>;
  refreshObserveRuntimeLog: () => Promise<unknown>;
  copyHotRuntimeLogView: () => Promise<unknown>;
  copyObserveRuntimeLogView: () => Promise<unknown>;
  clearHotRuntimeLogView: () => void;
  currentHotRuntimeLogService: () => string;
  currentObserveRuntimeLogService: () => string;
  hubDynamic: (key: string, replacements?: UnknownRecord) => string;
  registerCurrentBundleAsWorkload: () => Promise<unknown>;
  syncLocalControlPlaneWorkloads: () => Promise<unknown>;
  syncRemoteWorkloadCatalog: () => Promise<unknown>;
  exportHubWorkloadLibrary: () => void;
  clearHubWorkloadLibrary: () => void;
  fetchWorkflowCatalog: () => Promise<unknown>;
  refreshDesktopStatusOutput: (options?: { throwOnError: boolean }) => Promise<unknown>;
  formatHubOperatorError: (error: unknown, options?: UnknownRecord) => string;
};

declare global {
  interface Window {
    __kyuubikiHubActionStartedAt?: number;
    __kyuubikiHubLastAction?: string;
    __kyuubikiHubActionCompletedAt?: number;
    __kyuubikiHubLastCompletedAction?: string;
    __kyuubikiHubActionStatus?: "running" | HubActionOutcomeStatus;
  }
}

export function createHubActionRunner(context: HubActionRunnerContext) {
  async function invokeGuardedMutation(action: string, payload: UnknownRecord = {}): Promise<unknown> {
    return context.invokeTauri("guarded_mutation_action", {
      payload: {
        action,
        ...payload,
      },
    });
  }

  async function runAction(action: string): Promise<HubActionOutcome> {
    return runActionWithOptions(action, {});
  }

  function confirmHubDesktopAction(action: string, options: HubActionRunnerOptions): true | Promise<boolean> {
    const risk = context.directActionRisk[action] || "low";
    if (risk === "low") {
      return true;
    }

    if (risk === "sensitive" && action === "workload-clear-library") {
      return confirmHub(`Hub · ${action}\n\n${context.hubDynamic("workloadConfirmClear")}`);
    }
    if (risk === "sensitive" && action === "open-installer" && options.installerView === "services") {
      return confirmHub(`Hub → Installer · ${action}\n\n${context.hubDynamic("handoffConfirmServices")}`);
    }

    const message =
      risk === "high"
        ? `High-risk desktop action: ${action}\n\nThis can build packages or rewrite bundle outputs.\n\nContinue?`
        : `Sensitive desktop action: ${action}\n\nPlease confirm before the Hub continues.\n\nContinue?`;
    return confirmHub(message);
  }

  async function runActionWithOptions(
    action: string,
    options: HubActionRunnerOptions = {},
  ): Promise<HubActionOutcome> {
    if (context.state.isBusy) {
      window.__kyuubikiHubLastAction = action;
      window.__kyuubikiHubActionStatus = "blocked";
      context.setOperationOutput(
        `Hub is still finishing the current action. Try again after the activity state returns to idle. Requested action: ${action}`,
      );
      context.applyDesktopState(context.elements.actionState, "busy", { kind: "activity" });
      context.setEventMessage?.(context.actionMessage?.(action, "busy") ?? `busy: ignored ${action}`, "action:busy");
      return { action, status: "blocked" };
    }

    const approval = options.skipConfirmation || confirmHubDesktopAction(action, options);
    if (approval !== true && ((await approval) !== true || context.state.isBusy)) {
      window.__kyuubikiHubLastAction = action;
      window.__kyuubikiHubActionStatus = "cancelled";
      context.setOperationOutput(context.actionMessage?.(action, "cancelled") ?? `cancelled desktop action: ${action}`);
      context.applyDesktopState(context.elements.actionState, "cancelled", { kind: "activity" });
      return { action, status: "cancelled" };
    }

    context.setBusy(true, "running");
    window.__kyuubikiHubActionStartedAt = Date.now();
    window.__kyuubikiHubLastAction = action;
    window.__kyuubikiHubActionStatus = "running";
    context.setEventMessage?.(context.actionMessage?.(action, "busy") ?? `running: ${action}`, "action:running");

    try {
      let handled = false;
      let selectedProjectId: string | undefined;
      let createdBundlePath: string | undefined;
      let shownView: "services" | undefined;
      const step = options.modelStep ? { modelStep: options.modelStep } : {};
      if (action === "open-installer" && options.installerView === "services") {
        const view = await context.invokeTauri("launch_installer_gui", { view: "services", ...step });
        if (view !== "services") throw new Error("handoff:missing_view_receipt");
        shownView = view;
        handled = true;
      }
      if (action === "open-workbench" && options.existingProjectId !== undefined) {
        const id = options.existingProjectId;
        const receipt = await context.invokeTauri("launch_workbench_gui", { projectId: id, ...step });
        if (!id || receipt !== id) throw new Error("handoff:missing_receipt");
        selectedProjectId = id;
        handled = true;
      }
      if (!handled && await runHubProjectAction(action, buildHubProjectActionContext({
        invokeTauri: context.invokeTauri,
        setOperationOutput: context.setOperationOutput,
        setSection: context.setSection,
        setProjectsPage: context.setProjectsPage,
        setBusy: context.setBusy,
        runProjectBundleAction: context.runProjectBundleAction,
        currentProjectBundlePayload: () => action === "project-create" && options.bundleCreate
          ? options.bundleCreate : currentProjectBundlePayload(context.elements),
        currentProjectBundleOutputPayload: () => currentProjectBundleOutputPayload(context.elements),
        currentProjectBundleComparePayload: () => currentProjectBundleComparePayload(context.elements),
        // For the dialog, return the confirmed path; only the form owns navigation.
        setProjectBundlePath: action === "project-create" && options.bundleCreate
          ? value => { createdBundlePath = String(value); } : context.setProjectBundlePath,
        setProjectBundleOutput: context.setProjectBundleOutput,
      }))) {
        handled = true;
      }

      if (!handled && await runHubRuntimeAction(action, buildHubRuntimeActionContext({
        invokeGuardedMutation,
        setOperationOutput: context.setOperationOutput,
        refreshRuntimeStatus: context.refreshRuntimeStatus,
        refreshHotRuntimeStatus: context.refreshHotRuntimeStatus,
        refreshHotRuntimeLog: context.refreshHotRuntimeLog,
        refreshObserveRuntimeLog: context.refreshObserveRuntimeLog,
        copyHotRuntimeLogView: context.copyHotRuntimeLogView,
        copyObserveRuntimeLogView: context.copyObserveRuntimeLogView,
        clearHotRuntimeLogView: context.clearHotRuntimeLogView,
        currentHotRuntimeLogService: context.currentHotRuntimeLogService,
        currentObserveRuntimeLogService: context.currentObserveRuntimeLogService,
        hubDynamic: context.hubDynamic,
        setBusy: context.setBusy,
      }), () => context.actionMessage?.(action, "failed") ?? `Refresh failed: ${action}`)) {
        handled = true;
      }

      if (!handled && await runHubWorkloadAction(action, buildHubWorkloadActionContext({
        registerCurrentBundleAsWorkload: context.registerCurrentBundleAsWorkload,
        syncLocalControlPlaneWorkloads: context.syncLocalControlPlaneWorkloads,
        syncRemoteWorkloadCatalog: context.syncRemoteWorkloadCatalog,
        exportHubWorkloadLibrary: context.exportHubWorkloadLibrary,
        clearHubWorkloadLibrary: context.clearHubWorkloadLibrary,
        fetchWorkflowCatalog: context.fetchWorkflowCatalog,
        workloadImportInput: context.elements.workloadImportInput,
        setBusy: context.setBusy,
      }))) {
        handled = true;
      }

      if (!handled && await runHubDesktopAction(action, buildHubDesktopActionContext({
        invokeTauri: context.invokeTauri,
        setOperationOutput: context.setOperationOutput,
        setSection: context.setSection,
        setBusy: context.setBusy,
        refreshDesktopStatusOutput: context.refreshDesktopStatusOutput,
        hubDynamic: context.hubDynamic,
      }))) {
        handled = true;
      }

      if (!handled) {
        window.__kyuubikiHubActionStatus = "missing";
        context.setOperationOutput(`No Hub action handler is registered for: ${action}`);
        context.setEventMessage?.(context.actionMessage?.(action, "missing") ?? `unhandled action: ${action}`, "action:missing");
        return { action, status: "missing" };
      }

      window.__kyuubikiHubActionStatus = "completed";
      window.__kyuubikiHubActionCompletedAt = Date.now();
      window.__kyuubikiHubLastCompletedAction = action;
      context.setEventMessage?.(context.actionMessage?.(action, "completed") ?? `completed: ${action}`, "action:complete");
      return {
        action, status: "completed", ...(selectedProjectId && { selectedProjectId }),
        ...(createdBundlePath && { createdBundlePath }), ...(shownView && { shownView }),
      };
    } catch (error) {
      if (error instanceof HubCancelledAction) {
        window.__kyuubikiHubActionStatus = "cancelled";
        context.setOperationOutput(error.message);
        context.setEventMessage?.(error.message, "action:cancelled");
        return { action, status: "cancelled" };
      }
      if (options.modelStep && (error instanceof Error ? error.message : error) === "handoff:model_stopped") {
        window.__kyuubikiHubActionStatus = "cancelled";
        context.setEventMessage?.(context.hubDynamic("modelStopped"), "action:cancelled");
        return { action, status: "cancelled" };
      }
      window.__kyuubikiHubActionStatus = "failed";
      context.setOperationOutput(context.formatHubOperatorError(error, {
        actionLabel: "This desktop action",
      }));
      context.setEventMessage?.(context.actionMessage?.(action, "failed") ?? `failed: ${action}`, "action:failed");
      context.setBusy(false, "failed");
      return { action, status: "failed", ...(options.existingProjectId && {
        reason: error instanceof Error ? error.message : String(error),
      }) };
    } finally {
      if (context.state.isBusy) {
        context.setBusy(false, "idle");
      }
    }
  }

  return {
    invokeGuardedMutation,
    runAction,
    runActionWithOptions,
  };
}
