import { HUB_ACTION_HISTORY_LIMIT, HUB_RECENTS_LIMIT } from "./hub-app-config.js";

export function pushRecentValue(values, value) {
  const normalized = String(value || "").trim();
  if (!normalized) {
    return values.slice(0, HUB_RECENTS_LIMIT);
  }

  return [normalized, ...values.filter((entry) => entry !== normalized)].slice(0, HUB_RECENTS_LIMIT);
}

export function summarizeProjectActionResult(value) {
  const normalized = String(value || "").replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "";
  }

  return normalized.length > 140 ? `${normalized.slice(0, 137)}...` : normalized;
}

export function formatProjectActionTime(value) {
  const normalized = String(value || "").trim();
  if (!normalized) {
    return "";
  }

  const timestamp = new Date(normalized);
  if (Number.isNaN(timestamp.getTime())) {
    return normalized;
  }

  return timestamp.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function projectActionStatus(status) {
  return String(status || "").trim() || "idle";
}

export function matchesHistoryFilter(entry, filter) {
  switch (filter) {
    case "failed":
      return projectActionStatus(entry.status) === "failed";
    case "inspect":
    case "normalize":
    case "diff":
      return entry.action.trim() === "project " + filter;
    default:
      return true;
  }
}

export function projectActionStateClass(status) {
  switch (projectActionStatus(status)) {
    case "ok":
      return "desktop-shell-state desktop-shell-state--healthy";
    case "failed":
      return "desktop-shell-state desktop-shell-state--danger";
    default:
      return "desktop-shell-state desktop-shell-state--idle";
  }
}

export function rememberProjectBundleAction(
  actions,
  action,
  { bundlePath = "", comparePath = "", outputPath = "", status = "idle", note = "", executedAt = "" } = {},
) {
  const existingActions = Array.isArray(actions) ? actions : [];
  const normalizedAction = String(action || "").trim();
  if (!normalizedAction) return existingActions.slice();

  const nextEntry = normalizeImportedProjectAction({
    action: normalizedAction, bundlePath, comparePath, outputPath, status,
    note: summarizeProjectActionResult(note), executedAt,
  });
  // Only recording an actual action supplies a new time. Importing a file is not a replay.
  if (!nextEntry.executedAt) nextEntry.executedAt = new Date().toISOString();
  const key = actionIdentity(nextEntry);
  const matches = existingActions.filter(entry => actionIdentity(entry) === key);
  // Multiple old favorites can address the same command. Do not assign a new result to an arbitrary pin.
  const previous = matches.length === 1 ? matches[0] : matches.find(entry => !entry.pinned);
  nextEntry.pinned = Boolean(previous?.pinned);
  nextEntry.favoriteLabel = String(previous?.favoriteLabel || "").trim();

  const remaining = existingActions.slice();
  if (previous) remaining.splice(remaining.indexOf(previous), 1);
  return boundedHistory([nextEntry, ...remaining]);
}

// Fill only the unreserved slots, without changing the order of retained entries.
function boundedHistory(entries, keep = entry => entry.pinned) {
  let available = HUB_ACTION_HISTORY_LIMIT - entries.filter(keep).length;
  return entries.filter(entry => {
    if (keep(entry)) return true;
    if (available <= 0) return false;
    available -= 1;
    return true;
  }).slice(0, HUB_ACTION_HISTORY_LIMIT);
}

export function normalizeImportedProjectAction(entry) {
  const normalizedAction = String(entry?.action || "").trim();
  if (!normalizedAction) {
    return null;
  }

  return {
    action: normalizedAction,
    bundlePath: String(entry?.bundlePath || "").trim(),
    comparePath: String(entry?.comparePath || "").trim(),
    outputPath: String(entry?.outputPath || "").trim(),
    status: projectActionStatus(entry?.status),
    note: String(entry?.note || ""),
    executedAt: String(entry?.executedAt || "").trim(),
    pinned: Boolean(entry?.pinned),
    favoriteLabel: String(entry?.favoriteLabel || "").trim(),
  };
}

const historyTextFields = ["bundlePath", "comparePath", "outputPath", "status", "note", "executedAt", "favoriteLabel"];

export function isProjectHistoryAction(entry) {
  // Coercion can turn ["draft.txt"] into an existing path or "false" into a pin.
  return typeof entry?.action === "string" && entry.action.trim() !== ""
    && (entry.pinned == null || typeof entry.pinned === "boolean")
    && historyTextFields.every(field => entry[field] == null || typeof entry[field] === "string");
}

export function groupHistoryByAction(actions) {
  const groups = new Map();
  for (const entry of actions) {
    const key = actionIdentity(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

export function mergeProjectActionHistory(existingActions, importedActions) {
  const local = existingActions.filter(isProjectHistoryAction);
  const groups = groupHistoryByAction(local);
  // If the file names an ambiguous local group, keep it whole. Evicting one
  // edition would turn the same file into an unambiguous overwrite on retry.
  const conflicts = new Set();
  if (groups.size < local.length) {
    for (const entry of importedActions) {
      if (!isProjectHistoryAction(entry)) continue;
      const key = actionIdentity(entry);
      if (groups.get(key)?.length > 1) conflicts.add(key);
    }
  }
  const keep = entry => entry.pinned || conflicts.has(actionIdentity(entry));
  const available = HUB_ACTION_HISTORY_LIMIT - local.filter(keep).length;
  // Reserve even unchanged rows so repeating the same import cannot page in later entries.
  const accepted = new Map();
  let importedCount = 0;

  for (const entry of importedActions) {
    if (accepted.size >= available) break;
    if (!isProjectHistoryAction(entry)) continue;
    const normalized = normalizeImportedProjectAction(entry);
    if (!normalized) continue;
    const key = actionIdentity(normalized);
    const matches = groups.get(key);
    if (conflicts.has(key) || matches?.[0].pinned || accepted.has(key)) continue;
    const previous = matches?.[0];
    // Compare normalized fields, but don't rewrite the original row for an unchanged entry.
    const before = previous && normalizeImportedProjectAction(previous);
    if (before && !normalized.executedAt) normalized.executedAt = before.executedAt;
    const changed = !before || Object.keys(normalized).some(field => normalized[field] !== before[field]);
    if (changed) importedCount++;
    accepted.set(key, changed ? normalized : previous);
  }

  if (!importedCount) return { actions: existingActions, importedCount };
  const remaining = local.filter(entry => !accepted.has(actionIdentity(entry)));
  return { actions: boundedHistory([...accepted.values(), ...remaining], keep), importedCount };
}

export function actionIdentity(entry) {
  return JSON.stringify([
    String(entry?.action || "").trim(),
    String(entry?.bundlePath || "").trim(),
    String(entry?.comparePath || "").trim(),
    String(entry?.outputPath || "").trim(),
  ]);
}

export function shellQuote(value) {
  const normalized = String(value || "");
  if (!normalized) {
    return "''";
  }

  return `'${normalized.replace(/'/g, `'\\''`)}'`;
}

export function buildProjectCliCommand(entry) {
  const action = String(entry?.action || "").trim();
  const bundlePath = String(entry?.bundlePath || "").trim();
  const comparePath = String(entry?.comparePath || "").trim();
  const outputPath = String(entry?.outputPath || "").trim();

  switch (action) {
    case "project inspect":
      return `kyuubiki project inspect ${shellQuote(bundlePath)} --json`;
    case "project validate":
      return `kyuubiki project validate ${shellQuote(bundlePath)} --json`;
    case "project normalize":
      return `kyuubiki project normalize ${shellQuote(bundlePath)} --out ${shellQuote(outputPath)}`;
    case "project unpack":
      return `kyuubiki project unpack ${shellQuote(bundlePath)} --out ${shellQuote(outputPath)}`;
    case "project pack":
      return `kyuubiki project pack ${shellQuote(bundlePath)} --out ${shellQuote(outputPath)}`;
    case "project diff":
      return `kyuubiki project diff ${shellQuote(bundlePath)} ${shellQuote(comparePath)} --json`;
    default:
      return "";
  }
}

export function buildPythonMacroStub(entry) {
  const action = String(entry?.action || "").trim();
  const bundlePath = JSON.stringify(String(entry?.bundlePath || "").trim());
  const comparePath = JSON.stringify(String(entry?.comparePath || "").trim());
  const outputPath = JSON.stringify(String(entry?.outputPath || "").trim());
  const label = JSON.stringify(String(entry?.favoriteLabel || entry?.action || "favorite-workflow").trim());

  switch (action) {
    case "project create":
      return `# Pwdt Workbench launcher: ${JSON.parse(label)}\nawait ky.invoke("hub/projectCreate", {"path": ${bundlePath}})\n`;
    case "project inspect":
      return `# Pwdt Workbench launcher: ${JSON.parse(label)}\nawait ky.invoke("hub/projectInspect", {"path": ${bundlePath}})\n`;
    case "project validate":
      return `# Pwdt Workbench launcher: ${JSON.parse(label)}\nawait ky.invoke("hub/projectValidate", {"path": ${bundlePath}})\n`;
    case "project normalize":
      return `# Pwdt Workbench launcher: ${JSON.parse(label)}\nawait ky.invoke("hub/projectNormalize", {"path": ${bundlePath}, "out": ${outputPath}})\n`;
    case "project unpack":
      return `# Pwdt Workbench launcher: ${JSON.parse(label)}\nawait ky.invoke("hub/projectUnpack", {"path": ${bundlePath}, "out": ${outputPath}})\n`;
    case "project pack":
      return `# Pwdt Workbench launcher: ${JSON.parse(label)}\nawait ky.invoke("hub/projectPack", {"path": ${bundlePath}, "out": ${outputPath}})\n`;
    case "project diff":
      return `# Pwdt Workbench launcher: ${JSON.parse(label)}\nawait ky.invoke("hub/projectDiff", {"leftPath": ${bundlePath}, "rightPath": ${comparePath}})\n`;
    default:
      return "";
  }
}

export async function copyHistoryText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some WebViews have no clipboard API, others reject only the write.
    return false;
  }
}

export function sortProjectActionHistory(actions) {
  return [...actions].sort((left, right) => {
    if (Boolean(left?.pinned) !== Boolean(right?.pinned)) {
      return left?.pinned ? -1 : 1;
    }

    const leftTime = new Date(String(left?.executedAt || "")).getTime();
    const rightTime = new Date(String(right?.executedAt || "")).getTime();
    return (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime);
  });
}
