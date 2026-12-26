import { experiment, harness, objectWith } from "./harness-tools.js";
export const conduction = "solve_heat_bar_1d";
export const expansion = "solve_thermal_bar_1d";
function celsius(v) {
    return typeof v === "number" && Number.isFinite(v) && v >= -273.15 && v <= 1e5;
}
// Only explicit, unambiguous scalar constraints. Never choose an action,
// assume that the fixed end is the strain reference, or parse a script.
export function thermalLimits(goal) {
    const s = goal.replaceAll("−", "-").replaceAll("℃", "°C");
    const out = {};
    const fixed = [...s.matchAll(/(?:\b(left|right)(?:[- ](?:hand|end|face)){0,2}\s+(?:(?:is|held)\s+)?(?:fixed at|held at|at|maintained at)|([左右])端(?:温度)?(?:固定|保持|恒定|恒温|设)?(?:在|为|于|[:：=])?)\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*°\s*C(?![a-z/])/gi)];
    if (fixed.length === 1 && celsius(Number(fixed[0][3]))) {
        const [, en, zh, n] = fixed[0];
        out.fixed = { end: en?.toLowerCase() === "left" || zh === "左" ? "left" : "right", celsius: Number(n) };
    }
    const refs = [...s.matchAll(/(?:\bminus\b|\b(?:strain |expansion )?reference(?: temperature)?\s*(?:is|of|[:=])?|减去|(?:基准|参考)温度(?:为|[:：=])?)\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*°\s*C(?![a-z/])/gi)];
    if (refs.length === 1 && celsius(Number(refs[0][1])))
        out.referenceC = Number(refs[0][1]);
    return out;
}
export function readThermalLimits(raw) {
    if (raw === undefined)
        return {};
    const v = objectWith(raw, ["fixed", "referenceC"].filter(k => raw != null && Object.hasOwn(raw, k)));
    const limits = {};
    if (Object.hasOwn(v, "fixed")) {
        const f = objectWith(v.fixed, ["end", "celsius"]);
        if ((f.end !== "left" && f.end !== "right") || !celsius(f.celsius))
            throw Error("harness:fixed_temperature");
        limits.fixed = { end: f.end, celsius: f.celsius };
    }
    if (Object.hasOwn(v, "referenceC")) {
        if (!celsius(v.referenceC))
            throw Error("harness:temperature_reference");
        limits.referenceC = v.referenceC;
    }
    return limits;
}
export function checkTemperature(input, limits, readings) {
    if (input.tool !== conduction)
        return;
    const { fixed } = limits;
    if (fixed) {
        const compare = fixed.end === "left" ? Math.min : Math.max;
        const x = compare(...input.nodes.map(n => Number(n[0])));
        const n = input.nodes.find(n => n[0] === x);
        if (!n[1] || n[2] !== fixed.celsius)
            throw Error("harness:fixed_temperature:" + fixed.end);
    }
    if (readings)
        input.nodes.forEach((n, i) => {
            if (n[1] && readings[i][0] !== n[2])
                throw Error("harness:fixed_readback");
        });
}
function sections({ nodes, members }) {
    return members.map(([i, j, a]) => [nodes[Number(i)][0], nodes[Number(j)][0], a].join(":")).sort();
}
// During planning the model may omit the final column. On the receiving
// side every cell must already be present and match an independent join.
export function transferTemperature(raw, link, methods, history, limits, complete) {
    const { trial, referenceC } = objectWith(link, ["trial", "referenceC"]);
    if (typeof trial !== "number" || !Number.isSafeInteger(trial) || trial < 1 || trial > history.length)
        throw Error("harness:temperature_source");
    const source = history[trial - 1];
    if (source.trial !== trial || source.input.tool !== conduction)
        throw Error("harness:temperature_source");
    if (!celsius(referenceC) || (limits.referenceC !== undefined && limits.referenceC !== referenceC))
        throw Error("harness:temperature_reference");
    checkTemperature(source.input, limits, source.readings);
    const candidate = objectWith(raw, ["tool", "nodes", "members"]);
    if (candidate.tool !== expansion || !Array.isArray(candidate.nodes) ||
        candidate.nodes.length > harness.maxNodes || candidate.nodes.length !== source.input.nodes.length)
        throw Error("harness:temperature_mesh");
    const field = new Map(source.input.nodes.map(([x], i) => [x, source.readings[i][0]]));
    const nodes = candidate.nodes.map(row => {
        if (!Array.isArray(row) || (row.length !== 4 && (complete || row.length !== 3)))
            throw Error("harness:temperature_columns");
        const t = field.get(row[0]);
        if (t === undefined)
            throw Error("harness:temperature_mesh");
        const delta = t - referenceC;
        if (row.length === 4 && row[3] !== delta)
            throw Error("harness:temperature_delta");
        return [row[0], row[1], row[2], delta];
    });
    const input = experiment({ ...candidate, nodes }, methods);
    if (sections(source.input).join("|") !== sections(input).join("|"))
        throw Error("harness:temperature_mesh");
    return { input, temperatureFrom: { trial, referenceC } };
}
