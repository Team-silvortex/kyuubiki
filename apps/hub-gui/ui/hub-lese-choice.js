import { loadHubAssistantSettings, persistHubAssistantSettings } from "./hub-storage.js";
import { publicModelId, validModelPair } from "./hub-lese-planners.js";
// The picker is just a draft. A stored choice never opens a study or extends
// an active approval, and is not offered to the non-Lese study modes.
export function bindPlannerChoice(refresh, locked) {
    const field = document.getElementById("mission-partner-field");
    const menu = document.getElementById("mission-partner");
    const input = document.getElementById("mission-partner-name");
    const key = ({ protocol, baseUrl, model }) => JSON.stringify([protocol, baseUrl, model]);
    let binding = "";
    let view = "";
    const custom = () => menu.value === ":custom";
    const value = () => field.hidden ? undefined : custom() ? input.value.trim() : menu.value || undefined;
    const selected = () => custom() ? input : menu;
    function render(enabled, profile, presets, labels) {
        const id = key(profile);
        if (id !== binding) {
            binding = view = "";
            menu.replaceChildren();
            input.value = "";
            input.hidden = true;
            for (const node of [menu, input])
                node.removeAttribute("aria-invalid");
        }
        field.hidden = !enabled || !profile.baseUrl || !publicModelId(profile.model);
        if (field.hidden)
            return;
        const next = JSON.stringify([id, presets, labels.partner]);
        if (view !== next) {
            const saved = loadHubAssistantSettings();
            const partner = id === binding ? value() : id === key(saved) ? saved.lesePartner : undefined;
            const options = presets.filter(name => validModelPair(profile.model, name));
            const manual = partner !== undefined && !options.includes(partner);
            document.getElementById("mission-partner-label").textContent = labels.partner;
            document.getElementById("mission-partner-note").textContent = labels.partnerNote;
            menu.replaceChildren(new Option(labels.single, ""), ...options.map(name => new Option(name, name)), new Option(labels.partnerId, ":custom"));
            menu.value = manual ? ":custom" : partner ?? "";
            input.placeholder = labels.partnerId;
            input.value = manual ? partner : "";
            input.hidden = !manual;
            binding = id;
            view = next;
        }
        menu.disabled = input.disabled = locked();
    }
    function change(save) {
        if (locked() || field.hidden)
            return;
        input.hidden = !custom();
        if (!custom())
            input.value = "";
        for (const node of [menu, input])
            node.removeAttribute("aria-invalid");
        if (save) {
            const saved = loadHubAssistantSettings();
            if (key(saved) === binding)
                persistHubAssistantSettings({ ...saved, lesePartner: value() ?? "" });
        }
        refresh();
    }
    menu.addEventListener("change", () => {
        change(true);
        if (custom() && !locked())
            input.focus();
    });
    input.addEventListener("input", () => change(false));
    input.addEventListener("change", () => change(true));
    return { render, value, selected };
}
