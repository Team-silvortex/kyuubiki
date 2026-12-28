import { remoteNodeTargetKey } from "./remote-node-executor.js";

function formatTime(unixMs) {
  return typeof unixMs === "number" && unixMs > 0 ? new Date(unixMs).toLocaleString() : "n/a";
}

function timelineEntriesFor(node) {
  return Array.isArray(node?.workflow_snapshots) ? [...node.workflow_snapshots].slice().reverse() : [];
}


function titleCase(value) {
  return value
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function stringifyDetailValue(value) {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function workflowKindMeta(kind) {
  return kind === "mesh_rollout_stage" ? "Mesh rollout" : "Remote action";
}

function stageMeta(stage) {
  const normalized = stage || "unknown";
  if (normalized.includes("preflight")) return { label: "Preflight", tone: "preflight" };
  if (normalized.includes("bootstrap")) return { label: "Bootstrap", tone: "bootstrap" };
  if (normalized.includes("start")) return { label: "Start agent", tone: "start" };
  if (normalized.includes("probe")) return { label: "Probe", tone: "probe" };
  return { label: titleCase(normalized), tone: "neutral" };
}

function statusMeta(status) {
  if (status === "succeeded") return { label: "Healthy", tone: "healthy" };
  if (status === "failed") return { label: "Failed", tone: "failed" };
  return { label: titleCase(status || "unknown"), tone: "neutral" };
}

function diagnosisMeta(entry) {
  if (entry.status === "failed") {
    return { label: "Recovery needed", tone: "failed" };
  }
  if (entry.status === "succeeded" && (entry.stage || "").includes("preflight")) {
    return { label: "Ready for rollout", tone: "healthy" };
  }
  if ((entry.stage || "").includes("start")) {
    return { label: "Runtime transition", tone: "active" };
  }
  return { label: "Observed transition", tone: "neutral" };
}

function renderSemanticBadges(entry) {
  const status = statusMeta(entry.status);
  const diagnosis = diagnosisMeta(entry);
  return `
    <span class="remote-node-timeline__badges">
      <span class="remote-node-timeline__badge" data-tone="${status.tone}" title="${escapeAttribute(entry.status || "unknown")}">${escapeHtml(status.label)}</span>
      <span class="remote-node-timeline__badge" data-tone="${diagnosis.tone}">${escapeHtml(diagnosis.label)}</span>
      <span>${formatTime(entry.recorded_at_unix_ms)}</span>
    </span>
  `;
}

function renderSnapshot(entry) {
  return `
    <strong>${escapeHtml(workflowKindMeta(entry.workflow_kind))} · ${escapeHtml(stageMeta(entry.stage).label)}</strong>
    ${renderSemanticBadges(entry)}
    ${entry.summary ? `<span>${escapeHtml(entry.summary)}</span>` : ""}
  `;
}

function detailValue(details, key, fallback = "n/a") {
  const value = details[key];
  return escapeHtml(value === undefined || value === null || value === "" ? fallback : stringifyDetailValue(value));
}

function renderSummarySlots(details) {
  return `
    <div class="remote-node-timeline__summary-grid">
      <div class="remote-node-timeline__summary-slot">
        <span>Target host</span>
        <code>${detailValue(details, "target_host")}</code>
      </div>
      <div class="remote-node-timeline__summary-slot">
        <span>Agent id</span>
        <code>${detailValue(details, "agent_id")}</code>
      </div>
      <div class="remote-node-timeline__summary-slot">
        <span>Control mode</span>
        <code>${detailValue(details, "control_mode", "orchestrated")}</code>
      </div>
      <div class="remote-node-timeline__summary-slot">
        <span>Cluster id</span>
        <code>${detailValue(details, "cluster_id")}</code>
      </div>
    </div>
  `;
}

function renderAdditionalDetails(details) {
  const reservedKeys = new Set(["target_host", "agent_id", "control_mode", "cluster_id"]);
  const entries = Object.entries(details).filter(([key]) => !reservedKeys.has(key));
  if (entries.length === 0) return "";
  return entries.map(([key, value]) => `
      <div class="remote-node-timeline__detail-row">
        <span>${escapeHtml(key)}</span>
        <code>${escapeHtml(stringifyDetailValue(value))}</code>
      </div>
    `).join("");
}

function recommendedActions(entry, details) {
  const actions = [];
  const summary = (entry.summary || "").toLowerCase();
  const stage = entry.stage || "";
  const controlMode = details.control_mode || "";
  const hasCluster = Boolean(details.cluster_id);

  if (entry.status === "failed") {
    actions.push({ kind: "probe", label: "Probe again", detail: "Verify whether the node is still reachable." });
  }
  if (stage.includes("preflight")) {
    actions.push({ kind: "mesh-preflight", label: "Retry mesh preflight", detail: "Review peer endpoints and cluster id before retrying." });
    if (!hasCluster) {
      actions.push({ kind: "focus-cluster", label: "Set cluster id", detail: "Set a mesh cluster id for this node before continuing the rollout." });
    }
  }
  if (stage.includes("bootstrap")) {
    actions.push({ kind: "bootstrap", label: "Re-run bootstrap", detail: "Confirm the remote workspace path and SSH target first." });
  }
  if (stage.includes("start")) {
    actions.push({ kind: "start", label: "Start agent again", detail: "Check agent identity, advertise host, and agent port first." });
  }
  if (summary.includes("certificate") || summary.includes("cert")) {
    actions.push({ kind: "resolve-certificate", label: "Resolve certificate state", detail: "Align or re-issue the node certificate from inventory." });
    actions.push({ kind: "focus-certificate", label: "Open certificate binding", detail: "Jump to the certificate binding and inventory controls for this node." });
  }
  if (summary.includes("peer") || summary.includes("cluster")) {
    actions.push({ kind: "focus-peer-endpoints", label: "Inspect mesh fields", detail: "Check peer endpoints for duplicates, empty values, or unreachable hosts." });
  }
  if (controlMode === "offline_mesh" && entry.status === "succeeded" && stage.includes("preflight")) {
    actions.push({ kind: "start", label: "Start agent", detail: "This node looks ready for mesh rollout and agent start." });
  }
  return actions.filter((action, index, list) => list.findIndex((entryItem) => entryItem.kind === action.kind && entryItem.label === action.label) === index);
}

function renderRecommendations(entry, details, selectedNodeIndex) {
  const actions = recommendedActions(entry, details);
  if (actions.length === 0) return "";
  return `
    <div class="remote-node-timeline__recommendations">
      <span class="remote-node-timeline__detail-section-title">Recommended actions</span>
      <div class="remote-node-timeline__recommendation-list">
        ${actions.map((action) => `
          <div class="remote-node-timeline__recommendation-item">
            <strong>${escapeHtml(action.detail)}</strong>
            <button
              class="remote-node-timeline__recommendation-action"
              data-recommended-action="${escapeAttribute(action.kind)}"
              data-recommended-node-index="${selectedNodeIndex}"
            >${escapeHtml(action.label)}</button>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderDetails(entry, selectedNodeIndex) {
  if (!entry) {
    return `<article class="remote-node-timeline__details remote-node-timeline__details--empty"><strong>Snapshot details</strong><span>Select a workflow snapshot to inspect its structured contract fields.</span></article>`;
  }
  const details = entry.details && typeof entry.details === "object" ? entry.details : {};
  const additional = renderAdditionalDetails(details);
  return `
    <article class="remote-node-timeline__details">
      ${renderSnapshot(entry)}
      ${renderSummarySlots(details)}
      ${renderRecommendations(entry, details, selectedNodeIndex)}
      ${additional ? `
        <div class="remote-node-timeline__detail-section">
          <span class="remote-node-timeline__detail-section-title">Additional fields</span>
          <div class="remote-node-timeline__detail-grid">${additional}</div>
        </div>
      ` : ""}
    </article>
  `;
}

export function createRemoteNodeTimelineController({ host, getLastNodes, runRecommendedAction }) {
  let selectedNodeIndex = null;
  let selectedEntryIndex = 0;
  let selectedNodeIdentity = "";
  let lastSeenLatestSnapshotKey = "";

  const latestSnapshotKeyFor = (node) => {
    const latest = timelineEntriesFor(node)[0];
    return latest ? `${latest.stage || "unknown"}::${latest.recorded_at_unix_ms || 0}::${latest.status || "unknown"}` : "";
  };

  // Re-resolve the exact target on every registry refresh, even if its old row still exists.
  const keepNodeContext = (nodes) => {
    if (!selectedNodeIdentity) return null;
    let index = null;
    for (let i = 0; i < nodes.length; i++) {
      if (remoteNodeTargetKey(nodes[i]) !== selectedNodeIdentity) continue;
      if (index !== null) return null;
      index = i;
    }
    return index;
  };

  const renderTimeline = (visibleNodes) => {
    if (!host) return;
    const nodes = getLastNodes();
    selectedNodeIndex = keepNodeContext(nodes);
    const node = selectedNodeIndex === null ? null : nodes[selectedNodeIndex];
    if (!node || (visibleNodes && !visibleNodes.includes(node))) {
      selectedNodeIdentity = "";
      selectedNodeIndex = null;
      selectedEntryIndex = 0;
      lastSeenLatestSnapshotKey = "";
      host.hidden = true;
      host.replaceChildren();
      return;
    }
    host.hidden = false;
    const entries = timelineEntriesFor(node);
    const latestSnapshotKey = latestSnapshotKeyFor(node);
    const shouldFollowLatest = latestSnapshotKey && latestSnapshotKey !== lastSeenLatestSnapshotKey;
    if (shouldFollowLatest) {
      selectedEntryIndex = 0;
      lastSeenLatestSnapshotKey = latestSnapshotKey;
    }
    const activeEntry = entries[selectedEntryIndex] || entries[0] || null;
    host.innerHTML = entries.length === 0
      ? `<article class="remote-node-timeline__empty"><strong>${escapeHtml(node.label || node.target_host)}</strong><span>No workflow snapshots recorded yet.</span></article>`
      : `
        <article class="remote-node-timeline__header">
          <strong>${escapeHtml(node.label || node.target_host)}</strong>
          <span>${escapeHtml(node.agent_id || "agent unset")} · ${escapeHtml(node.control_mode || "orchestrated")}</span>
          <span>${entries.length} snapshot(s) · latest ${formatTime(entries[0]?.recorded_at_unix_ms)}</span>
          <span class="remote-node-timeline__follow-state" data-fresh="${shouldFollowLatest ? "true" : "false"}">
            ${shouldFollowLatest ? "Auto-focused latest snapshot" : "Following selected node context"}
          </span>
        </article>
        <div class="remote-node-timeline__body">
          <div class="remote-node-timeline__list">
            ${entries.map((entry, index) => `
              <button type="button"
                class="remote-node-timeline__item"
                data-status="${escapeAttribute(entry.status || "unknown")}"
                data-stage-tone="${escapeAttribute(stageMeta(entry.stage).tone)}"
                data-timeline-entry-index="${index}"
                aria-pressed="${index === selectedEntryIndex}"
                data-latest="${index === 0 ? "true" : "false"}"
              >
                ${renderSnapshot(entry)}
              </button>
            `).join("")}
          </div>
          ${renderDetails(activeEntry, selectedNodeIndex)}
        </div>
      `;
  };

  const selectNode = (nodeIndex) => {
    const node = getLastNodes()[nodeIndex];
    selectedEntryIndex = 0;
    selectedNodeIdentity = node ? remoteNodeTargetKey(node) : "";
    lastSeenLatestSnapshotKey = node ? latestSnapshotKeyFor(node) : "";
    renderTimeline();
  };

  const selectEntry = (entryIndex) => {
    selectedEntryIndex = typeof entryIndex === "number" && entryIndex >= 0 ? entryIndex : 0;
    renderTimeline();
  };


  host?.addEventListener("click", (event) => {
    const action = event.target.closest("[data-recommended-action]");
    if (action?.dataset.recommendedAction && action.dataset.recommendedNodeIndex) {
      const index = Number(action.dataset.recommendedNodeIndex);
      if (keepNodeContext(getLastNodes()) !== index) return;
      runRecommendedAction?.(action.dataset.recommendedAction, index);
      return;
    }
    const entry = event.target.closest("[data-timeline-entry-index]");
    if (!entry?.dataset.timelineEntryIndex) return;
    const keepFocus = host.ownerDocument.activeElement === entry;
    selectEntry(Number(entry.dataset.timelineEntryIndex));
    if (keepFocus) host.querySelector('[data-timeline-entry-index][aria-pressed="true"]')?.focus({ preventScroll: true });
  });

  return {
    selectedIndex: () => selectedNodeIndex,
    renderTimeline,
    selectEntry,
    selectNode,
  };
}
