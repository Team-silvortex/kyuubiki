import { renderHubWorkloadLibraryList, renderWorkloadFilters as renderWorkloadFiltersModule } from "./hub-workload-list.js";
import { attachCurrentBundleToWorkload as attachCurrentBundleToWorkloadModule, clearHubWorkloadLibrary as clearHubWorkloadLibraryModule, currentWorkloadLibrarySearchQuery as currentWorkloadLibrarySearchQueryModule, downloadRemoteWorkloadBundle as downloadRemoteWorkloadBundleModule, exportHubWorkloadLibrary as exportHubWorkloadLibraryModule, importHubWorkloadLibrary as importHubWorkloadLibraryModule, matchesWorkloadFamilyFilter as matchesWorkloadFamilyFilterModule, matchesWorkloadFilter as matchesWorkloadFilterModule, matchesWorkloadSearchQuery as matchesWorkloadSearchQueryModule, openWorkloadInWorkbench as openWorkloadInWorkbenchModule, registerCurrentBundleAsWorkload as registerCurrentBundleAsWorkloadModule, saveHubWorkloadLibrary as saveHubWorkloadLibraryModule, syncLocalControlPlaneWorkloads as syncLocalControlPlaneWorkloadsModule, syncRemoteWorkloadCatalog as syncRemoteWorkloadCatalogModule, } from "./hub-workload-runtime.js";
import { createWorkloadRecovery } from "./hub-workload-recovery.js";
export function createHubWorkloadPanel(context) {
    let phase = "ready";
    function snapshot() {
        if (phase !== "ready")
            return { phase, entries: [] };
        try {
            return { phase, entries: context.loadHubWorkloadLibrary() };
        }
        catch {
            return { phase: "load_failed", entries: [] };
        }
    }
    function lookupLibraryProject(projectId) {
        const data = snapshot();
        if (data.phase !== "ready")
            return data.phase;
        return data.entries.some(entry => entry.projectId === projectId) ? "found" : "not_found";
    }
    async function load(action) {
        if (phase === "loading")
            throw new Error("Workload library is already loading");
        phase = "loading";
        try {
            renderHubWorkloadLibrary();
            await action();
            phase = "ready";
        }
        catch (error) {
            phase = "load_failed";
            throw error;
        }
        finally {
            renderHubWorkloadLibrary();
        }
    }
    const workloadRuntimeContext = () => ({
        downloadHubBlob: context.downloadHubBlob,
        downloadHubJson: context.downloadHubJson,
        elements: context.elements,
        ensureDefaultWorkloadCatalogUrl: context.ensureDefaultWorkloadCatalogUrl,
        ensureRemoteHostTrust: context.ensureRemoteHostTrust,
        inferDownloadFilename: context.inferDownloadFilename,
        invokeTauri: context.invokeTauri,
        handoffMessage: (key, values = {}) => context.hubMessage(context.hubCopy().dynamic?.[key] || context.hubI18n.en.dynamic[key], values),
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
    async function downloadRemoteWorkloadBundle(entry) {
        return downloadRemoteWorkloadBundleModule(workloadRuntimeContext(), entry);
    }
    let handoffBusy = false;
    const recoveryByWorkload = createWorkloadRecovery();
    async function handoff(action) {
        if (handoffBusy)
            throw new Error(workloadRuntimeContext().handoffMessage("handoffBusy"));
        handoffBusy = true;
        try {
            return await action();
        }
        finally {
            handoffBusy = false;
        }
    }
    function openWorkloadInWorkbench(entry, isCurrent) {
        return handoff(() => openWorkloadInWorkbenchModule(workloadRuntimeContext(), entry, isCurrent));
    }
    async function attachCurrentBundleToWorkload(entry, isCurrent) {
        return handoff(() => attachCurrentBundleToWorkloadModule(workloadRuntimeContext(), entry, isCurrent));
    }
    function saveHubWorkloadLibrary(entries) {
        return saveHubWorkloadLibraryModule(workloadRuntimeContext(), entries);
    }
    function matchesWorkloadFilter(entry) {
        return matchesWorkloadFilterModule(workloadRuntimeContext(), entry);
    }
    function matchesWorkloadFamilyFilter(entry) {
        return matchesWorkloadFamilyFilterModule(workloadRuntimeContext(), entry);
    }
    function currentWorkloadLibrarySearchQuery() {
        return currentWorkloadLibrarySearchQueryModule(workloadRuntimeContext());
    }
    function matchesWorkloadSearchQuery(entry) {
        return matchesWorkloadSearchQueryModule(workloadRuntimeContext(), entry);
    }
    function renderWorkloadFilters() {
        return renderWorkloadFiltersModule({
            elements: context.elements,
            state: context.state,
        });
    }
    function renderHubWorkloadLibrary() {
        const { phase: status, entries } = snapshot();
        if (status === "ready")
            recoveryByWorkload.reconcile(entries);
        const list = context.elements.workloadLibraryList;
        if (list) {
            list.dataset.loadState = status;
            list.setAttribute("aria-busy", String(status === "loading"));
        }
        if (status !== "ready") {
            const key = status === "loading" ? "managedWorkloadsLoading" : "managedWorkloadsLoadFailed";
            if (list) {
                list.replaceChildren();
                context.renderEmptyHistoryState(list, context.hubCopy().dynamic?.[key] || context.hubI18n.en.dynamic[key]);
            }
            return;
        }
        const domainLabel = context.localizedWorkloadFilterLabel(context.state.workloadFilter);
        const familyLabel = context.localizedWorkloadFamilyFilterLabel(context.state.workloadFamilyFilter);
        const query = currentWorkloadLibrarySearchQuery();
        return renderHubWorkloadLibraryList({
            elements: context.elements,
            entries,
            state: context.state,
            renderWorkloadFilters,
            renderEmptyHistoryState: context.renderEmptyHistoryState,
            emptyMessage: context.hubCopy().dynamic?.managedWorkloadsEmpty
                || context.hubI18n.en.dynamic?.managedWorkloadsEmpty
                || "No managed workloads yet. Register a current bundle or sync a remote catalog.",
            filterEmptyMessage: context.hubMessage(context.hubCopy().dynamic?.managedWorkloadsFilterEmpty
                || context.hubI18n.en.dynamic?.managedWorkloadsFilterEmpty
                || "No workloads match {domain} / {family} for \"{query}\".", {
                domain: domainLabel,
                family: familyLabel,
                query: query || "--",
            }),
            matchesWorkloadFilter,
            matchesWorkloadSearchQuery,
            workloadSourceBadge: context.workloadSourceBadge,
            formatProjectActionTime: context.formatProjectActionTime,
            appendTextElement: context.appendTextElement,
            workloadDomainLabel: context.workloadDomainLabel,
            workloadFamilyLabel: context.workloadFamilyLabel,
            workloadProvenanceLabel: context.workloadProvenanceLabel,
            currentSearchQuery: query,
            setWorkloadLibraryOutput: context.setWorkloadLibraryOutput,
            hubMessage: context.hubMessage,
            restoredWorkloadContextMessage: context.hubCopy().dynamic?.restoredWorkloadContext
                || context.hubI18n.en.dynamic?.restoredWorkloadContext
                || "restored workload context for {label}",
            loadedWorkloadContextMessage: context.hubCopy().dynamic?.loadedWorkloadContext
                || context.hubI18n.en.dynamic?.loadedWorkloadContext
                || "loaded {label} into the bundle path",
            removedWorkloadMessage: context.hubCopy().dynamic?.removedWorkload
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
            hubCopy: context.hubCopy,
            hubI18nEn: context.hubI18n.en,
        });
    }
    async function registerCurrentBundleAsWorkload() {
        return load(() => registerCurrentBundleAsWorkloadModule(workloadRuntimeContext()));
    }
    async function syncRemoteWorkloadCatalog(urlOverride = "") {
        return load(() => syncRemoteWorkloadCatalogModule(workloadRuntimeContext(), urlOverride));
    }
    async function syncLocalControlPlaneWorkloads() {
        return load(() => syncLocalControlPlaneWorkloadsModule(workloadRuntimeContext()));
    }
    function exportHubWorkloadLibrary() {
        return exportHubWorkloadLibraryModule(workloadRuntimeContext());
    }
    async function importHubWorkloadLibrary(file) {
        if (file)
            return load(() => importHubWorkloadLibraryModule(workloadRuntimeContext(), file));
    }
    function clearHubWorkloadLibrary() {
        if (phase === "loading")
            throw new Error("Workload library is already loading");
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
