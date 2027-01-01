import { harness, objectWith, toolFor } from "./harness-tools.js";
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
function limitSpans(goal) {
    const spans = [];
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
            const start = m.index + m[0].length + parts[0].indexOf(parts[1]);
            matches.push({ bound: { metric, limit, unit: parts[2], ...(stress ? { stress } : {}) }, start, end: start + parts[1].length });
        }
        if (matches.length === 1)
            spans.push(matches[0]);
    }
    return spans;
}
// A resumption can revise a comparison, never rewrite a physical input or
// supply new instructions. Replace only the literal that produced this bound.
export function changedGoal(goal, raw) {
    const stress = raw != null && Object.hasOwn(raw, "stress");
    const patch = objectWith(raw, ["metric", "unit", "limit", "next", ...(stress ? ["stress"] : [])]);
    const entry = limitSpans(goal).find(({ bound }) => bound.metric === patch.metric);
    const { next } = patch;
    if (!entry || entry.bound.unit !== patch.unit || entry.bound.limit !== patch.limit ||
        stress !== Object.hasOwn(entry.bound, "stress") || entry.bound.stress !== patch.stress ||
        typeof next !== "number" || !Number.isFinite(next) || next <= 0 || next === patch.limit)
        throw Error("harness:checkpoint_limit");
    const result = goal.slice(0, entry.start) + next + goal.slice(entry.end);
    // Reparse the entire contract. Editing a number must not add an
    // objective, drop another bound or change the required set of trials.
    const prior = requirements(goal);
    const expected = { ...prior, upper: prior.upper.map(b => b.metric === patch.metric ? { ...b, limit: next } : b) };
    if (result.length > 1000 || JSON.stringify(requirements(result)) !== JSON.stringify(expected))
        throw Error("harness:checkpoint_limit");
    return result;
}
function minimizeMemberVolume(goal) {
    // Only explicit objectives. "Compare", "lightest" and conditional goals
    // are not unconditional instructions to minimize geometric volume.
    const minimize = /^minimi[sz]e\s+(?:(?:the\s+)?(?:total\s+)?(?:bar|member)\s+volume|the\s+sum\s+of\s+length\s+times\s+area)$/i;
    const choose = /^(?:after all (?:\d+|two|three|four|five|six)(?: trials)?,\s*)?(?:choose|select) the feasible design of (?:least|minimum) (?:member|bar) volume(?: using unrounded values)?$/i;
    const chinese = /^(?:(?:尽量)?(?:最小化|减小)杆件(?:总)?体积|选(?:择)?杆件(?:总)?体积最小的可行方案)$/;
    // A decimal point, including a leading ".5", does not end an "if" clause.
    return goal.split(/[!?。！？;；\n]|\.(?!\d)/).some(sentence => {
        const clause = sentence.trim();
        if (minimize.test(clause) || choose.test(clause))
            return true;
        if (/(?:^|[，,])\s*(?:如果|若|仅当|当|除非|假如|只有)/.test(clause))
            return false;
        return chinese.test(clause.slice(clause.lastIndexOf("，") + 1).trim());
    });
}
export function requirements(goal) {
    if (typeof goal !== "string")
        return { upper: [], allLoads: false, minLoads: 1 };
    const upper = limitSpans(goal).map(s => s.bound);
    const both = /(?:两|2)(?:档|种|个)?(?:载荷|工况)(?:下)?(?:均|都)|\bboth load cases\b/i.test(goal);
    const allLoads = both || /(?:所有|全部|各)(?:载荷|工况)(?:下)?(?:均|都)|\b(?:all|each) load cases?\b/i.test(goal);
    // Only a standalone trial minimum is binding. A list of dimensions, loads
    // or candidate names does not say how many distinct solves are required.
    const minimum = /(?:^|[.!?。！？;；\n])\s*(?:(?:run|complete) at least (\d{1,9}) trials?|至少(?:完成|运行|进行)?\s*(\d{1,9})\s*[组次]\s*(?:试算|求解))\s*(?=$|[.!?。！？;；\n])/gi;
    const floors = Array.from(goal.matchAll(minimum), m => Number(m[1] ?? m[2]));
    const minTrials = Math.max(0, ...floors);
    return { upper, allLoads, minLoads: both ? 2 : 1, ...(minTrials && { minTrials }),
        ...(minimizeMemberVolume(goal) && { objective: "min_member_volume" }) };
}
// A fresh editor receives comparison rules, never the free-form request.
// Validate against the same units as limitSpans; don't drop unknown clauses.
export function readSelectionRules(raw) {
    const extras = ["minTrials", "objective"].filter(k => raw != null && Object.hasOwn(raw, k));
    const r = objectWith(raw, ["upper", "allLoads", "minLoads", ...extras]);
    const valid = (value) => { if (!value)
        throw Error("harness:selection_rules"); };
    if (!Array.isArray(r.upper) || r.upper.length > expressions.length || typeof r.allLoads !== "boolean" ||
        !(r.minLoads === 1 || (r.minLoads === 2 && r.allLoads)))
        throw Error("harness:selection_rules");
    if (extras.includes("minTrials"))
        valid(typeof r.minTrials === "number" &&
            Number.isInteger(r.minTrials) && r.minTrials > 0 && r.minTrials <= harness.maxSolves);
    if (extras.includes("objective"))
        valid(r.objective === "min_member_volume");
    const seen = new Set();
    const upper = Array.from(r.upper, value => {
        const hasStress = value != null && Object.hasOwn(value, "stress");
        const b = objectWith(value, ["metric", "unit", "limit", ...(hasStress ? ["stress"] : [])]);
        const spec = expressions.find(([metric]) => metric === b.metric);
        if (!spec || seen.has(spec[0]) || typeof b.unit !== "string" || !spec[2].test(b.unit) ||
            typeof b.limit !== "number")
            throw Error("harness:selection_rules");
        const si = b.limit / scales.get(b.unit);
        valid(Number.isFinite(si) && si > 0);
        if (hasStress)
            valid(b.metric === "max_stress" && (b.stress === "axial" || b.stress === "shear"));
        seen.add(spec[0]);
        return { ...b };
    });
    return { ...r, upper };
}
// Geometry is in SI. Never infer area from section modulus or inertia.
export function memberVolumeMm3(input) {
    const tool = toolFor(input.tool, [input.tool]);
    const a = tool.members.findIndex(([field]) => field === "area");
    if (a < 0)
        return;
    const axes = tool.nodes.flatMap(([field], i) => /^[xyz]$/.test(field) ? [i] : []);
    const terms = [];
    for (const [i, j, ...properties] of input.members) {
        const u = input.nodes[Number(i)], v = input.nodes[Number(j)];
        const length = Math.hypot(...axes.map(k => Number(u[k]) - Number(v[k])));
        terms.push(length * Number(properties[a]));
    }
    // Reordering members must not break a tie.
    const mm3 = terms.sort((a, b) => a - b).reduce((sum, item) => sum + item, 0) * 1e9;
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
// A fixed-temperature *location* is part of the design. The prescribed
// value, thermal expansion input and through-section gradient are loads.
const loadField = (name) => /^(load_[xyz]|moment_z|torque_z|distributed_load_y|heat_load|temperature|temperature_delta|temperature_gradient_y)$/.test(name);
function identities(input) {
    const { tool, nodes, members } = input;
    const spec = toolFor(tool, [tool]);
    const joints = nodes.map(n => JSON.stringify(n.filter((_, i) => !loadField(spec.nodes[i][0]))));
    const edges = members.map(([i, j, ...p]) => {
        const ends = [joints[Number(i)], joints[Number(j)]].sort();
        return [ends, p.filter((_, k) => !loadField(spec.members[k][0]))];
    });
    const lineLoads = members.map((m, i) => JSON.stringify([edges[i], ...m.slice(2).filter((_, k) => loadField(spec.members[k][0]))]));
    return {
        design: JSON.stringify([tool, joints.sort(), edges.map(e => JSON.stringify(e)).sort()]),
        loads: JSON.stringify([nodalLoadCase(input), lineLoads.sort()]),
    };
}
// An unloaded joint can move between designs. Compare applied loads at their
// actual locations, not by node index or by resultant alone. Current tools
// with explicit member area use nodal loads and/or prescribed temperatures.
function nodalLoadCase(input) {
    const fields = toolFor(input.tool, [input.tool]).nodes.map(([name]) => name);
    const entries = [];
    for (const node of input.nodes) {
        const point = node.filter((_, i) => /^[xyz]$/.test(fields[i]));
        const loads = node.filter((_, i) => loadField(fields[i]) && fields[i] !== "temperature");
        const fixed = node[fields.indexOf("fix_temperature")];
        if (fixed || loads.some(Boolean))
            entries.push(JSON.stringify([point, loads, fixed ? node[fields.indexOf("temperature")] : null]));
    }
    return JSON.stringify(entries.sort());
}
function eligibility(rows, selection, rules) {
    const seen = new Set();
    for (const row of rows) {
        const { checks = [] } = assess(row, rules);
        const failure = checks.find(c => !c.within);
        if (failure)
            return "limit_exceeded:" + row.trial + ":" + failure.metric;
        // Intermediate fields cannot stand in for a selected design's missing measurement.
        const missing = rules.upper.find(bound => !checks.some(check => check.metric === bound.metric));
        if (missing)
            return "unmeasured_limit:" + row.trial + ":" + missing.metric;
        if (rules.minLoads > 1)
            seen.add(identities(row.input).loads);
    }
    if (rules.minLoads > 1 && seen.size < rules.minLoads)
        return "missing_load_case:" + selection;
}
export function selectionConflict(history, selection, rules) {
    if (rules.minTrials && history.length < rules.minTrials)
        return "incomplete_trials:" + history.length + ":" + rules.minTrials;
    if (!rules.upper.length && !rules.objective && rules.minLoads <= 1)
        return;
    const chosen = history[selection - 1];
    const cases = (sample) => {
        if (!rules.allLoads)
            return [sample];
        const key = identities(sample.input).design;
        return history.filter(row => identities(row.input).design === key);
    };
    const selected = cases(chosen);
    const problem = eligibility(selected, selection, rules);
    if (problem || !rules.objective)
        return problem;
    let minimum = memberVolumeMm3(chosen.input);
    if (minimum === undefined)
        return "unmeasured_volume:" + selection;
    const loadSet = (rows) => JSON.stringify([...new Set(rows.map(r => nodalLoadCase(r.input)))].sort());
    const loads = loadSet(selected);
    let best = selection;
    for (const row of history) {
        if (row.input.tool !== chosen.input.tool)
            continue;
        const volume = memberVolumeMm3(row.input);
        if (volume === undefined || volume >= minimum)
            continue;
        const candidates = cases(row);
        if (loadSet(candidates) !== loads || eligibility(candidates, row.trial, rules))
            continue;
        best = row.trial;
        minimum = volume;
    }
    if (best !== selection)
        return "volume_not_minimum:" + selection + ":" + best;
}
