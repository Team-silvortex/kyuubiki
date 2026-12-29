import { isProjectHistoryAction, matchesHistoryFilter } from "./hub-project-history.js";

function historyRows(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  // Accept earlier files without a count, but never commit only the readable part of a damaged export.
  if (!Array.isArray(doc?.actions) || ("actionCount" in doc && doc.actionCount !== doc.actions.length)) return null;
  return doc.actions.every(isProjectHistoryAction) ? doc.actions : null;
}

export function bindHubRecentActionControls(params) {
  const {
    elements,
    state,
    renderHubRecents,
    setProjectBundleOutput,
    loadReviewedHistory,
    saveHubRecents,
    mergeProjectActionHistory,
    reportHistoryImport,
  } = params;

  function downloadHubJson(filename, payload) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  }

  function currentFilteredHistoryActions(actions) {
    return actions.filter((entry) => matchesHistoryFilter(entry, state.historyFilter));
  }

  function exportRecentActionHistory(recents) {
    const actions = currentFilteredHistoryActions(recents.actions ?? []);
    const payload = {
      exportedAt: new Date().toISOString(),
      filter: state.historyFilter,
      actionCount: actions.length,
      actions,
    };

    downloadHubJson(`kyuubiki-hub-recent-actions-${state.historyFilter}.json`, payload);
    setProjectBundleOutput(`exported ${actions.length} recent actions as JSON`);
  }

  let historyRevision = 0;
  async function importRecentActionHistory(file, revision) {
    if (!file) {
      return;
    }

    const beforeRead = loadReviewedHistory();
    if (!beforeRead) return;
    let raw;
    try {
      raw = await file.text();
    } catch {
      if (revision === historyRevision) reportHistoryImport("historyImportReadFailed");
      return;
    }
    if (revision !== historyRevision) return;
    const recents = loadReviewedHistory(beforeRead);
    if (!recents) return;
    const importedActions = historyRows(raw);
    if (!importedActions) return reportHistoryImport("historyImportInvalid");
    const { actions, importedCount } = mergeProjectActionHistory(recents.actions ?? [], importedActions);
    if (importedCount && saveHubRecents({ ...recents, actions }) === false) return;
    reportHistoryImport("historyImported", importedCount);
  }

  function manageRecentActionHistory(mode) {
    if (mode === "import-json") {
      elements.historyImportInput?.click();
      return;
    }
    if (mode === "keep-failed" || mode === "clear") historyRevision++;
    const recents = loadReviewedHistory();
    if (!recents) return;

    switch (mode) {
      case "keep-failed":
        recents.actions = (recents.actions ?? []).filter((entry) => matchesHistoryFilter(entry, "failed"));
        if (saveHubRecents(recents) === false) return;
        setProjectBundleOutput("kept failed recent actions only");
        return;
      case "clear":
        recents.actions = [];
        if (saveHubRecents(recents) === false) return;
        setProjectBundleOutput("cleared recent action history");
        return;
      case "export-json":
        exportRecentActionHistory(recents);
        return;
      default:
        return;
    }
  }

  elements.historyFilterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      state.historyFilter = button.dataset.historyFilter || "all";
      renderHubRecents();
      setProjectBundleOutput(`filtered recent actions: ${state.historyFilter}`);
    });
  });

  elements.historyManageButtons.forEach((button) => {
    button.addEventListener("click", () => {
      manageRecentActionHistory(button.dataset.historyManage || "");
    });
  });

  elements.historyImportInput?.addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const file = input?.files?.[0];
    const revision = ++historyRevision;

    try {
      await importRecentActionHistory(file, revision);
    } finally {
      if (input && input.files?.[0] === file) {
        input.value = "";
      }
    }
  });
}
