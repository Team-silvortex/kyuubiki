import type { HubCatalogValidation, HubWorkloadEntry } from "./hub-workload-library.js";
import type { HubWorkloadViewState } from "./hub-state.js";

type HubWorkloadElements = {
  projectBundlePath?: HTMLInputElement | null;
  workloadCatalogUrl?: HTMLInputElement | null;
  workloadLibrarySearch?: HTMLInputElement | null;
  workloadLabel?: HTMLInputElement | null;
};

type ProjectBundleSummary = {
  projectId?: unknown;
  projectName?: unknown;
  schema?: unknown;
  layout?: unknown;
  modelCount?: unknown;
  versionCount?: unknown;
  jobCount?: unknown;
  resultCount?: unknown;
  analysisDomains?: unknown;
  analysisFamilies?: unknown;
  thermalIntents?: unknown;
};

type HubWorkloadRuntimeContext = {
  downloadHubBlob: (filename: string, blob: Blob) => void;
  downloadHubJson: (filename: string, payload: unknown) => void;
  elements: HubWorkloadElements;
  ensureDefaultWorkloadCatalogUrl: (persist?: boolean) => string;
  ensureRemoteHostTrust: (url: string | undefined, actionLabel: string) => boolean;
  inferDownloadFilename: (url: string | undefined) => string;
  invokeTauri: (command: string, args?: Record<string, unknown>) => Promise<string>;
  handoffMessage: (key: string, values?: Record<string, unknown>) => string;
  loadHubWorkloadLibrary: () => HubWorkloadEntry[];
  mergeHubWorkloadLibrary: (existing: unknown[], incoming: unknown[]) => HubWorkloadEntry[];
  normalizeHubWorkloadEntry: (entry: unknown) => HubWorkloadEntry | null;
  normalizeRemoteWorkloadCatalogPayload: (payload: unknown, url: string) => HubWorkloadEntry[];
  persistHubWorkloadLibrary: (entries: HubWorkloadEntry[]) => void;
  projectSummaryFromInspectPayload: (raw: string) => ProjectBundleSummary;
  renderAssistantContext: () => void;
  renderHubAssistantLocalCards: () => void;
  renderHubWorkloadLibrary: () => void;
  openEditableProject: (id: string) => Promise<unknown>;
  saveHubWorkloadLibrary: (entries: HubWorkloadEntry[]) => void;
  setWorkloadLibraryOutput: (value: string) => void;
  state: HubWorkloadViewState;
  validateHubCatalogUrl: (value: unknown) => HubCatalogValidation;
  validateRemoteWorkloadCatalogPayload: (payload: unknown) => HubCatalogValidation;
  workloadIdentity: (entry: unknown) => string;
};

function asEntryList(entries: unknown[]): HubWorkloadEntry[] {
  return entries.filter((entry): entry is HubWorkloadEntry => Boolean(entry));
}

