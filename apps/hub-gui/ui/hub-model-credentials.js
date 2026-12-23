import { modelRequestUrl } from "./hub-model-protocol.js";
import { confirmHub } from "./hub-confirmation.js";
import { credentialCopy } from "./hub-credential-copy.js";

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
const title = binding => binding.protocol + " · " + binding.endpoint;

// Preferences are only a connection picker. Never persist credential values,
// revisions or an authorization grant in browser storage.
function connections() {
  try {
    const rows = JSON.parse(window.localStorage.getItem(INDEX) || "[]");
    if (Array.isArray(rows)) return rows.flatMap(row => {
      const binding = credentialBinding(row?.protocol, row?.endpoint);
      return binding && same(binding, row) ? [binding] : [];
    });
  } catch { /* The exact endpoint can still be looked up without this index. */ }
  return [];
}

// Expose one operation to the model adapter, never the general desktop bridge.
export function savedModelTransport(invokeTauri) {
  return payload => invokeTauri("model_completion", payload);
}

export function bindModelCredentials({ e, state, invokeTauri, active, invalidate, syncAssistantSettingsFromInputs }) {
  const panel = document.getElementById("model-credentials");
  const key = e.assistantApiKey, address = e.assistantBaseUrl, protocol = e.assistantModelPreset;
  const current = () => credentialBinding(protocol.value, address.value.trim());
  const text = () => credentialCopy(state.language);
  const control = id => document.getElementById("model-credential-" + id);
  const note = control("note"), list = control("list"), save = control("save");
  const remove = control("delete"), check = control("check");
  const native = !!window.__TAURI__?.core?.invoke;
  let rows = connections(), epoch = 0, pending = false, selected, revision, warning, checked = false;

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
    panel.hidden = !binding && !rows.length && !address.value;
    panel.dataset.tone = warning ? "warning" : savedRevision() ? "saved" : "";
    note.textContent = pending ? t.pending : warning ? t[warning] : !binding ? t.local :
      known ? typed ? t.override : t.active + " · " + new URL(binding.endpoint).host :
      checked && !typed ? t.empty : t.session;
    key.placeholder = savedRevision() ? t.active : "";
    list.hidden = !rows.length;
    list.setAttribute("aria-label", t.list);
    list.replaceChildren(new Option(t.list, ""), ...rows.map((row, i) => new Option(title(row), String(i))));
    list.disabled = !!locked;
    check.hidden = !binding;
    check.textContent = t.check;
    check.disabled = !!locked;
    save.hidden = !binding || !typed;
    save.textContent = known ? t.replace : t.save;
    save.disabled = !!locked;
    remove.hidden = !known;
    remove.textContent = t.remove;
    remove.disabled = !!locked;
    for (const button of [save, check, remove]) button.title = binding ? title(binding) : "";
  }

  function remember(binding, present) {
    rows = connections().filter(row => !same(row, binding));
    if (present) rows.unshift(binding);
    try { window.localStorage.setItem(INDEX, JSON.stringify(rows)); }
    catch { if (present) warning = "index"; }
  }

  async function operate(action) {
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
    const ticket = ++epoch;
    pending = true;
    warning = undefined;
    render();
    try {
      const status = await invokeTauri("model_credential", { binding, action: input });
      if (!(status?.revision === null || (typeof status?.revision === "string" && revisionPattern.test(status.revision))) ||
          (action === "save" && !status.revision) || (action === "delete" && status.revision)) throw Error();
      // Keep the index accurate even if the user navigated to a different connection.
      const missing = action === "status" && !status.revision && rows.some(row => same(row, binding));
      remember(binding, !!status.revision);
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
      warning = error === "credential_changed" ? "missing" : error === "credential_invalid" ? "invalid" : "unavailable";
    } finally {
      if (epoch === ticket) pending = false;
      render();
    }
  }

  function reset() {
    epoch++;
    pending = false;
    checked = false;
    selected = revision = warning = undefined;
    render();
  }
  function refresh() {
    if (active()) return;
    reset();
    if (rows.some(row => same(row, current()))) void operate("status");
  }
  if (native) {
    address.addEventListener("input", reset);
    address.addEventListener("change", refresh);
    protocol.addEventListener("change", refresh);
    key.addEventListener("hub-credential-ready", refresh);
    key.addEventListener("input", () => {
      if (warning === "invalid") warning = undefined;
      render();
    });
    check.onclick = () => void operate("status");
    save.onclick = () => void operate("save");
    remove.onclick = () => void operate("delete");
    list.onchange = () => {
      if (active() || pending || list.value === "") return;
      const row = rows[Number(list.value)];
      if (!row) return;
      address.value = row.endpoint;
      protocol.value = row.protocol;
      address.dispatchEvent(new Event("input"));
      protocol.dispatchEvent(new Event("change"));
    };
    new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    render();
  }
  const completeSaved = savedModelTransport(invokeTauri);
  const connection = () => {
    const saved = savedRevision();
    return { savedRevision: saved, completeSaved: saved ? completeSaved : undefined };
  };
  return { panel, connection, blocked, render };
}
