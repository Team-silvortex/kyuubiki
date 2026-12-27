import { credentialIssue, modelProvider, modelRequestUrl } from "./hub-model-protocol.js";
import { confirmHub } from "./hub-confirmation.js";
import { credentialCopy } from "./hub-credential-copy.js";
import { publicModelId } from "./hub-lese-planners.js";

const INDEX = "kyuubiki.hub.model-connections.v1";
const revisionPattern = /^[0-9a-f]{32}$/;

export function credentialBinding(protocol, baseUrl) {
  try {
    const url = modelRequestUrl(protocol, baseUrl);
    if (url.protocol !== "https:" || url.username || url.password ||
        url.search || url.hash || /[?#]/.test(url.href) || url.href.length > 1024) return;
    return { protocol, endpoint: url.href };
  } catch { return; }
}

const same = (a, b) => !!a && a.protocol === b?.protocol && a.endpoint === b.endpoint;
const title = binding => [binding.model, binding.protocol, binding.endpoint].filter(Boolean).join(" · ");

export function connectionPreference(row) {
  const binding = credentialBinding(row?.protocol, row?.endpoint);
  if (!binding || !same(binding, row)) return;
  if (publicModelId(row.model)) {
    binding.model = row.model;
    if (Number.isSafeInteger(row.repliedAt) && row.repliedAt > 0 && row.repliedAt <= Date.now())
      binding.repliedAt = row.repliedAt;
  }
  return binding;
}

// Preferences are only a connection picker. Never persist credential values,
// revisions or an authorization grant in browser storage.
function connections() {
  try {
    const rows = JSON.parse(window.localStorage.getItem(INDEX) || "[]");
    if (Array.isArray(rows)) return rows.slice(0, 64).map(connectionPreference).filter(Boolean);
  } catch { /* The exact endpoint can still be looked up without this index. */ }
  return [];
}

// Expose one operation to the model adapter, never the general desktop bridge.
export function savedModelTransport(invokeTauri, recordReply) {
  const send = (payload, onProgress) => {
    const Channel = globalThis.window?.__TAURI__?.core?.Channel;
    if (!onProgress || !Channel) return invokeTauri("model_completion", payload);
    const progress = new Channel();
    progress.onmessage = step => {
      if (["connection", "request", "response"].includes(step)) onProgress(step);
    };
    return invokeTauri("model_completion", { ...payload, progress });
  };
  send.recordReply = recordReply;
  return send;
}

export function bindModelCredentials({ e, state, invokeTauri, active, invalidate, syncAssistantSettingsFromInputs }) {
  const panel = document.getElementById("model-credentials");
  const key = e.assistantApiKey, address = e.assistantBaseUrl, protocol = e.assistantModelPreset, model = e.assistantModelName;
  const current = () => credentialBinding(protocol.value, address.value.trim());
  const text = () => credentialCopy(state.language);
  const control = id => document.getElementById("model-credential-" + id);
  const note = control("note"), save = control("save");
  const remove = control("delete"), check = control("check");
  const native = !!window.__TAURI__?.core?.invoke;
  let rows = connections(), epoch = 0, pending = false, selected, revision, warning, checked = false;

  let diagnostic, deferred;
  function savedRevision() {
    if (!key.value.trim() && same(selected, current())) return revision;
  }

  function blocked() {
    if (!native || !current()) return;
    if (pending) return text().pending;
    if (!key.value.trim() && warning && !revision) return text()[warning];
  }

  function render() {
    if (!native) return;
    const t = text(), binding = current(), typed = !!key.value.trim(), locked = active() || pending;
    const known = !!revision && same(selected, binding);
    panel.hidden = !binding && !address.value;
    panel.dataset.tone = warning ? "warning" : savedRevision() ? "saved" : "";
    note.textContent = pending ? t.pending : warning ? t[warning] : !binding ? t.local :
      known ? typed ? t.override : t.active + " · " + new URL(binding.endpoint).host :
      typed ? t.session : checked ? t.empty : t.check;
    if (warning && diagnostic) note.textContent += " [BYOK:" + diagnostic + "]";
    const row = known && !typed && !pending && !warning && rows.find(r => same(r, binding));
    if (row?.repliedAt && row.model === model.value.trim()) {
      note.textContent += " · " + t.lastReply + ": " + row.model + " · " +
        new Date(row.repliedAt).toISOString().slice(0,16).replace("T", " ") + " UTC";
    }
    key.placeholder = savedRevision() ? t.active : "";
    check.hidden = !binding;
    check.textContent = t.check;
    check.disabled = !!locked;
    save.hidden = !binding || (known && !typed);
    save.textContent = known ? t.replace : t.save;
    save.disabled = !!locked || !typed;
    remove.hidden = !known;
    remove.textContent = t.remove;
    remove.disabled = !!locked;
    for (const button of [save, check, remove]) button.title = binding ? title(binding) : "";
  }

  function remember(binding, present, profile) {
    const existing = connections();
    rows = existing.filter(row => !same(row, binding));
    if (present) {
      const previous = existing.find(row => same(row, binding));
      rows.unshift(connectionPreference({ ...(profile ?? previous), ...binding }));
      rows.length = Math.min(rows.length, 64);
    }
    try { window.localStorage.setItem(INDEX, JSON.stringify(rows)); }
    catch { if (present) warning = "index"; }
    key.dispatchEvent(new Event("hub-connections-changed"));
  }

  async function operate(action, resume = false) {
    const binding = current();
    if (!native || !binding || active() || pending) return;
    const token = key.value.trim();
    if (action === "save" && !/^[\x21-\x7e]{1,2400}$/.test(token)) {
      warning = "invalid";
      return render();
    }
    if (action === "delete" && !revision) return;
    if (action === "delete" || (action === "save" && revision)) {
      const before = epoch, expected = revision;
      const message = (action === "delete" ? text().confirmDelete : text().confirmReplace) + "\n" + title(binding);
      if (!await confirmHub(message) || before !== epoch || expected !== revision || active() || pending ||
          !same(binding, current()) || key.value.trim() !== token) return;
    }
    const input = action === "status" ? { action } :
      action === "delete" ? { action, expected: revision } : { action, expected: revision ?? null, token };
    deferred = undefined;
    const ticket = ++epoch, chosenModel = model.value.trim();
    pending = true;
    warning = diagnostic = undefined;
    render();
    try {
      const status = await invokeTauri("model_credential", { binding, action: input, ...(resume && { resume: true }) });
      if (!(status?.revision === null || (typeof status?.revision === "string" && revisionPattern.test(status.revision))) ||
          (action === "save" && !status.revision) || (action === "delete" && status.revision)) {
        diagnostic = "RECEIPT";
        throw Error();
      }
      // A delayed read cannot undo a later save, selection or deletion.
      if (action === "status" && epoch !== ticket) return;
      const missing = action === "status" && !status.revision && rows.some(row => same(row, binding));
      const resetHistory = action === "save" || (revision && revision !== status.revision) ||
        !rows.some(row => same(row, binding) && row.model);
      remember(binding, !!status.revision, resetHistory ? {model: chosenModel} : undefined);
      if (epoch !== ticket || !same(binding, current())) return;
      checked = true;
      selected = binding;
      revision = status.revision ?? undefined;
      if (missing) warning = "missing";
      if (action === "save" && key.value.trim() === token) {
        key.value = "";
        state.assistantApiKey = "";
        syncAssistantSettingsFromInputs();
      }
      invalidate();
    } catch (error) {
      if (epoch !== ticket) return;
      revision = undefined;
      const category = credentialIssue(error);
      warning = category ?? "unavailable";
      if (!category) diagnostic ??= "BRIDGE";
      else if (category === "unavailable") diagnostic = "DEVICE";
    } finally {
      if (epoch === ticket) pending = false;
      render();
    }
  }

  function reset() {
    epoch++;
    pending = false;
    checked = false;
    deferred = selected = revision = warning = diagnostic = undefined;
    render();
  }
  function activate() {
    // Home, local study and the local guide do not need a device unlock.
    // Retire the deferred lookup before invoking native code, even on denial.
    if (deferred && same(deferred, current()) && !key.value.trim() && !active() && !pending) {
      void operate("status", true);
    } else render();
  }
  function refresh(event) {
    if (active()) return;
    reset();
    const binding = current();
    const profile = rows.find(row => same(row, binding));
    if (profile?.model && !model.value.trim()) {
      model.value = profile.model;
      syncAssistantSettingsFromInputs();
      key.dispatchEvent(new Event("hub-profile-applied"));
      model.dispatchEvent(new Event("input", { bubbles: true }));
    }
    // Restore nonsecret preferences immediately, even if the picker index was lost.
    if (event?.type === "hub-credential-ready") {
      deferred = binding;
      if ((state.assistantOpen && state.assistantMode === "llm") || document.getElementById("mission-room")?.open)
        activate();
    } else if (profile || (binding && event?.target === protocol && modelProvider(binding.protocol, binding.endpoint))) {
      void operate("status", true);
    }
  }
  if (native) {
    address.addEventListener("input", reset);
    address.addEventListener("change", refresh);
    protocol.addEventListener("change", refresh);
    model.addEventListener("input", render);
    key.addEventListener("hub-credential-ready", refresh);
    key.addEventListener("input", () => {
      if (warning === "invalid") warning = undefined;
      activate();
    });
    check.onclick = () => void operate("status");
    save.onclick = () => void operate("save");
    remove.onclick = () => void operate("delete");
    new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    render();
  }
  const completeSaved = savedModelTransport(invokeTauri, (binding, usedRevision, name) => {
    if (!publicModelId(name) || usedRevision !== savedRevision() || !same(binding, current()) ||
        name !== model.value.trim() || pending) return;
    remember(binding, true, {model:name, repliedAt:Date.now()});
    render();
  });
  const connection = () => {
    const saved = savedRevision();
    return { savedRevision: saved, completeSaved: saved ? completeSaved : undefined };
  };
  return { connection, blocked, render, activate, profiles: () => native ? rows : [] };
}