function asRecord(value: unknown): Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function markHubWorkloadDownloaded(context: HubWorkloadRuntimeContext, entry: HubWorkloadEntry): void {
  const next = context.loadHubWorkloadLibrary().map((candidate) => {
    if (context.workloadIdentity(candidate) !== context.workloadIdentity(entry)) {
      return candidate;
    }

    return {
      ...candidate,
      downloadedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });
  context.saveHubWorkloadLibrary(next);
}

export function updateHubWorkloadEntry(
  context: HubWorkloadRuntimeContext,
  entry: HubWorkloadEntry,
  updater: (entry: HubWorkloadEntry) => unknown,
): void {
  const next = context.loadHubWorkloadLibrary()
    .map((candidate) => {
      if (context.workloadIdentity(candidate) !== context.workloadIdentity(entry)) {
        return candidate;
      }

      return context.normalizeHubWorkloadEntry(
        updater({
          ...candidate,
        }),
      );
    })
    .filter((candidate): candidate is HubWorkloadEntry => Boolean(candidate));
  context.saveHubWorkloadLibrary(next);
}

export async function downloadRemoteWorkloadBundle(
  context: HubWorkloadRuntimeContext,
  entry: HubWorkloadEntry,
): Promise<void> {
  const validation = context.validateHubCatalogUrl(entry.downloadUrl || "");
  if (!validation.ok) {
    throw new Error(validation.reason);
  }
  const normalizedUrl = validation.normalized || "";

  if (!context.ensureRemoteHostTrust(normalizedUrl, "This workload download")) {
    throw new Error("workload download cancelled before contacting the remote host");
  }

  const response = await fetch(normalizedUrl);
  if (!response.ok) {
    throw new Error(`bundle download failed (${response.status})`);
  }

  const blob = await response.blob();
  const filename = context.inferDownloadFilename(normalizedUrl);
  context.downloadHubBlob(filename, blob);
  markHubWorkloadDownloaded(context, entry);
  context.setWorkloadLibraryOutput(`downloaded ${entry.label} as ${filename}`);
}

async function inspectWorkloadTarget(context: HubWorkloadRuntimeContext, entry: HubWorkloadEntry, path: string) {
  const inputBefore = context.elements.projectBundlePath?.value;
  const { activeSection, projectsPage, projectRouteRevision } = context.state;
  const identity = context.workloadIdentity(entry);
  const raw = await context.invokeTauri("project_bundle_inspect", { payload: { path } });
  const summary = context.projectSummaryFromInspectPayload(raw);
  if (typeof summary.projectId !== "string" || !summary.projectId.trim() ||
      (entry.projectId && summary.projectId !== entry.projectId)) {
    throw new Error(context.handoffMessage("handoffWrongId", { expected: entry.projectId || "--", actual: summary.projectId || "--" }));
  }
  if (context.state.projectRouteRevision !== projectRouteRevision ||
      context.state.activeSection !== activeSection || context.state.projectsPage !== projectsPage ||
      context.elements.projectBundlePath?.value !== inputBefore ||
      !context.loadHubWorkloadLibrary().some(current => context.workloadIdentity(current) === identity)) {
    throw new Error(context.handoffMessage("handoffChanged"));
  }
  return summary;
}

export async function openWorkloadInWorkbench(
  context: HubWorkloadRuntimeContext,
  entry: HubWorkloadEntry,
  isCurrent: () => boolean,
): Promise<string> {
  if (!entry.bundlePath || !entry.projectId) throw new Error(context.handoffMessage("handoffAttachFirst"));
  await inspectWorkloadTarget(context, entry, entry.bundlePath);
  if (!isCurrent()) throw new Error(context.handoffMessage("handoffChanged"));

  const result = asRecord(await context.openEditableProject(entry.projectId));
  if (result.action !== "open-workbench" || result.status !== "completed" || result.selectedProjectId !== entry.projectId) {
    if (result.action === "open-workbench" && result.status === "failed") {
      if (result.reason === "handoff:project_not_found") throw new Error(context.handoffMessage("handoffNotFound", { id: entry.projectId }));
      if (result.reason === "handoff:catalog_unavailable") {
        throw new Error(context.handoffMessage("handoffLibraryUnavailable", { id: entry.projectId }), { cause: result.reason });
      }
    }
    throw new Error(context.handoffMessage("handoffUnconfirmed", { id: entry.projectId,
      reason: result.reason || (result.status === "completed" ? "handoff:missing_receipt" : result.status) || "--" }));
  }
  return context.handoffMessage("handoffSelected", { id: entry.projectId });
}

export async function attachCurrentBundleToWorkload(
  context: HubWorkloadRuntimeContext,
  entry: HubWorkloadEntry,
  isCurrent: () => boolean,
): Promise<void> {
  const bundlePath = String(context.elements.projectBundlePath?.value || "").trim();
  if (!bundlePath) {
    throw new Error("Fill in the current bundle path before attaching it to this workload.");
  }

  const summary = await inspectWorkloadTarget(context, entry, bundlePath);
  if (!isCurrent()) throw new Error(context.handoffMessage("handoffChanged"));
  updateHubWorkloadEntry(context, entry, (candidate) => ({
    ...candidate,
    bundlePath,
    projectId: summary.projectId || candidate.projectId,
    projectName: summary.projectName || candidate.projectName,
    schema: summary.schema || candidate.schema,
    layout: summary.layout || candidate.layout,
    modelCount: summary.modelCount,
    versionCount: summary.versionCount,
    jobCount: summary.jobCount,
    resultCount: summary.resultCount,
    analysisDomains: summary.analysisDomains,
    analysisFamilies: summary.analysisFamilies,
    thermalIntents: summary.thermalIntents,
    attachedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));
  context.setWorkloadLibraryOutput(`attached local bundle ${bundlePath} to ${entry.label}`);
}

export function saveHubWorkloadLibrary(
  context: HubWorkloadRuntimeContext,
  entries: HubWorkloadEntry[],
): void {
  context.persistHubWorkloadLibrary(entries);
  context.renderHubWorkloadLibrary();
}

export function matchesWorkloadFamilyFilter(
  context: HubWorkloadRuntimeContext,
  entry: HubWorkloadEntry,
): boolean {
  if (context.state.workloadFamilyFilter === "all") {
    return true;
  }
  return entry.analysisFamilies.includes(context.state.workloadFamilyFilter);
}

export function matchesWorkloadFilter(context: HubWorkloadRuntimeContext, entry: HubWorkloadEntry): boolean {
  if (context.state.workloadFilter === "all") {
    return matchesWorkloadFamilyFilter(context, entry);
  }
  return entry.analysisDomains.includes(context.state.workloadFilter) && matchesWorkloadFamilyFilter(context, entry);
}

export function currentWorkloadLibrarySearchQuery(context: HubWorkloadRuntimeContext): string {
  return String(context.elements.workloadLibrarySearch?.value || "").trim().toLowerCase();
}

export function matchesWorkloadSearchQuery(
  context: HubWorkloadRuntimeContext,
  entry: HubWorkloadEntry,
): boolean {
  const query = currentWorkloadLibrarySearchQuery(context);
  if (!query) {
    return true;
  }

  const haystack = [
    entry.label,
    entry.note,
    entry.bundlePath,
    entry.downloadUrl,
    entry.projectId,
    entry.projectName,
    entry.schema,
    entry.layout,
    ...(Array.isArray(entry.analysisDomains) ? entry.analysisDomains : []),
    ...(Array.isArray(entry.analysisFamilies) ? entry.analysisFamilies : []),
    ...(Array.isArray(entry.thermalIntents) ? entry.thermalIntents : []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return query
    .split(/\s+/u)
    .filter(Boolean)
    .every((token) => haystack.includes(token));
}

export async function registerCurrentBundleAsWorkload(context: HubWorkloadRuntimeContext): Promise<void> {
  const bundlePath = String(context.elements.projectBundlePath?.value || "").trim();
  if (!bundlePath) {
    throw new Error("Fill in a bundle path before registering a workload.");
  }

  const inspectRaw = await context.invokeTauri("project_bundle_inspect", { payload: { path: bundlePath } });
  const summary = context.projectSummaryFromInspectPayload(inspectRaw);
  const note = String(context.elements.workloadLabel?.value || "").trim();
  const entry = context.normalizeHubWorkloadEntry({
    label: note || summary.projectName || summary.projectId || bundlePath,
    note: note || `Registered from local bundle ${bundlePath}`,
    sourceKind: "local-bundle",
    sourceLabel: "Hub local registration",
    bundlePath,
    projectId: summary.projectId,
    projectName: summary.projectName,
    schema: summary.schema,
    layout: summary.layout,
    modelCount: summary.modelCount,
    versionCount: summary.versionCount,
    jobCount: summary.jobCount,
    resultCount: summary.resultCount,
    analysisDomains: summary.analysisDomains,
    analysisFamilies: summary.analysisFamilies,
    thermalIntents: summary.thermalIntents,
  });
  if (!entry) {
    throw new Error("Current bundle could not be normalized into a workload entry.");
  }

  const next = context.mergeHubWorkloadLibrary(context.loadHubWorkloadLibrary(), [entry]);
  context.saveHubWorkloadLibrary(next);
  context.setWorkloadLibraryOutput(`registered ${entry.label} in the workload library`);
}

export async function syncRemoteWorkloadCatalog(
  context: HubWorkloadRuntimeContext,
  urlOverride = "",
): Promise<void> {
  const selectedUrl =
    String(urlOverride || "").trim() || String(context.elements.workloadCatalogUrl?.value || "").trim();
  const validation = context.validateHubCatalogUrl(selectedUrl);
  if (!validation.ok) {
    throw new Error(validation.reason);
  }
  const normalizedUrl = validation.normalized || "";

  if (context.elements.workloadCatalogUrl) {
    context.elements.workloadCatalogUrl.value = normalizedUrl;
  }

  if (!context.ensureRemoteHostTrust(normalizedUrl, "This remote catalog sync")) {
    throw new Error("remote catalog sync cancelled before contacting the remote host");
  }

  const response = await fetch(normalizedUrl);
  if (!response.ok) {
    throw new Error(`catalog sync failed (${response.status})`);
  }

  const payload = await response.json();
  const payloadValidation = context.validateRemoteWorkloadCatalogPayload(payload);
  if (!payloadValidation.ok) {
    throw new Error(payloadValidation.reason);
  }
  const normalized = context.normalizeRemoteWorkloadCatalogPayload(payload, normalizedUrl);
  const next = context.mergeHubWorkloadLibrary(context.loadHubWorkloadLibrary(), normalized);
  context.saveHubWorkloadLibrary(next);
  context.setWorkloadLibraryOutput(`synced ${normalized.length} workload entries from remote catalog`);
}

export async function syncLocalControlPlaneWorkloads(context: HubWorkloadRuntimeContext): Promise<void> {
  const catalogUrl = context.ensureDefaultWorkloadCatalogUrl(true);
  await syncRemoteWorkloadCatalog(context, catalogUrl);
}

export function exportHubWorkloadLibrary(context: HubWorkloadRuntimeContext): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    workloadCount: context.loadHubWorkloadLibrary().length,
    workloads: context.loadHubWorkloadLibrary(),
  };
  context.downloadHubJson("kyuubiki-hub-workloads.json", payload);
  context.setWorkloadLibraryOutput(`exported ${payload.workloadCount} workload entries as JSON`);
}

export async function importHubWorkloadLibrary(
  context: HubWorkloadRuntimeContext,
  file?: File | null,
): Promise<void> {
  if (!file) {
    return;
  }

  const raw = await file.text();
  const parsed = asRecord(JSON.parse(raw));
  if (!Array.isArray(parsed.workloads)) throw new Error("Expected a workloads array in the Hub library export");
  const imported = parsed.workloads;
  const normalized = imported
    .map((entry: unknown) => {
      const candidate = asRecord(entry);
      return context.normalizeHubWorkloadEntry({
        ...candidate,
        sourceKind: candidate.sourceKind || "imported-library",
      });
    })
    .filter((entry): entry is HubWorkloadEntry => Boolean(entry));
  if (normalized.length !== imported.length) throw new Error("Invalid entry in Hub library export");
  const next = context.mergeHubWorkloadLibrary(context.loadHubWorkloadLibrary(), normalized);
  context.saveHubWorkloadLibrary(next);
  context.setWorkloadLibraryOutput(`imported ${normalized.length} workload entries into the Hub library`);
}

export function clearHubWorkloadLibrary(context: HubWorkloadRuntimeContext): void {
  context.saveHubWorkloadLibrary([]);
  context.setWorkloadLibraryOutput("cleared the Hub workload library");
}
