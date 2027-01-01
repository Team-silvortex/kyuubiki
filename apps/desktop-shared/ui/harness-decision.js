import { capabilityCards, experiment, solverInput, harness, objectWith, toolFor } from "./harness-tools.js";
import { assess, requirements } from "./harness-assessment.js";
import { checkTemperature, conduction, expansion, thermalLimits, transferTemperature } from "./harness-thermal.js";
export const inspectionSteps = ["select_loads", "select_supports", "view_front", "view_right", "view_top", "view_iso", "focus", "reset"];
export const inspectionGuide = "Orthographic views: view_front shows XZ, view_right YZ, view_top XY. For planar structures use the plane of the members or view_iso to avoid overlapping nodes. select_supports means any restrained axis, including out-of-plane restraint; a loaded node can be in both groups.";
function integer(value, from, to, issue) {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < from || value > to)
        throw Error("harness:" + issue);
    return value;
}
export function shortText(value, limit = 220) {
    if (typeof value !== "string" || !value.trim() || value.length > limit ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value))
        throw Error("harness:text");
    return value.trim();
}
function revise(base, changes) {
    const next = structuredClone(base);
    const tool = toolFor(next.tool, [next.tool]);
    if (!Array.isArray(changes) || !changes.length || changes.length > 128)
        throw Error("harness:edits");
    const used = new Set();
    for (const change of changes) {
        if (!Array.isArray(change) || change.length !== 4)
            throw Error("harness:edit_shape");
        const [section, index, key, value] = change;
        if (section !== "nodes" && section !== "members")
            throw Error("harness:edit_section");
        const table = next[section];
        const row = table[integer(index, 0, table.length - 1, "edit_row")];
        const fields = section === "nodes" ? tool.nodes.map(c => c[0]) : ["node_i", "node_j", ...tool.members.map(c => c[0])];
        const column = fields.indexOf(key);
        if (column < 0)
            throw Error("harness:edit_column");
        const cell = [section, index, key].join(":");
        if (used.has(cell))
            throw Error("harness:edit_duplicate");
        used.add(cell);
        row[column] = value;
    }
    return next;
}
function countGroup(input, target) {
    const prefix = target === "loads" ? "load_" : "fix_";
    return solverInput(input).nodes.filter(n => ["x", "y", "z"].some(axis => Boolean(n[prefix + axis]))).length;
}
// A presentation plan is scoped to this solution. Never implicitly reuse the
// selection or camera of a different trial, and never offer writes as views.
function inspection(raw, input) {
    if (input.tool !== "solve_truss_3d" || !Array.isArray(raw) || !raw.length || raw.length > 4 ||
        new Set(raw).size !== raw.length)
        throw Error("harness:inspection");
    let selected = false, oriented = false;
    for (const id of raw) {
        if (!inspectionSteps.includes(id))
            throw Error("harness:inspection");
        if (id.startsWith("select_")) {
            if (!countGroup(input, id.slice(7)))
                throw Error("harness:empty_selection");
            selected = true;
        }
        if (id.startsWith("view_"))
            oriented = true;
        if (id === "reset")
            oriented = false;
        if (id === "focus" && !(selected && oriented))
            throw Error("harness:focus_requires_selection_and_view");
    }
    return [...raw];
}
export function checkInspection(trial, index, reply, committed) {
    const plan = trial.inspect, id = plan?.[index], r = reply;
    const invalid = () => { throw Error("harness:viewport_unconfirmed"); };
    if (!plan || !id || !r || r.choice !== id || r.phase !== (committed ? "confirmed" : "prepared") ||
        typeof r.nonce !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(r.nonce))
        throw Error("harness:viewport_unconfirmed");
    if (!committed)
        return r.nonce;
    if (r.remaining !== plan.length - index - 1)
        invalid();
    const path = plan.slice(0, index + 1);
    const selected = path.filter(s => s.startsWith("select_")).at(-1);
    const view = path.filter(s => s.startsWith("view_") || s === "reset").at(-1);
    if (selected && r.selected !== countGroup(trial.input, selected.slice(7)))
        invalid();
    if (view === "reset" ? r.orientation !== "iso" : view && (r.orientation !== view.slice(5) || r.projection !== "ortho"))
        invalid();
    if (id.startsWith("select_") && (r.step !== "select" || r.target !== id.slice(7)))
        invalid();
    if (id.startsWith("view_") && r.step !== "view")
        invalid();
    if (id === "focus" && (r.step !== "focus" || r.centered !== true))
        invalid();
    if (id === "reset" && (r.step !== "reset" || r.zoom !== 1))
        invalid();
    return r.nonce;
}
function validateTrial(raw, methods, history, limits, complete) {
    const linked = raw != null && Object.hasOwn(raw, "temperatureFrom");
    const review = raw != null && Object.hasOwn(raw, "inspect");
    const p = objectWith(raw, ["input", "base", "label", ...(linked ? ["temperatureFrom"] : []), ...(review ? ["inspect"] : [])]);
    const base = integer(p.base, 0, history.length, "origin");
    const data = linked ? transferTemperature(p.input, p.temperatureFrom, methods, history, limits, complete)
        : { input: experiment(p.input, methods) };
    const { input } = data;
    if (base && history[base - 1].input.tool !== input.tool)
        throw Error("harness:origin");
    if (base && history[base - 1].temperatureFrom) {
        const from = history[base - 1].temperatureFrom;
        if (!("temperatureFrom" in data) || data.temperatureFrom.trial !== from.trial ||
            data.temperatureFrom.referenceC !== from.referenceC)
            throw Error("harness:temperature_source");
    }
    if (input.tool === expansion && !linked && history.some(row => row.input.tool === conduction))
        throw Error("harness:temperature_from_required");
    checkTemperature(input, limits);
    const body = JSON.stringify(input);
    if (body.length > 3200)
        throw Error("harness:compact_input");
    const duplicate = history.find(row => JSON.stringify(row.input) === body);
    if (duplicate)
        throw Error("harness:duplicate:" + duplicate.trial);
    return { ...data, base, label: shortText(p.label, 100), ...(review ? { inspect: inspection(p.inspect, input) } : {}) };
}
// User and model prose are never parsed as actions, scripts, findings or permissions.
export function instruction(raw, methods, history, limits = {}) {
    const action = raw?.action;
    if (action === "ask" || action === "unsupported")
        return { action, note: shortText(objectWith(raw, ["action", "note"]).note, 600) };
    if (action === "finish") {
        const x = objectWith(raw, ["action", "selection", "note"]);
        return { action, selection: integer(x.selection, 1, history.length, "missing_receipt"), note: shortText(x.note, 800) };
    }
    if (action !== "solve" && action !== "revise")
        throw Error("harness:action");
    if (history.length >= harness.maxSolves)
        throw Error("harness:solve_budget");
    const fresh = action === "solve";
    const linked = fresh && raw != null && Object.hasOwn(raw, "temperatureFrom");
    const review = raw != null && Object.hasOwn(raw, "inspect");
    const fields = fresh ? ["action", "label", "input", ...(linked ? ["temperatureFrom"] : [])] : ["action", "label", "base", "changes"];
    const d = objectWith(raw, review ? [...fields, "inspect"] : fields);
    const base = fresh ? 0 : integer(d.base, 1, history.length, "missing_receipt");
    const input = fresh ? d.input : revise(history[base - 1].input, d.changes);
    const link = linked ? { temperatureFrom: d.temperatureFrom } : base && history[base - 1].temperatureFrom
        ? { temperatureFrom: history[base - 1].temperatureFrom } : {};
    const plan = review ? { inspect: d.inspect } : {};
    return { action: "solve", trial: validateTrial({ input, base, label: d.label, ...link, ...plan }, methods, history, limits, false) };
}
export function readTrial(raw, methods, history, limits = {}) {
    if (history.length >= harness.maxSolves)
        throw Error("harness:solve_budget");
    return validateTrial(raw, methods, history, limits, true);
}
export function checkedOutcome(raw, trial, history, agents) {
    const x = objectWith(raw, ["trial", "jobId", "versionId", "modelId", "projectId", "workerId", "metrics", "readings"]);
    const ids = ["jobId", "versionId", "modelId", "projectId"];
    for (const name of ids) {
        const id = x[name];
        if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id) ||
            (name === "projectId" ? history.some(r => r.projectId !== id) : history.some(r => r[name] === id)))
            throw Error("harness:identity");
    }
    if (x.trial !== history.length + 1 || !agents.some(a => x.workerId === "rust-agent-rpc@" + a))
        throw Error("harness:agent");
    const tool = toolFor(trial.input.tool, [trial.input.tool]);
    const names = Object.keys(tool.quantities);
    const metrics = objectWith(x.metrics, names);
    if (!names.every(k => Number.isFinite(metrics[k])) ||
        !Array.isArray(x.readings) || x.readings.length !== trial.input.nodes.length ||
        !x.readings.every(row => Array.isArray(row) && row.length === Object.keys(tool.probes).length &&
            row.every(Number.isFinite)))
        throw Error("harness:values");
    checkTemperature(trial.input, {}, x.readings);
    return { ...trial, ...x };
}
export function prepareProof(trial, count) {
    return { next: count + 1, base: trial.base, input: trial.input, ...(trial.inspect ? { inspect: trial.inspect } : {}),
        ...(trial.temperatureFrom ? { temperatureFrom: trial.temperatureFrom } : {}) };
}
// Keep the JSON and Lese planners aligned on requirements the host enforces.
export function selectionGuide(rules) {
    if (!rules)
        return [];
    const hints = [];
    if (rules.minTrials)
        hints.push("Before finish, verified must have at least requirements.minTrials rows. Count restored rows; do not repeat them.");
    if (rules.minLoads > 1)
        hints.push("Before finish, verify requirements.minLoads distinct load cases for the same design. Do not combine readings from different designs.");
    if (rules.objective)
        hints.push("For min_member_volume, select a trial with the smallest verified volumeMm3 among eligible designs using the same tool and applied load cases. Ties are allowed. volume_not_minimum:N:M means trial M has a smaller volume than N. Recheck the readings, do not repeat the solves. Volume is not mass.");
    return hints;
}
export function harnessMessages(goal, methods, history, remainingCalls, feedback) {
    const rules = requirements(goal);
    const hasHeat = history.some(r => r.input.tool === conduction);
    const system = [
        "Kyuubiki research harness. Work only on the user's engineering goal. Choose the next action using only the available tools and verified results. No template or assumed geometry. Respond with exactly one JSON object.",
        "New experiment: {action:'solve',label:string,input:{tool:string,nodes:array of rows,members:array of rows}}. Rows are arrays, not objects. Use card column order, SI values in listed units, booleans for fix flags. Members start with two zero-based node indices. Use a connected mesh, positive section and stiffness, distinct points and sufficient supports. For 1D point members in increasing x. Zero unused loads. Give no id fields.",
        "Modify any verified experiment: {action:'revise',label:string,base:trialNumber,changes:[[section,rowIndex,fieldName,newValue],...]} where section is 'nodes' or 'members', rowIndex starts at 0 and fieldName has no unit suffix. Change each cell at most once. Do not repeat a solved input.",
        ...(methods.includes("solve_truss_3d") ? [
            "For solve_truss_3d only, solve or revise may add a top-level inspect array when the user wants to see the solution. Choose 1-4 distinct controls: " + inspectionSteps.join(", ") + ". For focus first select a nonempty group and set a view, in either order. Applies only to this trial. No extra solve.",
            inspectionGuide,
        ] : []),
        "Finish only after verified results: {action:'finish',selection:trialNumber,note:string}. Select the most relevant verified trial, cite trial numbers, limits and units. If requirements cannot be met say so. Do not claim certification.",
        "Missing essential information: {action:'ask',note:string}. Unsupported physics or process: {action:'unsupported',note:string}. Never substitute a different problem. No external actions. Labels <=100 characters and notes <=600 in the user's language.",
        "Trials numbered from 1. Nodal readings use nodal property order. Values labelled verified are from the host, not predictions. Use a remaining call to finish; do not spend all calls on solves.",
        ...selectionGuide(rules),
        ...(rules.upper.length ? [
            "The host checks explicit upper bounds. Each requirements.upper metric needs a verified check (in requested units); a missing check or within=false disqualifies a selection, including any measured load for the same design when allLoads. Verify remaining requirements yourself. If no design fits, ask or report unsupported; never label an unmeasured case as passing.",
        ] : []),
        ...(history.some(row => toolFor(row.input.tool, methods).members.some(([field]) => field === "area")) ? [
            "volumeMm3 is the host sum of member length times area in cubic millimeters, not mass.",
        ] : []),
        ...(methods.includes(conduction) ? [
            "Heat nodes: fixed temperature is absolute °C (never a rise); preserve prescribed temperatures. Free temperature column is 0.",
        ] : []),
        ...(hasHeat && methods.includes(expansion) ? [
            "For solve_thermal_bar_1d after heat: send {action:'solve',label,temperatureFrom:{trial:heatTrialNumber,referenceC:number},input:{tool:'solve_thermal_bar_1d',nodes:[[x,fix_x,load_x],...],members:[...]}}. Match heat mesh and areas. Omit temperature_delta: host supplies each measured °C minus referenceC in K. New heat trial needs a new solve, not revise. Use these readings, not estimates.",
        ] : []),
    ].join("\n");
    return [{ role: "system", content: system }, { role: "user", content: JSON.stringify(harnessContext(goal, methods, history, remainingCalls, feedback)) }];
}
// Both planners see the same capability inventory and only verified prior actions.
export function harnessContext(goal, methods, history, remainingCalls, feedback) {
    const limits = methods.includes(conduction) ? thermalLimits(goal) : {};
    const rules = requirements(goal);
    return {
        goal, tools: capabilityCards(methods), limits: { nodes: harness.maxNodes, members: harness.maxMembers,
            solvesLeft: harness.maxSolves - history.length, callsIncludingThis: remainingCalls },
        ...(Object.keys(limits).length ? { temperatureConstraints: limits } : {}),
        ...(rules.upper.length || rules.minTrials || rules.minLoads > 1 || rules.objective ? { requirements: rules } : {}),
        verified: history.map(row => {
            const { trial, input, metrics, readings, temperatureFrom, inspected } = row;
            return { trial, input, metrics, readings, temperatureFrom, inspected, ...assess(row, rules) };
        }),
        ...(feedback ? { lastRejectedBeforeExecution: feedback } : {}),
    };
}
