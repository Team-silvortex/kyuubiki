import { toolFor } from "./harness-tools.js";
const scales = new Map([
    ["m", 1], ["mm", 1000], ["µm", 1e6], ["μm", 1e6], ["um", 1e6],
    ["rad", 1], ["mrad", 1000], ["Pa", 1], ["kPa", 1e-3], ["MPa", 1e-6], ["GPa", 1e-9],
]);
const expressions = [
    ["max_displacement", /(?:最大|峰值)位移|\b(?:maximum|max|peak) displacement\b/gi, /^(?:m|mm|[µμu]m)$/],
    ["max_stress", /(?:最大|峰值)(?:剪切?|轴向)?应力|\b(?:maximum|max|peak) (?:(?:shear|axial) )?stress\b/gi, /^(?:k|M|G)?Pa$/],
    ["max_rotation", /(?:最大|峰值)转角|\b(?:maximum|max|peak) rotation\b/gi, /^m?rad$/],
    ["end_rotation", /(?:自由端|端部)转角|\b(?:tip|free[- ]end|end) rotation\b/gi, /^m?rad$/],
];
// Extract only explicit upper bounds, not actions, targets or implied units.
// Multiple limits on one quantity can be case-specific; do not merge them.
export function requirements(goal) {
    const upper = [];
    if (typeof goal !== "string")
        return { upper, allLoads: false, minLoads: 1 };
    for (const [metric, names, units] of expressions) {
        const matches = [];
        for (const m of goal.matchAll(names)) {
            const suffix = goal.slice(m.index + m[0].length);
            const parts = /^\s*(?:不大于|不超过|不得超过|至多|<=|≤|must not exceed|at most|no more than)\s*((?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-zµμ]+)(?![a-zµμ²³⁻/^]|\s*[/·])/i.exec(suffix);
            if (!parts || !units.test(parts[2]))
                continue;
            const limit = Number(parts[1]), si = limit / scales.get(parts[2]);
            if (!Number.isFinite(si) || si <= 0)
                continue;
            const stress = /剪|shear/i.test(m[0]) ? "shear" : /轴向|axial/i.test(m[0]) ? "axial" : undefined;
            matches.push({ metric, limit, unit: parts[2], ...(stress ? { stress } : {}) });
        }
        if (matches.length === 1)
            upper.push(matches[0]);
    }
    const both = /(?:两|2)(?:档|种|个)?(?:载荷|工况)(?:下)?(?:均|都)|\bboth load cases\b/i.test(goal);
    const allLoads = both || /(?:所有|全部|各)(?:载荷|工况)(?:下)?(?:均|都)|\b(?:all|each) load cases?\b/i.test(goal);
    return { upper, allLoads, minLoads: both ? 2 : 1 };
}
// Geometry is in SI. Never infer area from section modulus or inertia.
export function memberVolumeMm3(input) {
    const tool = toolFor(input.tool, [input.tool]);
    const a = tool.members.findIndex(([field]) => field === "area");
    if (a < 0)
        return;
    const axes = tool.nodes.flatMap(([field], i) => /^[xyz]$/.test(field) ? [i] : []);
    let total = 0;
    for (const [i, j, ...properties] of input.members) {
        const u = input.nodes[Number(i)], v = input.nodes[Number(j)];
        const length = Math.hypot(...axes.map(k => Number(u[k]) - Number(v[k])));
        total += length * Number(properties[a]);
    }
    const mm3 = total * 1e9;
    return mm3 > 0 && Number.isFinite(mm3) ? mm3 : undefined;
}
function measured({ metrics, input, readings }, bound) {
    if (bound.stress === "shear" && input.tool !== "solve_torsion_1d")
        return;
    if (bound.stress === "axial" && !/_(?:truss_[23]d|thermal_bar_1d)$/.test(input.tool))
        return;
    if (bound.metric !== "end_rotation")
        return metrics[bound.metric];
    // A free-end angle is not the maximum angle of a general structure.
    if (input.tool !== "solve_torsion_1d" || input.nodes.filter(n => n[1]).length !== 1)
        return;
    const xs = input.nodes.map(n => Number(n[0]));
    const lo = xs.indexOf(Math.min(...xs)), hi = xs.indexOf(Math.max(...xs));
    const index = input.nodes[lo][1] ? hi : input.nodes[hi][1] ? lo : -1;
    if (index < 0)
        return;
    return Math.abs(readings[index][0]);
}
export function assess(row, rules) {
    const volumeMm3 = memberVolumeMm3(row.input);
    const checks = [];
    for (const bound of rules.upper) {
        const raw = measured(row, bound), scale = scales.get(bound.unit);
        if (raw === undefined || !Number.isFinite(raw))
            continue;
        const value = Math.abs(raw) * scale;
        if (Number.isFinite(value) && (value !== 0 || raw === 0))
            checks.push({ ...bound, value, within: value <= bound.limit });
    }
    return { ...(volumeMm3 === undefined ? {} : { volumeMm3 }), ...(checks.length ? { checks } : {}) };
}
// A load sweep may renumber joints. Bind each member to its coordinates
// and supports, retaining every constitutive and section property.
function identities(input) {
    const { tool, nodes, members } = input;
    const spec = toolFor(tool, [tool]);
    const load = (field) => /^(load_[xyz]|moment_z|torque_z|distributed_load_y|heat_load)$/.test(field);
    const joints = nodes.map(n => JSON.stringify(n.filter((_, i) => !load(spec.nodes[i][0]))));
    const edges = members.map(([i, j, ...p]) => {
        const ends = [joints[Number(i)], joints[Number(j)]].sort();
        return [ends, p.filter((_, k) => !load(spec.members[k][0]))];
    });
    const nodalLoads = nodes.map((n, i) => JSON.stringify([joints[i], ...n.filter((_, k) => load(spec.nodes[k][0]))]));
    const lineLoads = members.map((m, i) => JSON.stringify([edges[i], ...m.slice(2).filter((_, k) => load(spec.members[k][0]))]));
    return {
        design: JSON.stringify([tool, joints.sort(), edges.map(e => JSON.stringify(e)).sort()]),
        loads: JSON.stringify([nodalLoads.sort(), lineLoads.sort()]),
    };
}
export function selectionConflict(history, selection, rules) {
    if (!rules.upper.length)
        return;
    const chosen = history[selection - 1];
    const key = identities(chosen.input).design;
    const seen = new Set();
    for (const row of rules.allLoads ? history : [chosen]) {
        const id = identities(row.input);
        if (id.design !== key)
            continue;
        const { checks = [] } = assess(row, rules);
        const failure = checks.find(c => !c.within);
        if (failure)
            return "limit_exceeded:" + row.trial + ":" + failure.metric;
        // Intermediate fields are valid evidence, but cannot stand in for a
        // selected design's missing or inapplicable measurement.
        const missing = rules.upper.find(bound => !checks.some(check => check.metric === bound.metric));
        if (missing)
            return "unmeasured_limit:" + row.trial + ":" + missing.metric;
        seen.add(id.loads);
    }
    if (seen.size < rules.minLoads)
        return "missing_load_case:" + selection;
}
