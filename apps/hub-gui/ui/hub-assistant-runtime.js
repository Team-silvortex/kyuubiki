import { assistantRuntimeCopy } from "./hub-assistant-runtime-copy.js";
import { localServices } from "./hub-runtime-snapshot.js";
export function assistantRuntimeModel(report) {
    const model = localServices(report);
    // Keep native keys intact, split only at the first colon (paths and URLs contain colons).
    const fields = (report?.rendered || "").split(/\r?\n/u).flatMap((line) => {
        const match = /^\s*([a-z][\w-]*(?:\[[^\]\r\n]+\])?):\s*(.*)$/u.exec(line);
        if (!match || /^(?:orchestrator|frontend|agent\[[^\]]+\])$/u.test(match[1]))
            return [];
        return [{ label: match[1], value: match[2] }];
    });
    return { ...model, fields, raw: report?.rendered || "" };
}
function text(root, selector, value) {
    const element = root.querySelector(selector);
    if (element && element.textContent !== value)
        element.textContent = value;
}
function serviceRow(document, service, copy) {
    const row = document.createElement("li");
    const label = document.createElement("code");
    label.textContent = service.label;
    label.dir = "auto";
    const status = document.createElement("span");
    status.className = "hub-assistant-runtime__state";
    status.dataset.state = service.status;
    status.textContent = copy[service.status];
    row.append(label, status);
    return row;
}
function fieldRow(document, field) {
    const row = document.createElement("div");
    const label = document.createElement("dt");
    const value = document.createElement("dd");
    label.textContent = field.label;
    value.textContent = field.value;
    value.dir = "auto";
    row.append(label, value);
    return row;
}
export function createAssistantRuntimeView(root) {
    let previous = "";
    return (report, language) => {
        if (!root)
            return;
        const copy = assistantRuntimeCopy(language);
        const model = assistantRuntimeModel(report);
        const key = JSON.stringify([model, language]);
        if (key === previous)
            return;
        previous = key;
        text(root, "#assistant-context-runtime", model.status === "unknown" ? copy.unknown : model.available
            ? `${model.running}/${model.services.length} ${copy.running}`
            : model.pending ? copy.pending : copy.unavailable);
        text(root, "[data-runtime-services-label]", copy.services);
        text(root, "[data-runtime-configuration-label]", copy.configuration);
        text(root, "[data-runtime-raw-label]", copy.raw);
        text(root, "[data-runtime-raw]", model.raw || copy.pending);
        const services = root.querySelector("[data-runtime-services]");
        services?.replaceChildren(...model.services.map((service) => serviceRow(root.ownerDocument, service, copy)));
        const fields = root.querySelector("[data-runtime-fields]");
        fields?.replaceChildren(...model.fields.map((field) => fieldRow(root.ownerDocument, field)));
        // Do not replace the details/summary elements: refreshes must preserve open state and focus.
        const group = root.querySelector("[data-runtime-configuration]");
        if (group)
            group.hidden = model.fields.length === 0;
        const list = root.querySelector("[data-runtime-service-group]");
        if (list)
            list.hidden = model.services.length === 0;
    };
}
