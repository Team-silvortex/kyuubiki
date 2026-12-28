import { HubCancelledAction, HubLocalizedError } from "./hub-operator-errors.js";
import { renderHubWorkloadLibraryList, renderWorkloadFilters as renderWorkloadFiltersModule } from "./hub-workload-list.js";
import {
  attachCurrentBundleToWorkload as attachCurrentBundleToWorkloadModule,
  clearHubWorkloadLibrary as clearHubWorkloadLibraryModule,
  currentWorkloadLibrarySearchQuery as currentWorkloadLibrarySearchQueryModule,
  downloadRemoteWorkloadBundle as downloadRemoteWorkloadBundleModule,
  exportHubWorkloadLibrary as exportHubWorkloadLibraryModule,
  importHubWorkloadLibrary as importHubWorkloadLibraryModule,
  matchesWorkloadFamilyFilter as matchesWorkloadFamilyFilterModule,
  matchesWorkloadFilter as matchesWorkloadFilterModule,
  matchesWorkloadSearchQuery as matchesWorkloadSearchQueryModule,
  openWorkloadInWorkbench as openWorkloadInWorkbenchModule,
  registerCurrentBundleAsWorkload as registerCurrentBundleAsWorkloadModule,
  saveHubWorkloadLibrary as saveHubWorkloadLibraryModule,
  syncLocalControlPlaneWorkloads as syncLocalControlPlaneWorkloadsModule,
  syncRemoteWorkloadCatalog as syncRemoteWorkloadCatalogModule,
} from "./hub-workload-runtime.js";
import type { HubCatalogValidation, HubWorkloadEntry } from "./hub-workload-library.js";
import type { HubI18nRegistry } from "./hub-i18n-types.js";
import type { HubWorkloadViewState } from "./hub-state.js";
import { createWorkloadRecovery } from "./hub-workload-recovery.js";

type HubWorkloadPanelElements = {
  projectBundlePath?: HTMLInputElement | null;
  workloadCatalogUrl?: HTMLInputElement | null;
  workloadLibrarySearch?: HTMLInputElement | null;
  workloadLabel?: HTMLInputElement | null;
  workloadLibraryList?: HTMLElement | null;
  workloadFilterButtons: HTMLElement[];
  workloadFamilyFilterButtons: HTMLElement[];
};

type HubWorkloadPanelContext = {
  appendTextElement: (parent: HTMLElement, tagName: string, text: unknown, className?: string) => HTMLElement;
  downloadHubBlob: (filename: string, blob: Blob) => void;
  downloadHubJson: (filename: string, payload: unknown) => void;
  elements: HubWorkloadPanelElements;
  ensureDefaultWorkloadCatalogUrl: (persist?: boolean) => string;
  ensureRemoteHostTrust: (url: string | undefined, actionLabel: string) => boolean | Promise<boolean>;
  formatHubOperatorError: (error: unknown, options?: Record<string, unknown>) => string;
  formatProjectActionTime: (value: string) => string;
  hubCopy: () => Record<string, any>;
  hubI18n: HubI18nRegistry;
  hubMessage: (template: string, values?: Record<string, unknown>) => string;
  inferDownloadFilename: (url: string | undefined) => string;
  invokeTauri: (command: string, args?: Record<string, unknown>) => Promise<string>;
  loadHubWorkloadLibrary: () => HubWorkloadEntry[];
  localizedWorkloadFamilyFilterLabel: (family: string) => string;
  localizedWorkloadFilterLabel: (filter: string) => string;
  mergeHubWorkloadLibrary: (existing: unknown[], incoming: unknown[]) => HubWorkloadEntry[];
  normalizeHubWorkloadEntry: (entry: unknown) => HubWorkloadEntry | null;
  normalizeRemoteWorkloadCatalogPayload: (payload: unknown, url: string) => HubWorkloadEntry[];
  persistHubWorkloadLibrary: (entries: HubWorkloadEntry[]) => void;
  projectSummaryFromInspectPayload: (raw: string) => Record<string, unknown>;
  renderAssistantContext: () => void;
  renderEmptyHistoryState: (container: HTMLElement, message: string) => void;
  renderHubAssistantLocalCards: () => void;
  runAction: (action: string) => Promise<unknown>;
  openEditableProject: (id: string) => Promise<unknown>;
  openInstallerServices: () => Promise<"services" | "cancelled" | undefined>;
  setWorkloadLibraryOutput: (value: string) => void;
  state: HubWorkloadViewState;
  validateHubCatalogUrl: (value: unknown) => HubCatalogValidation;
  validateRemoteWorkloadCatalogPayload: (payload: unknown) => HubCatalogValidation;
  workloadDomainLabel: (domain: string, labels: Record<string, string>) => string;
  workloadFamilyLabel: (family: string, labels: Record<string, string>) => string;
  workloadIdentity: (entry: unknown) => string;
  workloadProvenanceLabel: (entry: HubWorkloadEntry, labels: Record<string, string>) => string;
  workloadSourceBadge: (entry: HubWorkloadEntry, labels: Record<string, string>) => [string, string];
};

