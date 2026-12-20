import { HubLocalizedError } from "./hub-operator-errors.js";
import type { HubWorkloadEntry } from "./hub-workload-library.js";
import type { HubI18nCopy } from "./hub-i18n-types.js";
import type { HubWorkloadViewState } from "./hub-state.js";
import type { createWorkloadRecovery } from "./hub-workload-recovery.js";
import { libraryHandoffView } from "./hub-library-handoff-view.js";
import { countHubUiPerf, markHubUiPerf, measureHubUiPerf } from "./hub-ui-performance.js";

type WorkloadListElements = {
  workloadLibraryList?: HTMLElement | null;
  workloadFilterButtons: HTMLElement[];
  workloadFamilyFilterButtons: HTMLElement[];
};

type RenderWorkloadFiltersParams = {
  elements: WorkloadListElements;
  state: HubWorkloadViewState;
};

type SourceBadge = [string, string];

const handoffRowKey = (entry: HubWorkloadEntry) =>
  JSON.stringify([entry.sourceKind, entry.bundlePath, entry.downloadUrl, entry.projectId]);

type RenderHubWorkloadLibraryListParams = {
  elements: WorkloadListElements;
  entries: HubWorkloadEntry[];
  state: HubWorkloadViewState;
  renderWorkloadFilters: (params?: RenderWorkloadFiltersParams) => void;
  renderEmptyHistoryState: (container: HTMLElement, message: string) => void;
  emptyMessage: string;
  filterEmptyMessage: string;
  loadError?: string;
  matchesWorkloadFilter: (entry: HubWorkloadEntry) => boolean;
  matchesWorkloadSearchQuery: (entry: HubWorkloadEntry) => boolean;
  workloadSourceBadge: (entry: HubWorkloadEntry) => SourceBadge;
  formatProjectActionTime: (value: string) => string;
  appendTextElement: (parent: HTMLElement, tagName: string, text: unknown, className?: string) => HTMLElement;
  workloadDomainLabel: (domain: string) => string;
  workloadFamilyLabel: (family: string) => string;
  workloadProvenanceLabel: (entry: HubWorkloadEntry) => string;
  setWorkloadLibraryOutput: (value: string) => void;
  hubMessage: (template: string, values?: Record<string, unknown>) => string;
  restoredWorkloadContextMessage: string;
  loadedWorkloadContextMessage: string;
  removedWorkloadMessage: string;
  renderAssistantContext: () => void;
  renderHubAssistantLocalCards: () => void;
  openWorkloadInWorkbench: (entry: HubWorkloadEntry, isCurrent: () => boolean) => Promise<string>;
  recoveryByWorkload: ReturnType<typeof createWorkloadRecovery>;
  openInstallerServices: () => Promise<"services" | "cancelled" | undefined>;
  formatHubOperatorError: (error: unknown, options?: Record<string, unknown>) => string;
  runAction: (action: string) => Promise<unknown> | unknown;
  downloadRemoteWorkloadBundle: (entry: HubWorkloadEntry) => Promise<unknown>;
  attachCurrentBundleToWorkload: (entry: HubWorkloadEntry, isCurrent: () => boolean) => Promise<unknown>;
  loadHubWorkloadLibrary: () => HubWorkloadEntry[];
  saveHubWorkloadLibrary: (entries: HubWorkloadEntry[]) => void;
  workloadIdentity: (entry: unknown) => string;
  projectBundlePath?: HTMLInputElement | null;
  workloadCatalogUrl?: HTMLInputElement | null;
  library: Record<string, string>;
  dynamic: Record<string, string>;
  handoffMessage: (key: string, values?: Record<string, unknown>) => string;
  hubI18nEn: HubI18nCopy;
  currentSearchQuery: string;
  visibleLimit?: number;
};

