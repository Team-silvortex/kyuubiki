import { runProjectBundleAction as executeProjectBundleAction } from "./hub-project-bundles.js";
import { HUB_RECENTS_LIMIT, PROJECT_ACTION_LABELS } from "./hub-app-config.js";
import { bundleCreationCopy } from "./hub-bundle-creation-copy.js";
import { recentProjectCopy } from "./hub-home-copy.js";
import {
  actionIdentity,
  buildProjectCliCommand,
  buildPythonMacroStub,
  copyHistoryText,
  groupHistoryByAction,
  matchesHistoryFilter,
  projectActionStateClass,
  projectActionStatus,
  pushRecentValue,
  rememberProjectBundleAction,
  sortProjectActionHistory,
  summarizeProjectActionResult,
} from "./hub-project-history.js";

function searchKey(value) {
  return value.trim().normalize("NFC").toLowerCase().replaceAll("\\", "/");
}

function bindHomeProjects({ elements, selectRecentBundle, state }) {
  const { homeProjectSearch: search, homeRecentList: list, homeRecentCount: count, homeRecentEmpty: empty } = elements;
  let projects = [];

  function filter() {
    const query = searchKey(search.value);
    const matches = projects.filter(path => searchKey(path).includes(query));
    count.value = query ? `${matches.length} / ${projects.length}` : String(projects.length);
    empty.hidden = !projects.length || matches.length !== 0;
    empty.textContent = empty.hidden ? "" : recentProjectCopy(state.language).noMatch;
    list.replaceChildren(...matches.map(path => {
      const button = document.createElement("button");
      button.type = "button";
      button.title = path;
      button.setAttribute("aria-label", path);
      const name = document.createElement("strong");
      const location = document.createElement("span");
      const directory = document.createElement("bdi");
      const split = path.startsWith("/") ? path.lastIndexOf("/")
        : Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
      name.textContent = path.slice(split + 1) || path;
      directory.textContent = path.slice(0, split + 1);
      directory.dir = "ltr";
      location.append(directory);
      button.append(name, location);
      button.addEventListener("click", () => selectRecentBundle(path));
      return button;
    }));
  }

  search.addEventListener("input", filter);
  search.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && search.value) {
      event.preventDefault();
      search.value = "";
      filter();
    } else if (event.key === "ArrowDown" && list.firstElementChild) {
      event.preventDefault();
      list.firstElementChild.focus();
    } else if (event.key === "Enter" && !event.repeat && search.value.trim() && list.childElementCount === 1) {
      event.preventDefault();
      list.firstElementChild.click();
    }
  });
  list.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const row = event.target;
    if (event.key === "ArrowDown") row.nextElementSibling?.focus();
    else (row.previousElementSibling ?? search).focus();
  });

  return paths => {
    const focused = list.contains(document.activeElement) ? document.activeElement.title : null;
    const browsing = focused !== null || document.activeElement === search;
    const previous = projects[0];
    projects = [...new Set(paths.filter(path => typeof path === "string" && path.trim()))].slice(0, HUB_RECENTS_LIMIT);
    search.placeholder = recentProjectCopy(state.language).search;
    search.setAttribute("aria-label", search.placeholder);
    search.hidden = !projects.length;
    if (!projects.length || (!browsing && previous !== projects[0] && !searchKey(projects[0]).includes(searchKey(search.value)))) {
      search.value = "";
    }
    filter();
    if (focused !== null && projects.length) {
      const row = Array.from(list.children).find(button => button.title === focused);
      (row ?? search).focus();
    }
  };
}

