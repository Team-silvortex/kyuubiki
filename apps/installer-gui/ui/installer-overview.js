import { activateSection } from "./installer-panel-sections.js";
import { installerOverviewCopy } from "./installer-overview-copy.js";

const shellTabs = ["wizard", "setup", "integrity", "updates", "services", "remote", "release", "output"];
const text = value => typeof value === "string" && value.trim().length > 0;

// The startup read can finish after a manual refresh or activation. Both surfaces
// must ignore its response, including errors, once a newer read has started.
export function inventoryReader(load, valid, renderDetails, renderOverview) {
  let revision = 0;
  return async () => {
    const request = ++revision;
    renderOverview(undefined);
    try {
      const report = await load();
      if (request !== revision) return;
      if (!valid(report)) throw new Error("Invalid installer inventory report");
      renderDetails(report);
      renderOverview(report);
      return report.rendered;
    } catch (error) {
      if (request !== revision) return;
      renderOverview(null);
      renderDetails(null);
      throw error;
    }
  };
}

export function runtimeInventory(status) {
  const versions = status?.installed_versions;
  return Array.isArray(versions) && versions.every(text)
    && [status.active_version, status.previous_version].every(v => v == null || (text(v) && versions.includes(v)));
}

export function packageInventory(plan) {
  return Array.isArray(plan?.artifacts) && plan.artifacts.every(item =>
    text(item?.product) && text(item.platform) && text(item.kind) && typeof item.exists === "boolean");
}

function row(name, detail, status, copy) {
  const item = document.createElement("div");
  item.className = "inventory-row";
  item.dataset.state = status;
  const identity = document.createElement("div");
  const label = document.createElement("strong");
  label.textContent = name;
  identity.append(label);
  if (detail) {
    const meta = document.createElement("small");
    meta.textContent = detail;
    identity.append(meta);
  }
  const badge = document.createElement("span");
  badge.textContent = copy[status];
  item.append(identity, badge);
  return item;
}

function fill(list, state, rows, copy, counter) {
  if (counter) counter.textContent = rows.length ? String(rows.length) : "";
  if (rows.length) {
    list.replaceChildren(...rows);
    return;
  }
  const empty = document.createElement("p");
  empty.dataset.state = state === undefined ? "loading" : state === null ? "unavailable" : "empty";
  empty.textContent = copy[empty.dataset.state];
  list.replaceChildren(empty);
}

export function mountInstallerOverview({ navigate }) {
  const get = id => document.getElementById(id);
  const panel = document.querySelector('[data-panel="overview"]');
  const tasks = [];
  let copy = installerOverviewCopy("en");
  let runtime;
  let historyOpen = false;
  let plan;

  function renderRuntime(report) {
    runtime = report;
    const versions = new Set(report?.installed_versions);
    const ordered = new Set([report?.active_version, report?.previous_version, ...versions]);
    const rows = Array.from(ordered).filter(version => versions.has(version)).map(version => {
      const status = version === report.active_version ? "active"
        : version === report.previous_version ? "previous" : "installed";
      return row(`Kyuubiki ${version}`, "", status, copy);
    });
    const list = get("inventory-runtimes");
    // Loading and failed reads remove the disclosure, not the user's choice.
    const previous = list.querySelector("details");
    if (previous) historyOpen = previous.open;
    const focused = previous?.querySelector("summary") === document.activeElement;
    const history = rows.filter(item => item.dataset.state === "installed");
    const current = rows.filter(item => item.dataset.state !== "installed");
    // No active pointer: show installed versions without implying a default.
    fill(list, report, current.length ? current : rows, copy);
    get("inventory-runtime-count").textContent = versions.size ? String(versions.size) : "";
    if (current.length && history.length) {
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = `${copy.otherVersions} (${history.length})`;
      details.open = historyOpen;
      details.append(summary, ...history);
      list.append(details);
      if (focused) summary.focus({ preventScroll: true });
    } else if (report) {
      historyOpen = false;
    }
  }

  function renderPackages(report) {
    plan = report;
    const channel = get("inventory-channel");
    channel.textContent = [report?.target_channel, report?.target_version].filter(text).join(" · ");
    channel.hidden = !channel.textContent;
    const rows = (report?.artifacts ?? []).map(item =>
      row(item.product, `${item.platform} · ${item.kind}`, item.exists ? "local" : "declared", copy));
    fill(get("inventory-packages"), report, rows, copy, get("inventory-package-count"));
  }

  function renderTasks() {
    const controls = document.querySelectorAll("button[data-action]");
    const labels = new Map();
    for (const { dataset, textContent } of controls) {
      if (!labels.has(dataset.action)) labels.set(dataset.action, textContent.trim());
    }
    const rows = tasks.map(({ action, status, time }) => {
      return row(labels.get(action) || action, time, status, copy);
    });
    const list = get("inventory-tasks");
    list.closest(".inventory-tasks").hidden = !tasks.length;
    fill(list, tasks, rows, copy);
  }

  document.addEventListener("kyuubiki:installer-action", ({ detail }) => {
    const { action, status } = detail;
    // An overlapping click is blocked, not a second task or an end to the first.
    if (status === "running") {
      tasks.unshift({ action, status, time: new Date().toTimeString().slice(0, 8) });
      if (tasks.length > 8) tasks.pop();
    } else if (["completed", "failed"].includes(status) && tasks[0]?.action === action && tasks[0].status === "running") {
      tasks[0].status = status;
    } else return;
    renderTasks();
  });

  panel.addEventListener("click", event => {
    const button = event.target.closest("[data-overview-page]");
    if (!button) return;
    const { overviewPage, updateSection } = button.dataset;
    navigate(overviewPage);
    if (updateSection) {
      const root = get("update-panel-root");
      activateSection(root, updateSection);
      root.querySelector('[data-installer-section-target][aria-selected="true"]')?.focus();
    } else {
      document.querySelector(`.sidebar-tab[data-tab="${overviewPage}"]`).focus();
    }
  });

  function localize(language, shell) {
    copy = installerOverviewCopy(language);
    document.querySelectorAll("[data-overview-copy]").forEach(node => {
      node.textContent = copy[node.dataset.overviewCopy];
    });
    shellTabs.forEach((page, index) => {
      document.querySelector(`.sidebar-tab[data-tab="${page}"] span:last-child`).textContent = shell.tabs[index];
    });
    for (const button of panel.querySelectorAll("[data-overview-page]:not([data-update-section])")) {
      button.textContent = shell.tabs[shellTabs.indexOf(button.dataset.overviewPage)];
    }
    renderRuntime(runtime);
    renderPackages(plan);
    renderTasks();
  }

  return { localize, renderRuntime, renderPackages };
}