export function renderWorkloadFilters(params: RenderWorkloadFiltersParams): void {
  const { elements, state } = params;
  elements.workloadFilterButtons.forEach((button) => {
    const matches = button.dataset.workloadFilter === state.workloadFilter;
    button.classList.toggle("desktop-shell-button-primary", matches);
    button.classList.toggle("desktop-shell-button-ghost", !matches);
  });
  elements.workloadFamilyFilterButtons.forEach((button) => {
    const matches = button.dataset.workloadFamilyFilter === state.workloadFamilyFilter;
    button.classList.toggle("desktop-shell-button-primary", matches);
    button.classList.toggle("desktop-shell-button-ghost", !matches);
  });
}

function searchTokens(query: unknown): string[] {
  return String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean);
}

function appendHighlightedText(
  parent: HTMLElement,
  tagName: string,
  text: unknown,
  tokens: string[],
  className = "",
): HTMLElement {
  const element = document.createElement(tagName);
  element.dir = "auto";
  if (className) {
    element.className = className;
  }

  const source = String(text || "");
  if (!source) {
    element.textContent = "";
    parent.appendChild(element);
    return element;
  }

  const normalized = source.toLowerCase();
  const ranges: Array<[number, number]> = [];
  tokens.forEach((token) => {
    let from = 0;
    while (from < normalized.length) {
      const index = normalized.indexOf(token, from);
      if (index === -1) break;
      ranges.push([index, index + token.length]);
      from = index + token.length;
    }
  });

  if (!ranges.length) {
    element.textContent = source;
    parent.appendChild(element);
    return element;
  }

  ranges.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  const merged: Array<[number, number]> = [];
  ranges.forEach((range) => {
    const last = merged[merged.length - 1];
    if (!last || range[0] > last[1]) {
      merged.push([...range]);
      return;
    }
    last[1] = Math.max(last[1], range[1]);
  });

  let cursor = 0;
  merged.forEach(([start, end]) => {
    if (cursor < start) {
      element.appendChild(document.createTextNode(source.slice(cursor, start)));
    }
    const mark = document.createElement("mark");
    mark.className = "hub-search-mark";
    mark.textContent = source.slice(start, end);
    element.appendChild(mark);
    cursor = end;
  });
  if (cursor < source.length) {
    element.appendChild(document.createTextNode(source.slice(cursor)));
  }

  parent.appendChild(element);
  return element;
}

