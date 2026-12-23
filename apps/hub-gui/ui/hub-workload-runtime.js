import { HubCancelledAction, HubLocalizedError } from "./hub-operator-errors.js";
function asEntryList(entries) {
    return entries.filter((entry) => Boolean(entry));
}
function asRecord(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function markHubWorkloadDownloaded(context, entry) {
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
export function updateHubWorkloadEntry(context, entry, updater) {
    const next = context.loadHubWorkloadLibrary()
        .map((candidate) => {
        if (context.workloadIdentity(candidate) !== context.workloadIdentity(entry)) {
            return candidate;
        }
        return context.normalizeHubWorkloadEntry(updater({
            ...candidate,
        }));
    })
        .filter((candidate) => Boolean(candidate));
    context.saveHubWorkloadLibrary(next);
}
export async function downloadRemoteWorkloadBundle(context, entry) {
    const validation = context.validateHubCatalogUrl(entry.downloadUrl || "");
    if (!validation.ok) {
        throw new Error(validation.reason);
    }
    const normalizedUrl = validation.normalized || "";
    if ((await context.ensureRemoteHostTrust(normalizedUrl, "download")) !== true) {
        throw new HubCancelledAction(context.handoffMessage("workloadCancelled"));
    }
    const response = await fetch(normalizedUrl);
    if (!response.ok) {
        throw new HubLocalizedError(context.handoffMessage("workloadDownloadFailed", { status: response.status }));
    }
    const blob = await response.blob();
    const filename = context.inferDownloadFilename(normalizedUrl);
    context.downloadHubBlob(filename, blob);
    markHubWorkloadDownloaded(context, entry);
    context.setWorkloadLibraryOutput(context.handoffMessage("workloadDownloaded", { label: entry.label, file: filename }));
}
async function inspectWorkloadTarget(context, entry, path) {
    const inputBefore = context.elements.projectBundlePath?.value;
    const { activeSection, projectsPage, projectRouteRevision } = context.state;
    const identity = context.workloadIdentity(entry);
    const raw = await context.invokeTauri("project_bundle_inspect", { payload: { path } });
    const summary = context.projectSummaryFromInspectPayload(raw);
    if (typeof summary.projectId !== "string" || !summary.projectId.trim() ||
        (entry.projectId && summary.projectId !== entry.projectId)) {
        throw new HubLocalizedError(context.handoffMessage("handoffWrongId", { expected: entry.projectId || "--", actual: summary.projectId || "--" }));
    }
    if (context.state.projectRouteRevision !== projectRouteRevision ||
        context.state.activeSection !== activeSection || context.state.projectsPage !== projectsPage ||
        context.elements.projectBundlePath?.value !== inputBefore ||
        !context.loadHubWorkloadLibrary().some(current => context.workloadIdentity(current) === identity)) {
        throw new HubLocalizedError(context.handoffMessage("handoffChanged"));
    }
    return summary;
}
export async function openWorkloadInWorkbench(context, entry, isCurrent) {
    if (!entry.bundlePath || !entry.projectId)
        throw new HubLocalizedError(context.handoffMessage("handoffAttachFirst"));
    await inspectWorkloadTarget(context, entry, entry.bundlePath);
    if (!isCurrent())
        throw new HubLocalizedError(context.handoffMessage("handoffChanged"));
    const result = asRecord(await context.openEditableProject(entry.projectId));
    if (result.action !== "open-workbench" || result.status !== "completed" || result.selectedProjectId !== entry.projectId) {
        if (result.action === "open-workbench" && result.status === "failed") {
            if (result.reason === "handoff:project_not_found")
                throw new HubLocalizedError(context.handoffMessage("handoffNotFound", { id: entry.projectId }));
            if (result.reason === "handoff:catalog_unavailable") {
                throw new HubLocalizedError(context.handoffMessage("handoffLibraryUnavailable", { id: entry.projectId }), { cause: result.reason });
            }
        }
        throw new HubLocalizedError(context.handoffMessage("handoffUnconfirmed", { id: entry.projectId,
            reason: result.reason || (result.status === "completed" ? "handoff:missing_receipt" : result.status) || "--" }));
    }
    return context.handoffMessage("handoffSelected", { id: entry.projectId });
}
export async function attachCurrentBundleToWorkload(context, entry, isCurrent) {
    const bundlePath = String(context.elements.projectBundlePath?.value || "").trim();
    if (!bundlePath) {
        throw new HubLocalizedError(context.handoffMessage("workloadMissingPath"));
    }
    const summary = await inspectWorkloadTarget(context, entry, bundlePath);
    if (!isCurrent())
        throw new HubLocalizedError(context.handoffMessage("handoffChanged"));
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
    context.setWorkloadLibraryOutput(context.handoffMessage("workloadAttached", { path: bundlePath, label: entry.label }));
}
export function saveHubWorkloadLibrary(context, entries) {
    context.persistHubWorkloadLibrary(entries);
    context.renderHubWorkloadLibrary();
}
export function matchesWorkloadFamilyFilter(context, entry) {
    if (context.state.workloadFamilyFilter === "all") {
        return true;
    }
    return entry.analysisFamilies.includes(context.state.workloadFamilyFilter);
}
export function matchesWorkloadFilter(context, entry) {
    if (context.state.workloadFilter === "all") {
        return matchesWorkloadFamilyFilter(context, entry);
    }
    return entry.analysisDomains.includes(context.state.workloadFilter) && matchesWorkloadFamilyFilter(context, entry);
}
export function currentWorkloadLibrarySearchQuery(context) {
    return String(context.elements.workloadLibrarySearch?.value || "").trim().toLowerCase();
}
export function matchesWorkloadSearchQuery(context, entry, localizedLabels = []) {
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
        ...localizedLabels,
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
export async function registerCurrentBundleAsWorkload(context) {
    const bundlePath = String(context.elements.projectBundlePath?.value || "").trim();
    if (!bundlePath) {
        throw new HubLocalizedError(context.handoffMessage("workloadMissingPath"));
    }
    const inspectRaw = await context.invokeTauri("project_bundle_inspect", { payload: { path: bundlePath } });
    const summary = context.projectSummaryFromInspectPayload(inspectRaw);
    const note = String(context.elements.workloadLabel?.value || "").trim();
    const entry = context.normalizeHubWorkloadEntry({
        label: note || summary.projectName || summary.projectId || bundlePath,
        note,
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
        throw new HubLocalizedError(context.handoffMessage("workloadInvalidEntry"));
    }
    const next = context.mergeHubWorkloadLibrary(context.loadHubWorkloadLibrary(), [entry]);
    context.saveHubWorkloadLibrary(next);
    context.setWorkloadLibraryOutput(context.handoffMessage("workloadRegistered", { label: entry.label }));
}
export async function syncRemoteWorkloadCatalog(context, urlOverride = "") {
    const selectedUrl = String(urlOverride || "").trim() || String(context.elements.workloadCatalogUrl?.value || "").trim();
    const validation = context.validateHubCatalogUrl(selectedUrl);
    if (!validation.ok) {
        throw new Error(validation.reason);
    }
    const normalizedUrl = validation.normalized || "";
    if (context.elements.workloadCatalogUrl) {
        context.elements.workloadCatalogUrl.value = normalizedUrl;
    }
    if ((await context.ensureRemoteHostTrust(normalizedUrl, "sync")) !== true) {
        throw new HubCancelledAction(context.handoffMessage("workloadCancelled"));
    }
    const response = await fetch(normalizedUrl);
    if (!response.ok) {
        throw new HubLocalizedError(context.handoffMessage("workloadSyncFailed", { status: response.status }));
    }
    const payload = await response.json();
    const payloadValidation = context.validateRemoteWorkloadCatalogPayload(payload);
    if (!payloadValidation.ok) {
        throw new Error(payloadValidation.reason);
    }
    const normalized = context.normalizeRemoteWorkloadCatalogPayload(payload, normalizedUrl);
    const next = context.mergeHubWorkloadLibrary(context.loadHubWorkloadLibrary(), normalized);
    context.saveHubWorkloadLibrary(next);
    context.setWorkloadLibraryOutput(context.handoffMessage("workloadSynced", { count: normalized.length }));
}
export async function syncLocalControlPlaneWorkloads(context) {
    const catalogUrl = context.ensureDefaultWorkloadCatalogUrl(true);
    await syncRemoteWorkloadCatalog(context, catalogUrl);
}
export function exportHubWorkloadLibrary(context) {
    const payload = {
        exportedAt: new Date().toISOString(),
        workloadCount: context.loadHubWorkloadLibrary().length,
        workloads: context.loadHubWorkloadLibrary(),
    };
    context.downloadHubJson("kyuubiki-hub-workloads.json", payload);
    context.setWorkloadLibraryOutput(context.handoffMessage("workloadExported", { count: payload.workloadCount }));
}
export async function importHubWorkloadLibrary(context, file) {
    if (!file) {
        return;
    }
    const raw = await file.text();
    let parsed;
    try {
        parsed = asRecord(JSON.parse(raw));
    }
    catch {
        throw new HubLocalizedError(context.handoffMessage("workloadInvalidJson"));
    }
    if (!Array.isArray(parsed.workloads))
        throw new HubLocalizedError(context.handoffMessage("workloadInvalidList"));
    const imported = parsed.workloads;
    const normalized = imported
        .map((entry) => {
        const candidate = asRecord(entry);
        return context.normalizeHubWorkloadEntry({
            ...candidate,
            sourceKind: candidate.sourceKind || "imported-library",
        });
    })
        .filter((entry) => Boolean(entry));
    if (normalized.length !== imported.length)
        throw new HubLocalizedError(context.handoffMessage("workloadInvalidEntry"));
    const next = context.mergeHubWorkloadLibrary(context.loadHubWorkloadLibrary(), normalized);
    context.saveHubWorkloadLibrary(next);
    context.setWorkloadLibraryOutput(context.handoffMessage("workloadImported", { count: normalized.length }));
}
export function clearHubWorkloadLibrary(context) {
    context.saveHubWorkloadLibrary([]);
    context.setWorkloadLibraryOutput(context.handoffMessage("workloadCleared"));
}