export function createHubProjectHistoryPanel(context) {
  const renderHomeProjects = bindHomeProjects(context);
  const historyControls = new Map();
  const warning = context.elements.bundleHistoryWarning;
  const fileReceipt = warning?.previousElementSibling;
  let notice;
  let pendingCopy;
  let displayedHistory;
  let shownByAction = new Map();

  function controlKey(entry) {
    // Track old duplicate paths by their order in storage, not their changing display order.
    const id = actionIdentity(entry);
    const group = shownByAction.get(id);
    return group?.length > 1 ? id + "#" + group.indexOf(entry) : id;
  }

  function renderHistoryNotice(reveal = false) {
    if (!warning || !notice) return;
    // Prefer the initiating row, not the focused button: WebKit can leave pointer clicks unfocused.
    const row = notice.identity && historyControls.get(notice.identity + ":pin")?.closest?.(".hub-history-item");
    const toolbar = context.elements.historyFilterButtons[0]?.closest?.(".hub-history-filters");
    const anchor = notice.identity === null ? fileReceipt : row ?? toolbar;
    if (anchor !== warning.previousElementSibling) anchor?.after(warning);
    const message = recentProjectCopy(context.state.language)[notice.kind]
      ?? context.hubCopy().dynamic?.[notice.kind] ?? context.hubI18n.en.dynamic[notice.kind];
    const success = notice.kind === "historyImported" || notice.kind === "historyCopied";
    warning.textContent = message.replace(/\{(count|format)\}/g, (_, key) => String(notice[key] ?? ""));
    warning.classList?.toggle("history-success", success);
    warning.hidden = false;
    const history = anchor?.closest("#bundle-history-details[open]");
    if (reveal && history && (history.contains(document.activeElement) || document.activeElement === document.body)) {
      warning.scrollIntoView({ block: "nearest", inline: "nearest" });
      context.setHistoryWarning?.(!success);
    }
  }

  function clearHistoryNotice() {
    pendingCopy = undefined;
    if (!notice) return;
    notice = undefined;
    if (warning) {
      warning.hidden = true;
      if (fileReceipt !== warning.previousElementSibling) fileReceipt?.after(warning);
    }
    context.setHistoryWarning?.(false);
  }

  function showChangedHistory(recents, identity) {
    clearHistoryNotice();
    // A stale duplicate's old list position may now belong to a different record.
    if (!identity && [...historyControls.values()].includes(document.activeElement)) activeHistoryFilter()?.focus();
    renderHubRecents(recents);
    notice = { kind: "historyChanged", identity };
    renderHistoryNotice(true);
  }

  function reportHistoryImport(kind, count) {
    pendingCopy = undefined;
    notice = { kind, count };
    renderHistoryNotice(true);
  }

  function readEditableHistory(identity) {
    const recents = context.loadHubRecents();
    if (!recents.incomplete) return recents;
    pendingCopy = undefined;
    notice = { kind: "historyReadOnly", identity };
    renderHistoryNotice(true);
    return null;
  }

  function loadReviewedHistory(beforeRead) {
    const recents = readEditableHistory();
    if (!recents) return null;
    const latest = JSON.stringify(recents.actions ?? []);
    // A refresh while reading an import must not give that old file a new baseline.
    if (latest !== displayedHistory || (beforeRead && latest !== JSON.stringify(beforeRead.actions ?? []))) {
      showChangedHistory(recents);
      return null;
    }
    if (notice?.kind !== "historyWarning") clearHistoryNotice();
    return recents;
  }

  function saveHubRecents(recents, identity) {
    try {
      context.saveHubRecents(recents);
    } catch {
      // A failed history update must not replace or replay the native file operation.
      pendingCopy = undefined;
      notice = { kind: "historyWarning", identity };
      renderHistoryNotice(true);
      return false;
    }
    clearHistoryNotice();
    return true;
  }

  function saveProjectBundleRecents({
    action = "",
    bundlePath = "",
    comparePath = "",
    outputPath = "",
    status = "idle",
    note = "",
    executedAt = "",
  } = {}) {
    const next = readEditableHistory(null);
    if (!next) return false;
    next.bundles = pushRecentValue(next.bundles, bundlePath);
    next.compares = pushRecentValue(next.compares, comparePath);
    next.outputs = pushRecentValue(next.outputs, outputPath);
    next.actions = rememberProjectBundleAction(
      next.actions,
      action,
      { bundlePath, comparePath, outputPath, status, note, executedAt },
    );
    return saveHubRecents(next, null);
  }

  function renderRecentPathList(container, values, select) {
    if (!container) {
      return;
    }

    container.innerHTML = "";
    if (!values.length) {
      renderEmptyHistoryState(
        container,
        context.hubCopy().dynamic?.recentEntriesEmpty
          || context.hubI18n.en.dynamic?.recentEntriesEmpty
          || "No recent entries yet.",
      );
      return;
    }

    values.forEach((value) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hub-recent-item desktop-shell-button-ghost";
      button.textContent = value;
      button.title = value;
      button.addEventListener("click", () => select(value));
      container.appendChild(button);
    });
  }

  function renderHubRecents(recents = context.loadHubRecents()) {
    pendingCopy = undefined;
    const fill = input => value => { input.value = value; input.focus(); };
    const { elements } = context;
    renderHomeProjects(recents.bundles);
    renderRecentPathList(elements.recentBundleList, recents.bundles, value => {
      context.setProjectBundlePath(value);
      elements.projectBundlePath.focus();
    });
    renderRecentPathList(elements.recentCompareList, recents.compares, fill(elements.projectBundleComparePath));
    renderRecentPathList(elements.recentOutputList, recents.outputs, fill(elements.projectBundleOutPath));
    renderHistoryFilters();
    // Pinning moves a row between lists. Its index, label and button order can all change.
    const focus = [...historyControls].find(([, control]) => control === document.activeElement)?.[0];
    historyControls.clear();
    shownByAction = groupHistoryByAction(recents.actions ?? []);
    renderRecentActionHistory(sortProjectActionHistory(recents.actions ?? []));
    renderHistoryNotice();
    displayedHistory = JSON.stringify(recents.actions ?? []);
    if (focus && document.activeElement === document.body) {
      (historyControls.get(focus) ?? activeHistoryFilter())?.focus();
    }
    context.renderHubWorkloadLibrary();
    context.renderAssistantContext();
    context.renderHubAssistantLocalCards();
  }

  function renderRecentActionHistory(actions) {
    if (!context.elements.recentActionList || !context.elements.favoriteActionList) {
      return;
    }

    const filteredActions = actions.filter((entry) => matchesHistoryFilter(entry, context.state.historyFilter));
    const favoriteActions = filteredActions.filter((entry) => entry.pinned);
    const recentActions = filteredActions.filter((entry) => !entry.pinned);
    context.elements.favoriteActionList.innerHTML = "";
    context.elements.recentActionList.innerHTML = "";

    if (!actions.length) {
      renderEmptyHistoryState(
        context.elements.favoriteActionList,
        context.hubCopy().dynamic?.favoritesEmpty || context.hubI18n.en.dynamic?.favoritesEmpty || "No favorite actions yet.",
      );
      renderEmptyHistoryState(
        context.elements.recentActionList,
        context.hubCopy().dynamic?.recentActionsEmpty || context.hubI18n.en.dynamic?.recentActionsEmpty || "No recent project actions yet.",
      );
      return;
    }

    if (!filteredActions.length) {
      renderEmptyHistoryState(
        context.elements.favoriteActionList,
        context.hubMessage(
          context.hubCopy().dynamic?.favoritesFilterEmpty
            || context.hubI18n.en.dynamic?.favoritesFilterEmpty
            || "No favorites match the {filter} filter.",
          { filter: context.localizedHistoryFilterLabel(context.state.historyFilter) },
        ),
      );
      renderEmptyHistoryState(
        context.elements.recentActionList,
        context.hubMessage(
          context.hubCopy().dynamic?.actionsFilterEmpty
            || context.hubI18n.en.dynamic?.actionsFilterEmpty
            || "No actions match the {filter} filter.",
          { filter: context.localizedHistoryFilterLabel(context.state.historyFilter) },
        ),
      );
      return;
    }

    if (!favoriteActions.length) {
      renderEmptyHistoryState(
        context.elements.favoriteActionList,
        context.hubCopy().dynamic?.pinnedFavoritesEmpty || context.hubI18n.en.dynamic?.pinnedFavoritesEmpty || "No pinned favorites yet.",
      );
    } else {
      renderProjectActionEntries(context.elements.favoriteActionList, favoriteActions);
    }

    if (!recentActions.length) {
      renderEmptyHistoryState(
        context.elements.recentActionList,
        context.hubCopy().dynamic?.nonPinnedEmpty || context.hubI18n.en.dynamic?.nonPinnedEmpty || "No non-pinned actions in this view.",
      );
    } else {
      renderProjectActionEntries(context.elements.recentActionList, recentActions);
    }
  }

  function renderEmptyHistoryState(container, message) {
    const empty = document.createElement("div");
    empty.className = "hub-recent-empty";
    empty.textContent = message;
    container.appendChild(empty);
  }

  function renderProjectActionEntries(container, actions) {
    actions.forEach((entry) => {
      const shell = document.createElement("div");
      shell.className = "hub-history-item";
      const id = controlKey(entry);
      const remember = (role, button) => {
        historyControls.set(id + ":" + role, button);
        return button;
      };
      shell.append(remember("summary", renderProjectActionSummary(entry)), renderProjectActionControls(entry, remember));
      container.appendChild(shell);
    });
  }

  // Only translate known display labels. Never rewrite imported actions, notes or aliases.
  function actionLabel(action) {
    if (!Object.hasOwn(PROJECT_ACTION_LABELS, action)) return action;
    if (action === "project create") return bundleCreationCopy(context.state.language).create;
    return context.hubCopy().bundles?.[action.slice("project ".length)] ?? action;
  }

  function statusLabel(value) {
    const status = projectActionStatus(value);
    const labels = context.hubCopy().panels?.status;
    if (status === "ok") return labels?.completed ?? status;
    if (status === "failed" || status === "idle") return labels?.[status] ?? status;
    return status;
  }

  function renderProjectActionSummary(entry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hub-history-item__summary desktop-shell-button-ghost";
    const labels = context.hubCopy().bundles ?? context.hubI18n.en.bundles ?? {};
    const paths = [
      entry.bundlePath && `${labels.bundlePath || "Bundle path"}: ${entry.bundlePath}`,
      entry.comparePath && `${labels.comparePath || "Compare path"}: ${entry.comparePath}`,
      entry.outputPath && `${labels.outputPath || "Output path"}: ${entry.outputPath}`,
    ].filter(Boolean).join("  •  ");
    const time = context.formatProjectActionTime(entry.executedAt);
    const details = [summarizeProjectActionResult(entry.note), paths].filter(Boolean);
    const action = actionLabel(entry.action);
    const title = entry.pinned && entry.favoriteLabel ? entry.favoriteLabel : action;
    const heading = document.createElement("div");
    heading.className = "hub-history-item__heading";
    const titleElement = document.createElement("strong");
    titleElement.textContent = title;
    const meta = document.createElement("div");
    meta.className = "hub-history-item__meta";
    const badge = document.createElement("span");
    badge.className = projectActionStateClass(entry.status);
    badge.textContent = statusLabel(entry.status);
    meta.appendChild(badge);
    if (time) {
      const timeElement = document.createElement("span");
      timeElement.textContent = time;
      meta.appendChild(timeElement);
    }
    heading.append(titleElement, meta);
    button.appendChild(heading);
    if (entry.pinned && entry.favoriteLabel) {
      const alias = document.createElement("span");
      alias.className = "hub-history-item__alias";
      alias.textContent = action;
      button.appendChild(alias);
    }
    if (!details.length) details.push(context.hubCopy().dynamic?.historyNoPaths || "No saved paths");
    for (const text of details) {
      const detail = document.createElement("span");
      detail.textContent = text;
      button.appendChild(detail);
    }
    button.addEventListener("click", () => restoreProjectActionWithNotice(entry));
    return button;
  }

  function renderProjectActionControls(entry, remember) {
    const controls = document.createElement("div");
    controls.className = "hub-history-item__controls";
    controls.append(remember("restore", renderRestoreButton(entry)));

    if (entry.pinned) {
      controls.append(remember("label", renderRenameButton(entry)));
      const command = buildProjectCliCommand(entry);
      const stub = buildPythonMacroStub(entry);
      if (command) controls.append(remember("cli", renderCopyButton(entry, "CLI", command)));
      if (stub) controls.append(remember("python", renderCopyButton(entry, "Pwdt", stub)));
    }

    controls.append(remember("pin", renderPinButton(entry)), remember("rerun", renderRerunButton(entry)));
    return controls;
  }

  function renderRestoreButton(entry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "desktop-shell-button-ghost";
    button.textContent = context.hubCopy().dynamic?.actionRestore || context.hubI18n.en.dynamic?.actionRestore || "Restore";
    button.addEventListener("click", () => restoreProjectActionWithNotice(entry));
    return button;
  }

  function renderRerunButton(entry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "desktop-shell-button-primary";
    button.textContent = context.hubCopy().dynamic?.actionRerun || context.hubI18n.en.dynamic?.actionRerun || "Re-run";
    button.addEventListener("click", () => {
      restoreProjectActionContext(entry);
      void rerunProjectActionEntry(entry);
    });
    return button;
  }

  function renderPinButton(entry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = entry.pinned ? "desktop-shell-button-primary" : "desktop-shell-button-ghost";
    button.textContent = entry.pinned
      ? context.hubCopy().dynamic?.actionPinned || context.hubI18n.en.dynamic?.actionPinned || "Pinned"
      : context.hubCopy().dynamic?.actionPin || context.hubI18n.en.dynamic?.actionPin || "Pin";
    button.addEventListener("click", () => togglePinnedProjectAction(entry));
    return button;
  }

  function renderRenameButton(entry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "desktop-shell-button-ghost";
    button.textContent = context.hubCopy().dynamic?.actionLabel || context.hubI18n.en.dynamic?.actionLabel || "Label";
    button.addEventListener("click", () => renamePinnedProjectAction(entry));
    return button;
  }

  function renderCopyButton(entry, format, text) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "desktop-shell-button-ghost";
    const labels = context.hubCopy().dynamic ?? {};
    if (format === "CLI") {
      button.textContent = labels.actionCopyCli || context.hubI18n.en.dynamic?.actionCopyCli || "Copy CLI";
    } else {
      button.textContent = labels.actionCopyPython || context.hubI18n.en.dynamic?.actionCopyPython || "Copy Pwdt stub";
      button.title = labels.historyStubTip || "Hub only copies a launcher stub; run full Pwdt in Workbench.";
    }
    button.addEventListener("click", async () => {
      clearHistoryNotice();
      const request = { identity: controlKey(entry), format };
      pendingCopy = request;
      const copied = await copyHistoryText(text);
      if (pendingCopy !== request) return;
      pendingCopy = undefined;
      notice = { ...request, kind: copied ? "historyCopied" : "historyCopyFailed" };
      renderHistoryNotice(document.activeElement === button || document.activeElement === document.body);
    });
    return button;
  }

  function activeHistoryFilter() {
    return context.elements.historyFilterButtons.find(button => button.dataset.historyFilter === context.state.historyFilter);
  }

  function renderHistoryFilters() {
    context.elements.historyFilterButtons.forEach((button) => {
      const isActive = button.dataset.historyFilter === context.state.historyFilter;
      button.classList.toggle("desktop-shell-button-primary", isActive);
      button.classList.toggle("desktop-shell-button-ghost", !isActive);
      button.setAttribute("aria-pressed", String(isActive));
    });
  }

  function updateFavorite(entry, changes) {
    // Re-read after the prompt too: the same command and path can now describe a newer result.
    const identity = controlKey(entry);
    const recents = readEditableHistory(identity);
    if (!recents) return false;
    const key = actionIdentity(entry);
    const shown = shownByAction.get(key) ?? [];
    const index = shown.indexOf(entry);
    const matches = (recents.actions ?? []).filter(candidate => actionIdentity(candidate) === key);
    if (index < 0 || JSON.stringify(matches) !== JSON.stringify(shown)) {
      showChangedHistory(recents, shown.length === 1 && matches.length === 1 ? identity : undefined);
      return false;
    }
    const current = matches[index];
    recents.actions = recents.actions.map(candidate => candidate === current ? { ...current, ...changes } : candidate);
    return saveHubRecents(recents, identity);
  }

  function togglePinnedProjectAction(entry) {
    if (!updateFavorite(entry, { pinned: !entry.pinned, favoriteLabel: entry.pinned ? "" : entry.favoriteLabel })) return;
    context.setProjectBundleOutput(`${entry.pinned ? "unpinned" : "pinned"} ${entry.action}`);
  }

  function renamePinnedProjectAction(entry) {
    const nextLabel = window.prompt(context.hubCopy().dynamic?.historyFavoriteLabel || "Favorite label", entry.favoriteLabel || entry.action);
    if (nextLabel === null || !updateFavorite(entry, { favoriteLabel: nextLabel.trim() })) return;
    context.setProjectBundleOutput(`updated label for ${entry.action}`);
  }

  function restoreProjectActionWithNotice(entry) {
    restoreProjectActionContext(entry);
    context.setProjectBundleOutput(
      context.hubMessage(
        context.hubCopy().dynamic?.restoredActionContext
          || context.hubI18n.en.dynamic?.restoredActionContext
          || "restored {action} context",
        { action: actionLabel(entry.action) },
      ),
    );
  }

  function restoreProjectActionContext(entry) {
    pendingCopy = undefined;
    context.elements.projectBundleComparePath.value = entry.comparePath || "";
    context.elements.projectBundleOutPath.value = entry.outputPath || "";
    // Notify observers once, after all three fields describe the same choice.
    context.setProjectBundlePath(entry.bundlePath || "");
  }

  async function rerunProjectActionEntry(entry) {
    const action = context.projectActionLabels[entry.action];
    if (!action) {
      context.setProjectBundleOutput(`cannot re-run unknown action: ${entry.action}`);
      return;
    }

    await context.runAction(action);
  }

  async function runProjectBundleAction({ action, command, payload, outputTarget, successOutput }) {
    return executeProjectBundleAction({
      action,
      language: context.state.language,
      command,
      payload,
      invokeTauri: context.invokeTauri,
      saveProjectBundleRecents,
      outputTarget,
      elements: context.elements,
      setBusy: context.setBusy,
      projectActionLabels: context.projectActionLabels,
      successOutput,
    });
  }

  return {
    loadReviewedHistory,
    reportHistoryImport,
    renderEmptyHistoryState,
    renderHistoryFilters,
    renderHubRecents,
    runProjectBundleAction,
    saveHubRecents,
    saveProjectBundleRecents,
  };
}