export function renderHubWorkloadLibraryList(params: RenderHubWorkloadLibraryListParams): void {
  const {
    elements,
    entries,
    state,
    renderWorkloadFilters,
    renderEmptyHistoryState,
    emptyMessage,
    filterEmptyMessage,
    matchesWorkloadFilter,
    matchesWorkloadSearchQuery,
    workloadSourceBadge,
    formatProjectActionTime,
    appendTextElement,
    workloadDomainLabel,
    workloadFamilyLabel,
    workloadProvenanceLabel,
    setWorkloadLibraryOutput,
    hubMessage,
    restoredWorkloadContextMessage,
    loadedWorkloadContextMessage,
    removedWorkloadMessage,
    renderAssistantContext,
    renderHubAssistantLocalCards,
    openWorkloadInWorkbench,
    recoveryByWorkload,
    openInstallerServices,
    formatHubOperatorError,
    runAction,
    downloadRemoteWorkloadBundle,
    attachCurrentBundleToWorkload,
    loadHubWorkloadLibrary,
    saveHubWorkloadLibrary,
    workloadIdentity,
    projectBundlePath,
    workloadCatalogUrl,
    library,
    dynamic,
    handoffMessage,
    hubI18nEn,
    currentSearchQuery,
    visibleLimit = 24,
  } = params;

  const workloadLibraryList = elements.workloadLibraryList;
  if (!workloadLibraryList) {
    return;
  }

  markHubUiPerf("workload-library-render-start");
  renderWorkloadFilters({ elements, state });
  workloadLibraryList.innerHTML = "";
  const view = libraryHandoffView(workloadLibraryList);
  if (!entries.length) {
    view.redraw([]);
    renderEmptyHistoryState(workloadLibraryList, emptyMessage);
    return;
  }

  const filteredEntries = entries.filter((entry) => matchesWorkloadFilter(entry) && matchesWorkloadSearchQuery(entry));
  if (!filteredEntries.length) {
    view.redraw([]);
    renderEmptyHistoryState(workloadLibraryList, params.loadError || filterEmptyMessage);
    return;
  }

  const tokens = searchTokens(currentSearchQuery);
  const copy = (name: string) => dynamic?.[name] || hubI18nEn.dynamic[name];
  const visibleEntries = filteredEntries.slice(0, visibleLimit);
  const fragment = document.createDocumentFragment();
  if (params.loadError) {
    const notice = document.createElement("div");
    notice.className = "desktop-shell-note";
    notice.setAttribute("role", "status");
    notice.textContent = params.loadError;
    fragment.appendChild(notice);
  }
  view.redraw(visibleEntries.map(handoffRowKey));

  visibleEntries.forEach((entry, index) => {
    const key = handoffRowKey(entry);
    const shell = document.createElement("div");
    shell.className = "hub-history-item";
    const onRowAction = (button: HTMLButtonElement, action: (isCurrent: () => boolean) => void) => {
      button.addEventListener("click", () => {
        const request = ++view.revision;
        const path = projectBundlePath?.value;
        const { projectRouteRevision } = state;
        action(() => request === view.revision && workloadLibraryList.contains(shell) &&
          path === projectBundlePath?.value && projectRouteRevision === state.projectRouteRevision);
      });
    };

    const summary = document.createElement("button");
    summary.type = "button";
    summary.className = "hub-history-item__summary desktop-shell-button-ghost";
    const [sourceLabel, sourceClass] = workloadSourceBadge(entry);
    const metaBits = [
      entry.projectId ? `${library.project} ${entry.projectId}` : "",
      entry.schema || "",
      entry.layout || "",
      entry.attachedAt ? `${library.sourceAttached} ${formatProjectActionTime(entry.attachedAt)}` : "",
      entry.downloadedAt ? `${library.sourceDownloaded} ${formatProjectActionTime(entry.downloadedAt)}` : "",
    ].filter(Boolean);
    const heading = document.createElement("div");
    heading.className = "hub-history-item__heading";
    appendHighlightedText(heading, "strong", entry.label, tokens);
    const meta = document.createElement("div");
    meta.className = "hub-history-item__meta";
    appendHighlightedText(meta, "span", sourceLabel, tokens, sourceClass);
    entry.analysisDomains.forEach((domain) => {
      appendHighlightedText(meta, "span", workloadDomainLabel(domain), tokens, "desktop-shell-chip");
    });
    entry.analysisFamilies.forEach((family) => {
      appendHighlightedText(meta, "span", workloadFamilyLabel(family), tokens, "desktop-shell-chip");
    });
    heading.appendChild(meta);
    summary.appendChild(heading);
    if (metaBits.length) appendHighlightedText(summary, "span", metaBits.join(" · "), tokens, "hub-history-item__alias");
    appendHighlightedText(summary, "span", entry.note || entry.bundlePath || entry.downloadUrl || "--", tokens);
    appendHighlightedText(summary, "span", workloadProvenanceLabel(entry), tokens, "hub-history-item__provenance");
    if (entry.thermalIntents.length) {
      appendHighlightedText(summary, "span", `${library.thermal}: ${entry.thermalIntents.join(", ")}`, tokens, "desktop-shell-note");
    }
    onRowAction(summary, () => {
      if (entry.bundlePath) {
        if (projectBundlePath) {
          projectBundlePath.value = entry.bundlePath;
        }
      }
      if (entry.downloadUrl && workloadCatalogUrl) {
        workloadCatalogUrl.value = entry.downloadUrl;
      }
      setWorkloadLibraryOutput(hubMessage(restoredWorkloadContextMessage, { label: entry.label }));
      renderAssistantContext();
      renderHubAssistantLocalCards();
    });

    const controls = document.createElement("div");
    controls.className = "hub-history-item__controls";

    const useButton = document.createElement("button");
    useButton.type = "button";
    useButton.disabled = !entry.bundlePath;
    useButton.className = "desktop-shell-button-ghost";
    useButton.textContent = copy("workloadUse");
    onRowAction(useButton, () => {
      if (entry.bundlePath) {
        if (projectBundlePath) {
          projectBundlePath.value = entry.bundlePath;
        }
      }
      setWorkloadLibraryOutput(hubMessage(loadedWorkloadContextMessage, { label: entry.label }));
      renderAssistantContext();
      renderHubAssistantLocalCards();
    });

    const workbenchButton = document.createElement("button");
    workbenchButton.type = "button";
    workbenchButton.className = "desktop-shell-button-ghost";
    const handoffNote = document.createElement("div");
    handoffNote.className = "desktop-shell-note";
    handoffNote.setAttribute("role", "status");
    handoffNote.id = `workload-handoff-note-${index}`;
    workbenchButton.setAttribute("aria-describedby", handoffNote.id);
    const checkServices = document.createElement("button");
    checkServices.type = "button";
    checkServices.setAttribute("aria-describedby", handoffNote.id);
    checkServices.className = "desktop-shell-button-ghost";
    checkServices.textContent = copy("handoffCheckServices");
    // Rebuild guidance from the durable stage, not a message in the previous locale.
    const restoredStage = recoveryByWorkload.get(entry);
    let lastNote = !entry.bundlePath || !entry.projectId ? copy("handoffAttachFirst")
      : restoredStage === "visited" ? hubMessage(copy("handoffServicesOpened"), { id: entry.projectId })
      : restoredStage === "needed" ? hubMessage(copy("handoffLibraryUnavailable"), { id: entry.projectId })
      : "";
    const paintNote = (message: string) => {
      if (handoffNote.textContent !== message) handoffNote.textContent = message;
    };
    const setNote = (message: string) => {
      lastNote = message;
      if (view.pending?.key !== key) paintNote(message);
    };
    const syncRecovery = () => {
      const stage = recoveryByWorkload.get(entry);
      workbenchButton.textContent = stage === "visited"
        ? hubMessage(copy("handoffResume"), { id: entry.projectId }) : copy("handoffLaunch");
      const active = view.pending?.key === key ? view.pending.action : null;
      workbenchButton.disabled = !!view.pending || !entry.bundlePath || !entry.projectId;
      checkServices.disabled = !!view.pending;
      for (const [button, busy, primary] of [
        [workbenchButton, active === "workbench", stage === "visited"],
        [checkServices, active === "services", stage === "needed"],
      ] as const) {
        button.setAttribute("aria-busy", String(busy));
        button.className = primary ? "desktop-shell-button-primary" : "desktop-shell-button-ghost";
      }
      paintNote(active ? (active === "services" ? checkServices.textContent : workbenchButton.textContent) + "…" : lastNote);
      if (!stage) checkServices.remove();
      else if (workbenchButton.nextElementSibling !== checkServices) workbenchButton.after(checkServices);
    };
    const showRecoveryNote = (message: string, isCurrent: () => boolean) => {
      if (isCurrent()) {
        view.rows.get(key)?.note(message);
        setWorkloadLibraryOutput(message);
      } else {
        setNote(message);
      }
    };
    const onHandoff = (button: HTMLButtonElement, kind: "services" | "workbench",
      perform: (isCurrent: () => boolean) => Promise<void>) => {
      button.addEventListener("click", () => {
        if (button.disabled || !workloadLibraryList.contains(shell)) return;
        const path = projectBundlePath?.value;
        const route = state.projectRouteRevision;
        void view.run(key, kind, () => path === projectBundlePath?.value && route === state.projectRouteRevision, perform);
      });
    };
    onHandoff(checkServices, "services", isCurrent =>
      openInstallerServices().then(page => {
        if (page === "cancelled") {
          showRecoveryNote(handoffMessage("handoffServicesCancelled"), isCurrent);
          return;
        }
        if (page !== "services") throw new HubLocalizedError(handoffMessage("handoffServicesUnconfirmed"));
        if (!isCurrent()) return;
        recoveryByWorkload.set(entry, "visited");
        showRecoveryNote(handoffMessage("handoffServicesOpened", { id: entry.projectId }), isCurrent);
      }).catch(error => showRecoveryNote(formatHubOperatorError(error, { actionLabel: handoffMessage("handoffCheckServices") }), isCurrent)));
    onHandoff(workbenchButton, "workbench", isCurrent =>
      openWorkloadInWorkbench(entry, isCurrent).then(message => {
        if (isCurrent()) recoveryByWorkload.delete(entry);
        showRecoveryNote(message, isCurrent);
      }).catch((error) => {
        if (isCurrent() && error instanceof Error && error.cause === "handoff:catalog_unavailable") {
          if (!recoveryByWorkload.get(entry)) recoveryByWorkload.set(entry, "needed");
        }
        const message = formatHubOperatorError(error, {
          actionLabel: handoffMessage("handoffLaunch"),
        });
        showRecoveryNote(message, isCurrent);
      }));

    const inspectButton = document.createElement("button");
    inspectButton.type = "button";
    inspectButton.className = "desktop-shell-button-ghost";
    inspectButton.textContent = copy("workloadInspect");
    inspectButton.disabled = !entry.bundlePath;
    onRowAction(inspectButton, () => {
      if (entry.bundlePath) {
        if (projectBundlePath) {
          projectBundlePath.value = entry.bundlePath;
        }
        void runAction("project-inspect");
      }
    });

    const validateButton = document.createElement("button");
    validateButton.type = "button";
    validateButton.className = "desktop-shell-button-ghost";
    validateButton.textContent = copy("workloadValidate");
    validateButton.disabled = !entry.bundlePath;
    onRowAction(validateButton, () => {
      if (entry.bundlePath) {
        if (projectBundlePath) {
          projectBundlePath.value = entry.bundlePath;
        }
        void runAction("project-validate");
      }
    });

    const downloadButton = document.createElement("button");
    downloadButton.type = "button";
    downloadButton.className = "desktop-shell-button-ghost";
    downloadButton.textContent = copy("workloadDownload");
    downloadButton.disabled = !entry.downloadUrl;
    onRowAction(downloadButton, () => {
      void downloadRemoteWorkloadBundle(entry).catch((error) => {
        setWorkloadLibraryOutput(formatHubOperatorError(error, {
          actionLabel: handoffMessage("workloadDownload"),
        }));
      });
    });

    const attachButton = document.createElement("button");
    attachButton.type = "button";
    attachButton.className = "desktop-shell-button-ghost";
    const attachKey = entry.bundlePath ? "workloadReattach" : "workloadAttach";
    attachButton.textContent = copy(attachKey);
    onRowAction(attachButton, isCurrent => {
      void attachCurrentBundleToWorkload(entry, isCurrent).catch((error) => {
        const message = formatHubOperatorError(error, {
          actionLabel: handoffMessage(attachKey),
        });
        setNote(message);
        if (isCurrent()) setWorkloadLibraryOutput(message);
      });
    });

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "desktop-shell-button-ghost";
    removeButton.textContent = copy("workloadRemove");
    onRowAction(removeButton, () => {
      const next = loadHubWorkloadLibrary().filter((candidate) => workloadIdentity(candidate) !== workloadIdentity(entry));
      saveHubWorkloadLibrary(next);
      setWorkloadLibraryOutput(hubMessage(removedWorkloadMessage, { label: entry.label }));
    });

    controls.append(useButton, workbenchButton, inspectButton, validateButton, downloadButton, attachButton, removeButton);
    view.rows.set(key, { refresh: syncRecovery, note: setNote });
    syncRecovery();
    shell.append(summary, controls, handoffNote);
    fragment.appendChild(shell);
  });

  if (filteredEntries.length > visibleEntries.length) {
    countHubUiPerf("workload-library-overflow-renders");
    countHubUiPerf("workload-library-hidden-items", filteredEntries.length - visibleEntries.length);
    const overflow = document.createElement("div");
    overflow.className = "desktop-shell-note";
    overflow.textContent = hubMessage(copy("workloadMore"), { shown: visibleEntries.length, count: filteredEntries.length });
    fragment.appendChild(overflow);
  }

  workloadLibraryList.appendChild(fragment);
  measureHubUiPerf("workload-library-render", "workload-library-render-start");
}
