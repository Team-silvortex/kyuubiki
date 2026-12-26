import { modelOptions, providerCopy } from "./shared/model-providers.js";
import { modelProvider, providers as directory } from "./hub-model-protocol.js";
import { credentialCopy } from "./hub-credential-copy.js";

function prompt(label) {
  const option = new Option(label, "");
  option.disabled = true;
  return option;
}

// One form moves between the assistant and AI study. These selectors are a
// view over the same canonical endpoint, wire protocol and model as Lese.
export function bindModelPicker({ e, state, profiles, active }) {
  const form = document.getElementById("assistant-connection");
  const vendor = document.getElementById("assistant-provider");
  const picker = document.getElementById("assistant-model-picker");
  const protocol = e.assistantModelPreset, address = e.assistantBaseUrl;
  const model = e.assistantModelName, key = e.assistantApiKey;
  const fields = [vendor, picker];
  const emit = (input, type) => input.dispatchEvent(new Event(type, { bubbles: true }));
  let provider, custom = false, manual = false, saved = "";
  const choices = new Map();

  function renderProviders(t) {
    const group = document.createElement("optgroup");
    group.label = credentialCopy(state.language).list;
    const matched = new Set();
    const explicit = profiles().find(row =>
      row.protocol === protocol.value && modelProvider(row.protocol, row.endpoint) === provider);
    choices.clear();
    let selected = provider?.id ?? (custom ? "custom" : "");
    for (const row of profiles()) {
      const preset = modelProvider(row.protocol, row.endpoint);
      const primary = preset && (preset === provider ? row === explicit : !matched.has(preset.id));
      const id = primary ? preset.id : "saved:" + choices.size;
      // The selected model is editable independently of a saved connection.
      const label = [preset?.label ?? row.endpoint, row.protocol].filter(Boolean).join(" · ");
      if (primary) matched.add(preset.id);
      if (protocol.value === row.protocol && (preset ? preset === provider : address.value === row.endpoint))
        selected = id;
      choices.set(id, { provider: preset, profile: row });
      group.append(new Option(label, id));
    }
    const rest = directory.filter(p => !matched.has(p.id)).map(p => {
      choices.set(p.id, { provider: p });
      return new Option(p.label, p.id);
    });
    vendor.replaceChildren(prompt(t.chooseProvider), ...(group.childElementCount ? [group] : []),
      ...rest, new Option(t.custom, "custom"));
    vendor.value = selected;
  }

  function render() {
    const t = providerCopy(state.language);
    const models = modelOptions(provider, saved);
    document.getElementById("assistant-provider-label").textContent = t.provider;
    document.getElementById("assistant-id-label").textContent =
      document.getElementById("assistant-model-label").textContent + " ID";
    renderProviders(t);
    picker.replaceChildren(prompt(t.chooseModel), ...models.map(id => new Option(id, id)),
      new Option(t.custom, ":custom"));
    picker.value = manual ? ":custom" : model.value.trim();
    for (const option of protocol.options)
      option.disabled = !!provider && !provider.protocols.includes(option.value);
    protocol.closest("label").hidden = !custom && !(provider?.protocols.length > 1);
    address.closest("label").hidden = !custom;
    picker.closest("label").hidden = custom || (!!provider && !models.length);
    model.closest("label").hidden = !manual;
    key.closest("label").hidden = !custom && !provider;
    lock();
  }
  function lock() {
    vendor.disabled = !!active();
    picker.disabled = !provider || !!active();
  }
  function restore() {
    provider = modelProvider(protocol.value, address.value.trim());
    custom = !provider && !!(address.value || model.value || key.value);
    saved = provider ? model.value.trim() : "";
    manual = custom || (!!provider && !modelOptions(provider, saved).length);
    render();
  }
  vendor.addEventListener("change", () => {
    if (active()) return render();
    const choice = choices.get(vendor.value);
    provider = choice?.provider;
    custom = !provider;
    saved = choice?.profile?.model ?? "";
    manual = custom || !modelOptions(provider, saved).length;
    key.value = state.assistantApiKey = "";
    model.value = saved;
    address.value = provider?.base ?? choice?.profile?.endpoint ?? "";
    protocol.value = choice?.profile?.protocol ?? provider?.protocols[0] ?? "chat";
    render();
    emit(address, "input");
    emit(protocol, "change");
  });
  picker.addEventListener("change", () => {
    if (active() || !provider) return render();
    manual = picker.value === ":custom";
    model.value = manual ? "" : picker.value;
    render();
    emit(model, "input");
    emit(model, "change");
    if (manual) model.focus();
  });
  address.addEventListener("input", () => {
    if (custom) renderProviders(providerCopy(state.language));
  });
  protocol.addEventListener("change", () => {
    // A saved profile or a Lese draft can replace the whole form at once.
    if (!custom && provider !== modelProvider(protocol.value, address.value)) restore();
    else if (provider && !manual && model.value !== picker.value) restore();
    else renderProviders(providerCopy(state.language));
  });
  key.addEventListener("hub-credential-ready", restore);
  key.addEventListener("hub-profile-applied", restore);
  key.addEventListener("hub-connections-changed", () => renderProviders(providerCopy(state.language)));
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  restore();
  function visible(field) {
    if (!provider && !custom) return vendor;
    if (field === model && !manual) return picker;
    if (field.closest("label")?.hidden) return vendor;
    return field;
  }
  return { form, fields, visible, lock, restore };
}
