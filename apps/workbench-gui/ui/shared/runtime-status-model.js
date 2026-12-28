function asRecord(value) {
    return value && typeof value === "object" ? value : null;
}
function asArray(value) {
    return Array.isArray(value)
        ? value.filter(item => item && typeof item === "object" && !Array.isArray(item)) : [];
}
function sentenceCase(value) {
    const text = String(value ?? "").trim().replaceAll(/[_-]+/gu, " ");
    if (!text)
        return "Unknown";
    return text.charAt(0).toUpperCase() + text.slice(1);
}
function normalizeMetric(value, fallback = "--") {
    if (value === undefined || value === null || value === "")
        return String(fallback);
    if (typeof value === "number")
        return Number.isFinite(value) ? String(value) : String(fallback);
    if (typeof value === "boolean")
        return value ? "Yes" : "No";
    return String(value);
}
function toSlug(value, fallback = "unknown") {
    const normalized = String(value ?? "")
        .trim()
        .toLowerCase()
        .replaceAll(/[^a-z0-9]+/gu, "-")
        .replaceAll(/^-+|-+$/gu, "");
    return normalized || fallback;
}
function uniqueValues(values) {
    return Array.from(new Set(values.filter(Boolean)));
}
function summarizeAgentHealth(agent) {
    const parts = [];
    if (typeof agent.health_score === "number")
        parts.push(`health ${agent.health_score}`);
    if (typeof agent.cooldown_remaining_ms === "number" && agent.cooldown_remaining_ms > 0) {
        parts.push(`cooldown ${agent.cooldown_remaining_ms} ms`);
    }
    if (typeof agent.consecutive_failures === "number" && agent.consecutive_failures > 0) {
        parts.push(`failures ${agent.consecutive_failures}`);
    }
    return parts.join(" · ");
}
function makeDetailEntry(label, value, key) {
    const normalized = normalizeMetric(value, "");
    return normalized ? { label, value: normalized, ...(key && { key }) } : null;
}
function compactDetails(entries) {
    return entries.filter(Boolean);
}
// Index the entire snapshot before slicing previews or applying filters. An
// off-screen duplicate must not let a visible row inherit another's selection.
function uniqueKeys(rows, identify) {
    const keys = rows.map(identify);
    const first = new Map();
    keys.forEach((key, index) => {
        if (!key)
            return;
        const previous = first.get(key);
        if (previous === undefined)
            first.set(key, index);
        else
            keys[previous] = keys[index] = "";
    });
    return (index, prefix) => keys[index] ? prefix + keys[index] : "";
}
function agentKey(agent, scope) {
    if (typeof agent.id === "string" && agent.id.trim())
        return `${scope}:${agent.id}`;
    // Native service summaries identify local endpoints by label (e.g. agent[5001]).
    if (scope === "local") {
        return typeof agent.label === "string" && agent.label.trim() ? `local-label:${agent.label}` : "";
    }
    return agent.host && agent.port ? `mesh-endpoint:${agent.host}:${agent.port}` : "";
}
function indexMesh(health) {
    const solverAgents = asArray(health?.solver_agents);
    const authorityGroups = asArray(health?.remote_solver_registry?.authority_groups);
    return {
        solverAgents,
        authorityGroups,
        solverKey: uniqueKeys(solverAgents, agent => agentKey(agent, "mesh")),
        authorityKey: uniqueKeys(authorityGroups, group => group.orch_id || group.control_mode
            ? JSON.stringify([group.orch_id, group.orch_session_id, group.control_mode]) : ""),
    };
}
function buildLocalRuntimeEntries(summary) {
    if (!summary)
        return [];
    const entries = [
        {
            id: "frontend",
            selectionKey: "runtime:frontend",
            label: "Frontend",
            status: summary.frontend_status || "unknown",
            deployment: summary.deployment_mode || "local",
            type: "frontend",
            authority: summary.authority_mode || summary.control_mode || "",
            note: "",
            badge: summary.deployment_mode || "local",
            filterTags: ["all", "local", "frontend"],
            detail: {
                title: "Frontend runtime",
                eyebrow: "Local shell",
                copy: "",
                fields: compactDetails([
                    makeDetailEntry("Status", summary.frontend_status || "unknown", "status"),
                    makeDetailEntry("Deployment", summary.deployment_mode || "local", "deployment"),
                    makeDetailEntry("Control", summary.control_mode || "single shell", "control"),
                    makeDetailEntry("Authority", summary.authority_mode || "unknown", "authority"),
                ]),
            },
        },
        {
            id: "orchestrator",
            selectionKey: "runtime:orchestrator",
            label: "Orchestrator",
            status: summary.orchestrator_status || "unknown",
            deployment: summary.deployment_mode || "local",
            type: "orchestrator",
            authority: summary.authority_mode || summary.control_mode || "",
            note: "",
            badge: summary.control_mode || "orchestrated",
            filterTags: uniqueValues([
                "all",
                "local",
                "orchestrator",
                toSlug(summary.control_mode, ""),
                toSlug(summary.authority_mode, ""),
            ]),
            detail: {
                title: "Orchestrator runtime",
                eyebrow: "Authority",
                copy: "",
                fields: compactDetails([
                    makeDetailEntry("Status", summary.orchestrator_status || "unknown", "status"),
                    makeDetailEntry("Control", summary.control_mode || "unknown", "control"),
                    makeDetailEntry("Authority", summary.authority_mode || "unknown", "authority"),
                    makeDetailEntry("Active agents", summary.active_agent_count, "activeAgents"),
                    makeDetailEntry("Agents", summary.agent_count, "agents"),
                ]),
            },
        },
    ];
    const agents = asArray(summary.agents);
    const localKey = uniqueKeys(agents, agent => agentKey(agent, "local"));
    for (const [index, agent] of agents.entries()) {
        entries.push({
            id: agent.id || agent.label || `local-agent-${index + 1}`,
            selectionKey: localKey(index, "runtime:"),
            label: agent.label || agent.id || `Agent ${index + 1}`,
            status: agent.status || "unknown",
            deployment: summary.deployment_mode || "local",
            type: "agent",
            authority: summary.authority_mode || summary.control_mode || "",
            note: "",
            badge: "local",
            filterTags: uniqueValues([
                "all",
                "local",
                "agent",
                "local-agent",
                toSlug(summary.control_mode, ""),
                toSlug(summary.authority_mode, ""),
                toSlug(agent.status, ""),
            ]),
            detail: {
                title: agent.label || agent.id || `Agent ${index + 1}`,
                eyebrow: "Local agent",
                copy: "",
                fields: compactDetails([
                    makeDetailEntry("Status", agent.status || "unknown", "status"),
                    makeDetailEntry("Deployment", summary.deployment_mode || "local", "deployment"),
                    makeDetailEntry("Control", summary.control_mode || "unknown", "control"),
                    makeDetailEntry("Authority", summary.authority_mode || "unknown", "authority"),
                ]),
            },
        });
    }
    return entries;
}
function buildMeshRuntimeEntries(healthPayload, mesh) {
    if (!healthPayload)
        return [];
    return mesh.solverAgents.map((agent, index) => {
        const sessionState = agent.session_state || agent.control_mode || "unknown";
        const healthSummary = summarizeAgentHealth(agent);
        return {
            id: agent.id || (agent.host && agent.port ? `${agent.host}:${agent.port}` : `mesh-agent-${index + 1}`),
            selectionKey: mesh.solverKey(index, "runtime:"),
            label: agent.id || `${agent.host || "agent"}:${agent.port || "?"}`,
            status: typeof agent.cooldown_remaining_ms === "number" && agent.cooldown_remaining_ms > 0
                ? "degraded"
                : sessionState,
            deployment: healthPayload.deployment?.mode || "distributed",
            type: "agent",
            authority: agent.control_mode || "offline_mesh",
            note: [
                [agent.host, agent.port].filter(Boolean).join(":"),
                agent.orch_id ? `orch ${agent.orch_id}` : null,
                healthSummary || null,
            ]
                .filter(Boolean)
                .join(" · "),
            badge: agent.control_mode || "mesh",
            filterTags: uniqueValues([
                "all",
                "mesh",
                "agent",
                toSlug(agent.control_mode, ""),
                toSlug(sessionState, ""),
                typeof agent.cooldown_remaining_ms === "number" && agent.cooldown_remaining_ms > 0
                    ? "degraded"
                    : "",
            ]),
            detail: {
                title: agent.id || `Mesh agent ${index + 1}`,
                eyebrow: sentenceCase(agent.control_mode || "mesh"),
                copy: "",
                fields: compactDetails([
                    makeDetailEntry("Endpoint", [agent.host, agent.port].filter(Boolean).join(":"), "endpoint"),
                    makeDetailEntry("Session state", sessionState, "status"),
                    makeDetailEntry("Control mode", agent.control_mode || "offline_mesh", "control"),
                    makeDetailEntry("Orchestrator", agent.orch_id, "orchestrator"),
                    makeDetailEntry("Session", agent.orch_session_id, "session"),
                    makeDetailEntry("Region", agent.region, "region"),
                    makeDetailEntry("Zone", agent.zone, "zone"),
                    makeDetailEntry("Health", agent.health_score, "health"),
                    makeDetailEntry("Cooldown ms", agent.cooldown_remaining_ms, "cooldown"),
                    makeDetailEntry("Failures", agent.consecutive_failures, "failures"),
                    makeDetailEntry("Last failure", agent.last_failure_reason, "lastFailure"),
                ]),
            },
        };
    });
}
function buildMeshPanels(summary, healthPayload, mesh) {
    if (!healthPayload)
        return [];
    const deployment = asRecord(healthPayload.deployment) || {};
    const registry = asRecord(healthPayload.remote_solver_registry) || {};
    const transport = asRecord(healthPayload.transport) || {};
    const { solverAgents, authorityGroups } = mesh;
    const managedGroups = asArray(registry.mesh_topology?.managed_orchestrators);
    const offlineMesh = asRecord(registry.mesh_topology?.offline_mesh) || {};
    return [
        {
            selectionKey: "panel:deployment",
            label: "Deployment",
            title: sentenceCase(deployment.mode || summary?.deployment_mode || "unknown"),
            pills: [
                { label: "Discovery", value: normalizeMetric(deployment.discovery, "n/a") },
                { label: "Endpoints", value: normalizeMetric(deployment.endpoint_count, 0) },
                { label: "Ready", value: normalizeMetric(deployment.ready_endpoint_count, 0) },
            ],
            items: [
                {
                    title: "Cooling endpoints",
                    meta: `${normalizeMetric(deployment.cooling_down_count, 0)} cooling`,
                    copy: "Endpoints in cooldown stay visible so mesh routing remains auditable.",
                    filterTags: ["all", "mesh", "degraded"],
                },
            ],
            filterTags: ["all", "mesh"],
            detail: {
                title: "Mesh deployment",
                eyebrow: "Deployment",
                copy: "Current discovery and readiness posture for the visible mesh route.",
                fields: compactDetails([
                    makeDetailEntry("Mode", deployment.mode),
                    makeDetailEntry("Discovery", deployment.discovery),
                    makeDetailEntry("Endpoints", deployment.endpoint_count),
                    makeDetailEntry("Ready", deployment.ready_endpoint_count),
                    makeDetailEntry("Cooling", deployment.cooling_down_count),
                    makeDetailEntry("Manifest", deployment.manifest_path),
                ]),
            },
        },
        {
            selectionKey: "panel:registry",
            label: "Registry",
            title: `${normalizeMetric(registry.active_agents, 0)} active / ${normalizeMetric(registry.total_agents, 0)} total`,
            pills: [
                { label: "Managed", value: normalizeMetric(registry.control_modes?.orch_managed, 0) },
                { label: "Offline", value: normalizeMetric(registry.control_modes?.offline_mesh, 0) },
                { label: "Stale", value: normalizeMetric(registry.stale_agents, 0) },
            ],
            items: authorityGroups.slice(0, 4).map((group, index) => ({
                selectionKey: mesh.authorityKey(index, "panel-item:authority:"),
                title: group.orch_id || group.control_mode || "authority group",
                meta: `${normalizeMetric(group.agent_count, 0)} agents`,
                copy: [
                    `mode ${normalizeMetric(group.control_mode, "unknown")}`,
                    group.orch_session_id ? `session ${group.orch_session_id}` : null,
                    Array.isArray(group.agent_ids) && group.agent_ids.length ? group.agent_ids.join(", ") : null,
                ]
                    .filter(Boolean)
                    .join(" · "),
                filterTags: uniqueValues([
                    "all",
                    "mesh",
                    toSlug(group.control_mode, ""),
                    group.orch_id ? `orch:${group.orch_id}` : "",
                ]),
                detail: {
                    title: group.orch_id || sentenceCase(group.control_mode || "authority"),
                    eyebrow: "Authority group",
                    copy: "A visible authority cluster grouped by control mode and bound orchestrator/session.",
                    fields: compactDetails([
                        makeDetailEntry("Mode", group.control_mode),
                        makeDetailEntry("Orchestrator", group.orch_id),
                        makeDetailEntry("Session", group.orch_session_id),
                        makeDetailEntry("Agents", group.agent_count),
                        makeDetailEntry("Agent ids", Array.isArray(group.agent_ids) ? group.agent_ids.join(", ") : ""),
                    ]),
                },
            })),
            wide: authorityGroups.length > 2,
            filterTags: ["all", "mesh", "authority"],
            detail: {
                title: "Registry authority",
                eyebrow: "Registry",
                copy: "Registry grouping tells you who currently owns visible mesh execution paths.",
                fields: compactDetails([
                    makeDetailEntry("Active agents", registry.active_agents),
                    makeDetailEntry("Total agents", registry.total_agents),
                    makeDetailEntry("Managed groups", registry.control_modes?.orch_managed),
                    makeDetailEntry("Offline mesh", registry.control_modes?.offline_mesh),
                    makeDetailEntry("Stale agents", registry.stale_agents),
                ]),
            },
        },
        {
            selectionKey: "panel:transport",
            label: "Transport",
            title: `${normalizeMetric(transport.http, 4000)} / ${normalizeMetric(transport.solver_agent_tcp, 5001)}`,
            pills: [
                { label: "Managed orch", value: String(managedGroups.length) },
                { label: "Offline mesh", value: normalizeMetric(offlineMesh.agent_count, 0) },
                { label: "Agents", value: String(solverAgents.length) },
            ],
            items: solverAgents.slice(0, 4).map((agent, index) => ({
                selectionKey: mesh.solverKey(index, "panel-item:"),
                title: agent.id || [agent.host, agent.port].filter(Boolean).join(":"),
                meta: agent.control_mode || "mesh",
                copy: [
                    [agent.host, agent.port].filter(Boolean).join(":"),
                    agent.region || agent.zone || null,
                    summarizeAgentHealth(agent) || null,
                ]
                    .filter(Boolean)
                    .join(" · "),
                filterTags: uniqueValues([
                    "all",
                    "mesh",
                    toSlug(agent.control_mode, ""),
                    typeof agent.cooldown_remaining_ms === "number" && agent.cooldown_remaining_ms > 0
                        ? "degraded"
                        : "",
                ]),
                detail: {
                    title: agent.id || "Transport agent",
                    eyebrow: "Transport path",
                    copy: "Live transport identity as seen by the orchestrator health endpoint.",
                    fields: compactDetails([
                        makeDetailEntry("Endpoint", [agent.host, agent.port].filter(Boolean).join(":")),
                        makeDetailEntry("Mode", agent.control_mode),
                        makeDetailEntry("Region", agent.region),
                        makeDetailEntry("Zone", agent.zone),
                        makeDetailEntry("Health", agent.health_score),
                        makeDetailEntry("Cooldown ms", agent.cooldown_remaining_ms),
                        makeDetailEntry("Failures", agent.consecutive_failures),
                    ]),
                },
            })),
            wide: solverAgents.length > 2,
            filterTags: ["all", "mesh", "transport"],
            detail: {
                title: "Mesh transport",
                eyebrow: "Transport",
                copy: "HTTP control port and solver agent TCP path are shown together so route mismatches stay obvious.",
                fields: compactDetails([
                    makeDetailEntry("HTTP", transport.http),
                    makeDetailEntry("Solver TCP", transport.solver_agent_tcp),
                    makeDetailEntry("Managed orch", managedGroups.length),
                    makeDetailEntry("Offline mesh", offlineMesh.agent_count),
                    makeDetailEntry("Visible agents", solverAgents.length),
                ]),
            },
        },
    ].filter((panel) => panel.items.length > 0 || panel.pills.length > 0);
}
function buildTopologySections(healthPayload, mesh) {
    if (!healthPayload)
        return [];
    const registry = asRecord(healthPayload.remote_solver_registry) || {};
    const meshTopology = asRecord(registry.mesh_topology) || {};
    const managedGroups = asArray(meshTopology.managed_orchestrators);
    const { authorityGroups } = mesh;
    const transitions = asArray(registry.recent_session_transitions);
    const managedKey = uniqueKeys(managedGroups, group => group.orch_id || "");
    const transitionKey = uniqueKeys(transitions, event => event.agent_id && event.at
        ? JSON.stringify([event.agent_id, event.at, event.from, event.to]) : "");
    const offlineMesh = asRecord(meshTopology.offline_mesh) || {};
    return [
        {
            eyebrow: "Mesh topology",
            title: "Managed orchestrators",
            copy: "Each orchestrator keeps one visible group so agent authority stays explicit.",
            stats: [
                { label: "Groups", value: String(managedGroups.length) },
                { label: "Offline", value: normalizeMetric(offlineMesh.agent_count, 0) },
            ],
            items: managedGroups.map((group, index) => ({
                selectionKey: managedKey(index, "topology-item:managed:"),
                title: group.orch_id || "orchestrator",
                copy: Array.isArray(group.agent_ids) ? group.agent_ids.join(", ") : "",
                meta: [
                    { label: "Agents", value: normalizeMetric(group.agent_count, 0) },
                    {
                        label: "Sessions",
                        value: Array.isArray(group.session_ids) && group.session_ids.length
                            ? group.session_ids.join(", ")
                            : "none",
                    },
                ],
                filterTags: uniqueValues([
                    "all",
                    "mesh",
                    "orch-managed",
                    group.orch_id ? `orch:${group.orch_id}` : "",
                ]),
                detail: {
                    title: group.orch_id || "Managed orchestrator",
                    eyebrow: "Mesh topology",
                    copy: "Solver agents currently grouped under one orchestrator authority.",
                    fields: compactDetails([
                        makeDetailEntry("Agent count", group.agent_count),
                        makeDetailEntry("Agents", Array.isArray(group.agent_ids) ? group.agent_ids.join(", ") : ""),
                        makeDetailEntry("Sessions", Array.isArray(group.session_ids) ? group.session_ids.join(", ") : ""),
                    ]),
                },
            })),
            filterTags: ["all", "mesh", "orch-managed"],
        },
        {
            eyebrow: "Authority",
            title: "Authority groups",
            copy: "Mesh control stays legible when grouped by control mode and active orchestrator binding.",
            stats: [
                { label: "Groups", value: String(authorityGroups.length) },
                { label: "Transitions", value: String(transitions.length) },
            ],
            items: authorityGroups.slice(0, 6).map((group, index) => ({
                selectionKey: mesh.authorityKey(index, "topology-item:authority:"),
                title: group.orch_id || sentenceCase(group.control_mode || "group"),
                copy: Array.isArray(group.agent_ids) ? group.agent_ids.join(", ") : "",
                meta: [
                    { label: "Mode", value: normalizeMetric(group.control_mode, "unknown") },
                    { label: "Session", value: normalizeMetric(group.orch_session_id, "none") },
                ],
                filterTags: uniqueValues([
                    "all",
                    "mesh",
                    toSlug(group.control_mode, ""),
                    group.orch_id ? `orch:${group.orch_id}` : "",
                ]),
                detail: {
                    title: group.orch_id || sentenceCase(group.control_mode || "authority"),
                    eyebrow: "Authority",
                    copy: "This group shows which agents share the same visible control binding.",
                    fields: compactDetails([
                        makeDetailEntry("Mode", group.control_mode),
                        makeDetailEntry("Orchestrator", group.orch_id),
                        makeDetailEntry("Session", group.orch_session_id),
                        makeDetailEntry("Agents", Array.isArray(group.agent_ids) ? group.agent_ids.join(", ") : ""),
                    ]),
                },
            })),
            filterTags: ["all", "mesh", "authority"],
        },
        {
            eyebrow: "Recent state",
            title: "Session transitions",
            copy: "Recent control transitions are surfaced here so mesh detaches and rebinds do not disappear into logs.",
            stats: [
                { label: "Recent", value: String(transitions.length) },
                { label: "Stale after", value: `${normalizeMetric(registry.stale_after_ms, 0)} ms` },
            ],
            items: transitions.slice(0, 6).map((event, index) => ({
                selectionKey: transitionKey(index, "topology-item:transition:"),
                title: event.agent_id || "agent",
                copy: [event.from ? `${event.from} -> ${event.to}` : event.to, event.reason, event.source]
                    .filter(Boolean)
                    .join(" · "),
                meta: [{ label: "At", value: normalizeMetric(event.at, "n/a") }],
                filterTags: uniqueValues([
                    "all",
                    "mesh",
                    toSlug(event.to, ""),
                    toSlug(event.reason, ""),
                ]),
                detail: {
                    title: event.agent_id || "Transition",
                    eyebrow: "Recent state",
                    copy: "Recent control transitions help explain why a mesh route changed ownership or detached.",
                    fields: compactDetails([
                        makeDetailEntry("From", event.from),
                        makeDetailEntry("To", event.to),
                        makeDetailEntry("Reason", event.reason),
                        makeDetailEntry("Source", event.source),
                        makeDetailEntry("At", event.at),
                    ]),
                },
            })),
            filterTags: ["all", "mesh", "transitions"],
        },
    ].filter((section) => section.items.length > 0 || section.stats.length > 0);
}
function buildRuntimeFilters(meshHealth, mesh) {
    if (!meshHealth)
        return [];
    const registry = asRecord(meshHealth.remote_solver_registry) || {};
    const offlineCount = registry.control_modes?.offline_mesh || registry.mesh_topology?.offline_mesh?.agent_count || 0;
    const managedCount = registry.control_modes?.orch_managed || 0;
    const degraded = mesh.solverAgents.some((agent) => typeof agent.cooldown_remaining_ms === "number" && agent.cooldown_remaining_ms > 0);
    const filters = [{ value: "all", label: "All" }];
    if (managedCount > 0)
        filters.push({ value: "orch-managed", label: "Managed" });
    if (offlineCount > 0)
        filters.push({ value: "offline-mesh", label: "Offline mesh" });
    if (degraded)
        filters.push({ value: "degraded", label: "Degraded" });
    return filters;
}
function hasFilterTag(entity, filterValue) {
    if (!filterValue || filterValue === "all")
        return true;
    return Array.isArray(entity?.filterTags) && entity.filterTags.includes(filterValue);
}
function filterItems(items, filterValue) {
    return (Array.isArray(items) ? items : []).filter((item) => hasFilterTag(item, filterValue));
}
function applyModelFilter(model, filterValue) {
    if (!filterValue || filterValue === "all")
        return { ...model, selectedFilter: "all" };
    return {
        ...model,
        summary: `${model.summary} · filter ${sentenceCase(filterValue)}`,
        selectedFilter: filterValue,
        runtimes: filterItems(model.runtimes, filterValue),
        meshPanels: model.meshPanels
            .filter((panel) => hasFilterTag(panel, filterValue) || filterItems(panel.items, filterValue).length > 0)
            .map((panel) => ({ ...panel, items: filterItems(panel.items, filterValue) })),
        topology: model.topology
            .filter((section) => hasFilterTag(section, filterValue) || filterItems(section.items, filterValue).length > 0)
            .map((section) => ({ ...section, items: filterItems(section.items, filterValue) })),
    };
}
export function buildRuntimeStatusModel(summaryPayload, healthPayload) {
    const runtimeSummary = asRecord(summaryPayload);
    const meshHealth = asRecord(healthPayload);
    const mesh = indexMesh(meshHealth);
    const meshRuntimes = buildMeshRuntimeEntries(meshHealth, mesh);
    const deploymentMode = runtimeSummary?.deployment_mode || meshHealth?.deployment?.mode || "unknown";
    const totalMeshAgents = meshHealth?.remote_solver_registry?.total_agents ??
        meshHealth?.deployment?.endpoint_count ??
        meshRuntimes.length;
    return {
        summary: meshHealth
            ? `Runtime ${deploymentMode} · mesh agents ${normalizeMetric(totalMeshAgents, 0)}`
            : runtimeSummary
                ? `Runtime ${deploymentMode} · local agents ${normalizeMetric(runtimeSummary.agent_count, 0)}`
                : "No runtime status available.",
        runtimes: [...buildLocalRuntimeEntries(runtimeSummary), ...meshRuntimes],
        meshPanels: buildMeshPanels(runtimeSummary, meshHealth, mesh),
        topology: buildTopologySections(meshHealth, mesh),
        filters: buildRuntimeFilters(meshHealth, mesh),
        selectedFilter: "all",
        detailSelection: null,
    };
}
export function selectRuntimeStatusModelFilter(model, filterValue) {
    const filtered = applyModelFilter(model, filterValue);
    return model.detailSelection ? selectRuntimeStatusModelDetail(filtered, model.detailSelection.key) : filtered;
}
function* detailTargets(model) {
    yield* model.runtimes;
    for (const panel of model.meshPanels) {
        yield panel;
        yield* panel.items ?? [];
    }
    for (const section of model.topology)
        yield* section.items ?? [];
}
export function selectRuntimeStatusModelDetail(model, selectionKey) {
    if (selectionKey) {
        for (const item of detailTargets(model)) {
            if (item.selectionKey === selectionKey && item.detail) {
                return { ...model, detailSelection: { key: selectionKey, detail: item.detail } };
            }
        }
    }
    return { ...model, detailSelection: null };
}
