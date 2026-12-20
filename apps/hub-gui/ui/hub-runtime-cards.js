import { assistantRuntimeCopy } from "./hub-assistant-runtime-copy.js";
// Translate presentation only. Never translate IDs, filter values, paths or native error messages.
export function runtimeCardPresenter(copy, language, counts) {
    const { fields, local, targets } = copy.panels.runtimes;
    const status = copy.panels.status;
    const services = assistantRuntimeCopy(language);
    const tokens = new Map([
        ...Object.entries(services),
        ["local", status.local], ["cloud", status.cloud], ["distributed", status.distributed],
        ["degraded", status.degraded], ["standalone", fields.standalone],
        ["self_directed", fields.selfDirected], ["orch_managed", targets.managed],
        ["single_orchestrator", targets.managed], ["offline_mesh", targets.mesh],
    ]);
    const value = (raw) => tokens.get(raw) ?? raw;
    const names = {
        ...fields, status: local.status, deployment: copy.nav.deploy, health: copy.panels.observe.health.title,
        orchestrator: local.controlPlane, cooldown: fields.cooldown + " (ms)",
    };
    const filters = new Map([
        ["all", copy.library.all], ["orch-managed", targets.managed],
        ["offline-mesh", targets.mesh], ["degraded", status.degraded],
    ]);
    function presentCard(entry) {
        const remote = entry.filterTags?.includes("mesh");
        const frontend = entry.type === "frontend";
        const controller = entry.type === "orchestrator";
        const label = frontend ? local.frontend : controller ? local.controlPlane : entry.label;
        const row = (key) => entry.detail.fields.find(field => field.key === key)?.value;
        const control = row("control") ?? "unknown";
        const owner = row("authority") ?? "unknown";
        const note = remote ? entry.note : frontend ? fields.control + " · " + value(control)
            : controller ? fields.authority + " · " + value(owner) : local.label;
        const items = entry.detail.fields.flatMap(field => {
            if (!field.key)
                return [field];
            if (field.key === "activeAgents" || field.key === "agents")
                return [];
            const token = ["status", "deployment", "control", "authority"].includes(field.key);
            return [{ ...field, label: names[field.key] ?? field.label, value: token ? value(field.value) : field.value }];
        });
        if (controller) {
            items.push({ label: local.agents, value: counts ? counts.active + " / " + counts.total : services.unknown });
        }
        return {
            ...entry, label, statusLabel: value(entry.status), badgeLabel: value(entry.badge), note,
            detail: { title: label, eyebrow: remote ? targets.title : local.title, copy: "", fields: items },
        };
    }
    return (model) => ({
        ...model, runtimes: model.runtimes.map(presentCard),
        filters: model.filters.map(filter => ({ ...filter, label: filters.get(filter.value) ?? filter.label })),
    });
}
