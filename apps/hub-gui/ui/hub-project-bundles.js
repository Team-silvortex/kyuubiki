import { recentProjectCopy } from "./hub-home-copy.js";

export function currentProjectBundlePayload(elements) {
  return { path: elements.projectBundlePath?.value || "" };
}

export function currentProjectBundleOutputPayload(elements) {
  return {
    path: elements.projectBundlePath?.value || "",
    out: elements.projectBundleOutPath?.value || "",
  };
}

export function currentProjectBundleComparePayload(elements) {
  return {
    leftPath: elements.projectBundlePath?.value || "",
    rightPath: elements.projectBundleComparePath?.value || "",
  };
}

function confirmedCreationPath(result, requested) {
  let receipt;
  try {
    receipt = JSON.parse(result);
  } catch {
    return null;
  }
  const path = receipt?.path;
  if (receipt?.created !== true || typeof path !== "string" || !/\.kyuubiki$/i.test(path)
    || /[\u0000-\u001f]/u.test(path) || !/^(?:\/|[a-z]:[\\/]|\\\\[^\\/]+[\\/])/i.test(path)) return null;

  const supplied = String(requested ?? "").trim();
  if (!supplied) return path; // The host allocates a unique name only for an empty request.
  const expected = /\.kyuubiki$/i.test(supplied) ? supplied : supplied + ".kyuubiki";
  // A backslash is a valid POSIX filename character, not a separator.
  const comparable = value => value.startsWith("/") ? value.replace(/\/+/g, "/") : value.replaceAll("\\", "/");
  return comparable(path) === comparable(expected) ? path : null;
}

export async function runProjectBundleAction({
  action,
  language = "en",
  command,
  payload,
  invokeTauri,
  saveProjectBundleRecents,
  outputTarget,
  elements,
  setBusy,
  projectActionLabels,
  successOutput,
}) {
  const executedAt = new Date().toISOString();
  const pathField = elements.projectBundlePath;
  const originalPath = pathField?.value;
  const submitted = {
    action, executedAt,
    bundlePath: payload.leftPath ?? payload.path ?? originalPath,
    comparePath: payload.rightPath ?? elements.projectBundleComparePath?.value,
    outputPath: payload.out ?? elements.projectBundleOutPath?.value,
  };
  const tauriPayload =
    command === "guarded_mutation_action"
      ? {
          action: projectActionLabels[action] ? `project_bundle_${action.split(" ").at(-1)}` : "",
          ...payload,
        }
      : payload;

  // A later choice can have the same text as the one we submitted.
  const creating = action === "project create";
  let reselected = false;
  const onSelection = () => { reselected = true; };
  if (creating) pathField?.addEventListener?.("input", onSelection, { once: true });
  let result;
  try {
    result = await invokeTauri(command, { payload: tauriPayload });
  } catch (error) {
    const message = String(error);
    saveProjectBundleRecents({ ...submitted, status: "failed", note: message });
    outputTarget(message);
    setBusy(false, "failed");
    throw error;
  } finally {
    if (creating) pathField?.removeEventListener?.("input", onSelection);
  }

  if (creating) {
    const path = confirmedCreationPath(result, submitted.bundlePath);
    if (!path) {
      const message = recentProjectCopy(language).createUnconfirmed;
      outputTarget(message);
      setBusy(false, "failed");
      throw new Error(message);
    }
    submitted.bundlePath = path;
  }
  const renderedResult = typeof successOutput === "function"
    ? successOutput(result, !reselected && elements.projectBundlePath === pathField && pathField?.value === originalPath)
    : successOutput || result;
  saveProjectBundleRecents({ ...submitted, status: "ok", note: result });
  outputTarget(renderedResult);
  setBusy(false, "ready");
}