type HubWorkloadPanelApi = {
  lookupLibraryProject: (projectId: string) => "found" | "not_found" | "loading" | "load_failed";
  clearHubWorkloadLibrary: () => void;
  exportHubWorkloadLibrary: () => void;
  importHubWorkloadLibrary: (file?: File | null) => Promise<void>;
  registerCurrentBundleAsWorkload: () => Promise<void>;
  renderHubWorkloadLibrary: () => void;
  saveHubWorkloadLibrary: (entries: HubWorkloadEntry[]) => void;
  syncLocalControlPlaneWorkloads: () => Promise<void>;
  syncRemoteWorkloadCatalog: (urlOverride?: string) => Promise<void>;
};

export function createHubWorkloadPanel(context: HubWorkloadPanelContext): HubWorkloadPanelApi {
  let phase: "ready" | "loading" | "load_failed" = "ready";
  function snapshot() {
    // A failed refresh is not proof that a project is missing. Keep readable local
    // rows available for manual use, but never report a definitive lookup result.
    if (phase === "loading") return { phase, entries: [] };
    try {
      return { phase, entries: context.loadHubWorkloadLibrary() };
    } catch {
      return { phase: "load_failed" as const, entries: [] };
    }
  }

  function lookupLibraryProject(projectId: string) {
    const data = snapshot();
    if (data.phase !== "ready") return data.phase;
    return data.entries.some(entry => entry.projectId === projectId) ? "found" : "not_found";
  }

  async function load(action: () => Promise<void>) {
    if (phase === "loading") throw new HubLocalizedError(workloadRuntimeContext().handoffMessage("managedWorkloadsLoading"));
    const previous = phase;
    phase = "loading";
    try {
      renderHubWorkloadLibrary();
      await action();
      phase = "ready";
    } catch (error) {
      phase = error instanceof HubCancelledAction ? previous : "load_failed";
      throw error;
    } finally {
      renderHubWorkloadLibrary();
    }
  }
  const workloadRuntimeContext = () => ({
    downloadHubBlob: context.downloadHubBlob,
    downloadHubJson: context.downloadHubJson,
    elements: context.elements,
    ensureDefaultWorkloadCatalogUrl: context.ensureDefaultWorkloadCatalogUrl,
    ensureRemoteHostTrust: (url: string | undefined, action: "download" | "sync") => {
      const { library, dynamic } = context.hubCopy();
      return context.ensureRemoteHostTrust(url, action === "download" ? dynamic.workloadDownload : library.syncRemote);
    },
    inferDownloadFilename: context.inferDownloadFilename,
    invokeTauri: context.invokeTauri,
    handoffMessage: (key: string, values: Record<string, unknown> = {}) =>
      context.hubMessage(context.hubCopy().dynamic?.[key] || context.hubI18n.en.dynamic[key], values),
    loadHubWorkloadLibrary: context.loadHubWorkloadLibrary,
    mergeHubWorkloadLibrary: context.mergeHubWorkloadLibrary,
    normalizeHubWorkloadEntry: context.normalizeHubWorkloadEntry,
    persistHubWorkloadLibrary: context.persistHubWorkloadLibrary,
    projectSummaryFromInspectPayload: context.projectSummaryFromInspectPayload,
    renderAssistantContext: context.renderAssistantContext,
    renderHubAssistantLocalCards: context.renderHubAssistantLocalCards,
    renderHubWorkloadLibrary,
    openEditableProject: context.openEditableProject,
    saveHubWorkloadLibrary,
    setWorkloadLibraryOutput: context.setWorkloadLibraryOutput,
    state: context.state,
    validateHubCatalogUrl: context.validateHubCatalogUrl,
    validateRemoteWorkloadCatalogPayload: context.validateRemoteWorkloadCatalogPayload,
    normalizeRemoteWorkloadCatalogPayload: context.normalizeRemoteWorkloadCatalogPayload,
    workloadIdentity: context.workloadIdentity,
  });

  async function downloadRemoteWorkloadBundle(entry: HubWorkloadEntry): Promise<void> {
    return downloadRemoteWorkloadBundleModule(workloadRuntimeContext(), entry);
  }

  let handoffBusy = false;
  const recoveryByWorkload = createWorkloadRecovery();
  async function handoff<T>(action: () => Promise<T>): Promise<T> {
    if (handoffBusy) throw new HubLocalizedError(workloadRuntimeContext().handoffMessage("handoffBusy"));
    handoffBusy = true;
    try { return await action(); } finally { handoffBusy = false; }
  }

  function openWorkloadInWorkbench(entry: HubWorkloadEntry, isCurrent: () => boolean): Promise<string> {
    return handoff(() => openWorkloadInWorkbenchModule(workloadRuntimeContext(), entry, isCurrent));
  }

  async function attachCurrentBundleToWorkload(entry: HubWorkloadEntry, isCurrent: () => boolean): Promise<void> {
    return handoff(() => attachCurrentBundleToWorkloadModule(workloadRuntimeContext(), entry, isCurrent));
  }

  function saveHubWorkloadLibrary(entries: HubWorkloadEntry[]): void {
    return saveHubWorkloadLibraryModule(workloadRuntimeContext(), entries);
  }

  function matchesWorkloadFilter(entry: HubWorkloadEntry): boolean {
    return matchesWorkloadFilterModule(workloadRuntimeContext(), entry);
  }

  function matchesWorkloadFamilyFilter(entry: HubWorkloadEntry): boolean {
    return matchesWorkloadFamilyFilterModule(workloadRuntimeContext(), entry);
  }

  function currentWorkloadLibrarySearchQuery(): string {
    return currentWorkloadLibrarySearchQueryModule(workloadRuntimeContext());
  }

  function renderWorkloadFilters(): void {
    return renderWorkloadFiltersModule({
      elements: context.elements,
      state: context.state,
    });
  }

  function renderHubWorkloadLibrary(): void {
    const { phase: status, entries } = snapshot();
    const { library, dynamic } = context.hubCopy();
    if (status === "ready") recoveryByWorkload.reconcile(entries);
    const list = context.elements.workloadLibraryList;
    if (list) {
      list.dataset.loadState = status;
      list.dataset.empty = String(status === "ready" && entries.length === 0);
      list.setAttribute("aria-busy", String(status === "loading"));
    }
    const loadError = status === "load_failed"
      ? dynamic?.managedWorkloadsLoadFailed || context.hubI18n.en.dynamic.managedWorkloadsLoadFailed
      : "";
    if (status !== "ready" && !entries.length) {
      const key = status === "loading" ? "managedWorkloadsLoading" : "managedWorkloadsLoadFailed";
      if (list) {
        list.replaceChildren();
        context.renderEmptyHistoryState(list, dynamic?.[key] || context.hubI18n.en.dynamic[key]);
      }
      return;
    }
    const domainLabel = context.localizedWorkloadFilterLabel(context.state.workloadFilter);
    const familyLabel = context.localizedWorkloadFamilyFilterLabel(context.state.workloadFamilyFilter);
    const query = currentWorkloadLibrarySearchQuery();
    const runtime = workloadRuntimeContext();
    const domain = (id: string) => context.workloadDomainLabel(id, library);
    const family = (id: string) => context.workloadFamilyLabel(id, library);

    return renderHubWorkloadLibraryList({
      elements: context.elements,
      entries,
      state: context.state,
      renderWorkloadFilters,
      renderEmptyHistoryState: context.renderEmptyHistoryState,
      emptyMessage:
        dynamic?.managedWorkloadsEmpty
        || context.hubI18n.en.dynamic?.managedWorkloadsEmpty
        || "No managed workloads yet. Register a current bundle or sync a remote catalog.",
      loadError,
      filterEmptyMessage: context.hubMessage(
        dynamic?.managedWorkloadsFilterEmpty
          || context.hubI18n.en.dynamic?.managedWorkloadsFilterEmpty
          || "No workloads match {domain} / {family} for \"{query}\".",
        {
          domain: domainLabel,
          family: familyLabel,
          query: query || "--",
        },
      ),
      matchesWorkloadFilter,
      matchesWorkloadSearchQuery: entry => !query || matchesWorkloadSearchQueryModule(runtime, entry,
        [...entry.analysisDomains.map(domain), ...entry.analysisFamilies.map(family)]),
      workloadSourceBadge: entry => context.workloadSourceBadge(entry, library),
      formatProjectActionTime: context.formatProjectActionTime,
      appendTextElement: context.appendTextElement,
      workloadDomainLabel: domain,
      workloadFamilyLabel: family,
      workloadProvenanceLabel: entry => context.workloadProvenanceLabel(entry, library),
      currentSearchQuery: query,
      setWorkloadLibraryOutput: context.setWorkloadLibraryOutput,
      hubMessage: context.hubMessage,
      restoredWorkloadContextMessage:
        dynamic?.restoredWorkloadContext
        || context.hubI18n.en.dynamic?.restoredWorkloadContext
        || "restored workload context for {label}",
      loadedWorkloadContextMessage:
        dynamic?.loadedWorkloadContext
        || context.hubI18n.en.dynamic?.loadedWorkloadContext
        || "loaded {label} into the bundle path",
      removedWorkloadMessage:
        dynamic?.removedWorkload
        || context.hubI18n.en.dynamic?.removedWorkload
        || "removed {label} from the workload library",
      renderAssistantContext: context.renderAssistantContext,
      renderHubAssistantLocalCards: context.renderHubAssistantLocalCards,
      openWorkloadInWorkbench,
      recoveryByWorkload,
      openInstallerServices: () => handoff(context.openInstallerServices),
      formatHubOperatorError: context.formatHubOperatorError,
      runAction: context.runAction,
      downloadRemoteWorkloadBundle,
      attachCurrentBundleToWorkload,
      loadHubWorkloadLibrary: context.loadHubWorkloadLibrary,
      saveHubWorkloadLibrary,
      workloadIdentity: context.workloadIdentity,
      projectBundlePath: context.elements.projectBundlePath,
      workloadCatalogUrl: context.elements.workloadCatalogUrl,
      library, dynamic,
      handoffMessage: runtime.handoffMessage,
      hubI18nEn: context.hubI18n.en,
    });
  }

  async function registerCurrentBundleAsWorkload(): Promise<void> {
    return load(() => registerCurrentBundleAsWorkloadModule(workloadRuntimeContext()));
  }

  async function syncRemoteWorkloadCatalog(urlOverride = ""): Promise<void> {
    return load(() => syncRemoteWorkloadCatalogModule(workloadRuntimeContext(), urlOverride));
  }

  async function syncLocalControlPlaneWorkloads(): Promise<void> {
    return load(() => syncLocalControlPlaneWorkloadsModule(workloadRuntimeContext()));
  }

  function exportHubWorkloadLibrary(): void {
    return exportHubWorkloadLibraryModule(workloadRuntimeContext());
  }

  async function importHubWorkloadLibrary(file?: File | null): Promise<void> {
    if (file) return load(() => importHubWorkloadLibraryModule(workloadRuntimeContext(), file));
  }

  function clearHubWorkloadLibrary(): void {
    if (phase === "loading") throw new HubLocalizedError(workloadRuntimeContext().handoffMessage("managedWorkloadsLoading"));
    clearHubWorkloadLibraryModule(workloadRuntimeContext());
    phase = "ready";
    renderHubWorkloadLibrary();
  }

  return {
    lookupLibraryProject,
    clearHubWorkloadLibrary,
    exportHubWorkloadLibrary,
    importHubWorkloadLibrary,
    registerCurrentBundleAsWorkload,
    renderHubWorkloadLibrary,
    saveHubWorkloadLibrary,
    syncLocalControlPlaneWorkloads,
    syncRemoteWorkloadCatalog,
  };
}
