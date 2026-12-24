// A bounded family of pin-jointed instrument stands. Geometry and loads
// belong to the approved brief. Only the presence and area of each leg
// belong to a proposed design. SI conversion happens in Workbench.
import { axialDemand } from "./truss-study.js";
export const standMission = {
    path: "/research/stand?newProject=blank&study=stand-script",
    protocol: "kyuubiki.stand-lese/v1",
    programs: ["inspect", "read", "design", "project", "geometry", "save", "solve", "design", "design"],
    modelLimit: 12,
    reuse: ["read", "geometry", "save", "solve"],
};
export const standButtons = {
    design: "propose_stand", project: "create_project", geometry: "assemble_stand", save: "save_model", solve: "run_solver",
};
export function standStages(b) {
    const stages = [];
    for (let i = 0; i < b.designs; i++) {
        stages.push("design");
        if (!i)
            stages.push("project");
        for (const _ of b.loadsN)
            stages.push("geometry", "save", "solve");
    }
    return stages;
}
export function standTitle(step, zh) {
    const labels = zh ? { design: "选择支腿截面", project: "新建支架项目", geometry: "装配与加载", save: "保存设计版本", solve: "三维求解" } :
        { design: "Choose leg sections", project: "Create stand project", geometry: "Assemble & load", save: "Save version", solve: "Solve 3D truss" };
    return labels[step];
}
export function standReading(p, index) {
    return { load: index + 1, maxMm: p.maxMm, peakMPa: p.peakMPa, energyJ: p.energyJ, stressesMPa: p.stressesMPa };
}
export function instrumentStand() {
    return { widthMm: 240, depthMm: 180, heightMm: 200, modulusGPa: 69,
        stockMm2: [8, 12, 16, 20, 24, 32, 40], loadsN: [[0, 0, -180], [65, -30, -150], [-45, 50, -160]],
        limitMm: 0.045, limitMPa: 9, designs: 3 };
}
export const standBounds = {
    widthMm: [50, 1000], depthMm: [50, 1000], heightMm: [50, 1000],
    modulusGPa: [1, 500], limitMm: [0.0001, 10], limitMPa: [0.01, 500],
};
export const standLimit = { cases: 4, component: 5000, stock: 12, area: 1000 };
// Components are bounded. Use the same comparison as the native report
// validator, including for loads right on the 1 N threshold.
export function standForceMinimum([x, y, z]) {
    return x * x + y * y + z * z >= 1;
}
const inRange = (v, l, h) => Number.isFinite(v) && v >= l && v <= h;
function dense(values, min, max) {
    return Array.isArray(values) && values.length >= min && values.length <= max &&
        Array.from({ length: values.length }, (_, i) => i).every(i => Object.hasOwn(values, i));
}
export function checkStandBrief(value) {
    const b = value;
    if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).length !== 9 ||
        !Object.keys(instrumentStand()).every(k => Object.hasOwn(b, k)) ||
        !Object.entries(standBounds).every(([k, [lo, hi]]) => inRange(b[k], lo, hi)) ||
        !Number.isInteger(b.designs) || !inRange(b.designs, 2, 5) ||
        !dense(b.stockMm2, 2, standLimit.stock) ||
        !b.stockMm2.every((x, i) => Number.isInteger(x) && inRange(x, 1, standLimit.area) && (!i || b.stockMm2[i - 1] < x)) ||
        !dense(b.loadsN, 1, standLimit.cases) ||
        !b.loadsN.every(load => dense(load, 3, 3) && load.every(n => inRange(n, -standLimit.component, standLimit.component)) && standForceMinimum(load)) ||
        new Set(b.loadsN.map(v => JSON.stringify(v))).size !== b.loadsN.length)
        throw Error("stand:grant");
    return structuredClone(b);
}
export function checkStandGoal(goal) {
    if (goal === "minimum_volume")
        return instrumentStand();
    if (!goal || typeof goal !== "object" || Array.isArray(goal) || Object.keys(goal).length !== 2 ||
        !Object.hasOwn(goal, "objective") || !Object.hasOwn(goal, "brief") ||
        !("objective" in goal) || goal.objective !== "minimum_volume" || !("brief" in goal))
        throw Error("stand:scope");
    const b = checkStandBrief(goal.brief);
    // The desktop program has exactly one proposal and two revision cards.
    if (b.designs !== instrumentStand().designs)
        throw Error("stand:scope");
    return b;
}
export function standGoal(brief) {
    const b = checkStandGoal({ objective: "minimum_volume", brief }), original = instrumentStand();
    const same = Object.keys(original).every(key => {
        const k = key;
        return JSON.stringify(b[k]) === JSON.stringify(original[k]);
    });
    return same ? "minimum_volume" : { objective: "minimum_volume", brief: b };
}
export function standSpec(b) {
    return [b.widthMm + " × " + b.depthMm + " × " + b.heightMm + " mm", "E = " + b.modulusGPa + " GPa",
        "|u| ≤ " + b.limitMm + " mm", "|σ| ≤ " + b.limitMPa + " MPa"].join(" · ");
}
export function standDemandLabel(b, cases, zh) {
    const { load, field, utilization } = axialDemand(b, cases);
    const metric = field === "stress" ? (zh ? "应力" : "Stress") : (zh ? "位移" : "Movement");
    const rounded = (utilization * 100).toFixed(1);
    const usage = rounded === "100.0" && utilization !== 1 ? (utilization > 1 ? ">100" : "<100") : rounded;
    return (zh ? "工况 " : "Case ") + load + " · " + metric + (zh ? "占限值 " : " / limit ") + usage + "%";
}
export function checkLegs(text, b, prior) {
    if (typeof text === "string" && text.trim().startsWith('"'))
        return { issue: doubleEncoding };
    if (typeof text !== "string" || text.length > 80 || !/^\s*\[\s*\d+(?:\s*,\s*\d+){3}\s*\]\s*$/.test(text))
        return { issue: "Expected a JSON array of four integer areas in socket order." };
    let a;
    try {
        a = JSON.parse(text);
    }
    catch {
        return { issue: "Invalid JSON array. Use integers without leading zeros." };
    }
    if (!a.every(n => n === 0 || b.stockMm2.includes(n)))
        return { issue: "Out of stock. Each area must be an allowed section or zero." };
    if (a.filter(Boolean).length < 3)
        return { issue: "A free instrument joint requires at least three connected feet." };
    if (prior.some(t => t.areas.every((n, i) => n === a[i])))
        return { issue: "This leg arrangement was already solved. Propose a different one." };
    return { areas: a };
}
const doubleEncoding = 'Double-encoded JSON. The field itself must start with [ and end with ]. Do not put escaped quote characters inside the Lese string. No backslashes.';
export function reviseLegs(text, b, prior) {
    const base = prior[standBase(b, prior) - 1];
    if (!base)
        throw Error("stand:missing_base");
    let edits;
    try {
        edits = typeof text === "string" && text.length <= 80 ? JSON.parse(text) : null;
    }
    catch {
        edits = null;
    }
    if (typeof edits === "string")
        return { issue: doubleEncoding };
    if (!Array.isArray(edits) || !dense(edits, 1, 4) ||
        !edits.every(e => dense(e, 2, 2) && e.every(Number.isSafeInteger) && inRange(e[0], 0, 3)))
        return { issue: "Expected a JSON list of [socket, newArea] pairs. Even one edit requires double brackets: [[socket,newArea]]. Socket IDs are 0, 1, 2, 3." };
    const next = [...base.areas], seen = new Set();
    for (const [socket, area] of edits) {
        if (seen.has(socket))
            return { issue: "Change each socket at most once." };
        seen.add(socket);
        next[socket] = area;
    }
    if (next.filter(Boolean).length < 3)
        return { issue: "A free instrument joint requires at least three connected feet." };
    const unchanged = edits.filter(([socket]) => next[socket] === base.areas[socket]).map(e => e[0]);
    if (unchanged.length)
        return { issue: "Omit unchanged sockets: " + unchanged.join(", ") + ". Change at least one area." };
    return checkLegs(JSON.stringify(next), b, prior);
}
export function standSummary(b, { areas, proofs }) {
    if (proofs.length !== b.loadsN.length)
        throw Error("stand:incomplete");
    const length = Math.hypot(b.widthMm / 2, b.depthMm / 2, b.heightMm);
    const cases = proofs.map((p, i) => {
        if (!Number.isFinite(p.maxMm) || p.maxMm <= 0 || !Number.isFinite(p.peakMPa) || p.peakMPa <= 0 ||
            !Number.isFinite(p.energyJ) || p.energyJ <= 0 ||
            p.stressesMPa.length !== areas.filter(Boolean).length || !p.stressesMPa.every(Number.isFinite) ||
            Math.max(...p.stressesMPa.map(Math.abs)) !== p.peakMPa)
            throw Error("stand:invalid_proof");
        let k = 0;
        return { load: i + 1, maxMm: p.maxMm, peakMPa: p.peakMPa, energyJ: p.energyJ,
            stressBySocketMPa: areas.map(n => n ? p.stressesMPa[k++] : null) };
    });
    const maxMm = Math.max(...cases.map(c => c.maxMm)), peakMPa = Math.max(...cases.map(c => c.peakMPa));
    return { areas: areas.slice(), volumeCm3: length * areas.reduce((sum, n) => sum + n, 0) / 1000, cases,
        maxMm, peakMPa, passes: maxMm <= b.limitMm && peakMPa <= b.limitMPa };
}
export function standDecision(b, trials) {
    if (trials.length !== b.designs)
        throw Error("stand:incomplete");
    const designs = trials.map((trial, i) => ({ index: i + 1, ...standSummary(b, trial) }));
    const best = designs.filter(d => d.passes).sort((a, c) => a.volumeCm3 - c.volumeCm3)[0];
    return { designs, best: best?.index ?? null };
}
// A rejected design stays in the journal but cannot replace a feasible
// incumbent. The one-based reference must agree on both sides of the grant.
export function standBase(b, trials) {
    let index = trials.length, min = Infinity;
    for (const [i, trial] of trials.entries()) {
        const t = standSummary(b, trial);
        if (t.passes && t.volumeCm3 < min) {
            min = t.volumeCm3;
            index = i + 1;
        }
    }
    return index;
}
export function standRejection(issue) {
    if (issue.startsWith("Double-encoded"))
        return "encoding";
    if (issue.startsWith("This leg arrangement"))
        return "duplicate";
    if (issue.startsWith("Out of stock"))
        return "stock";
    if (issue.startsWith("A free instrument"))
        return "disconnect";
    if (issue.startsWith("Omit unchanged"))
        return "unchanged";
    return "sections";
}
export function standDesignCard(b, trials) {
    const base = standBase(b, trials), last = trials[base - 1];
    const completed = trials.map(t => standSummary(b, t));
    const best = completed[base - 1]?.passes ? completed[base - 1] : null;
    const sum = (areas) => areas.reduce((a, v) => a + v, 0);
    const minimumTotalMm2 = 3 * b.stockMm2[0];
    const revision = !best ? "No design passed yet. Use the worst measurements to address failed constraints." :
        sum(best.areas) === minimumTotalMm2 ?
            "This passing design already uses the minimum possible total area. Compare an untested arrangement at the same volume: move the missing leg to a different socket using two edits. Equal volume retains the earlier passing design." :
            "The best already passes; lower stress is not rewarded. All legs have equal length. Reduce the SUM of areas below " + sum(best.areas) + " mm2. Look for a lightly stressed leg to reduce.";
    return {
        mission: "Minimize total leg volume of a linear 3D instrument stand. Every load must meet both the tip displacement and absolute axial stress limits.",
        task: "Encode the array directly in one Lese string literal: no backslashes, no inner quotes. " + (last ?
            "Edit base design #" + base + " only, using the current socket table. Set leg_edits_mm2 to a JSON list of [socket ID, new area] pairs. Even one edit must use double brackets: [[socket,newArea]], NOT [socket,newArea]. Replace both names by integers. Omit unchanged sockets. Do not repeat any previous design. " +
                revision :
            "Set sections_mm2 to one JSON array of four integer areas in socket order.") +
            " A zero omits that leg. Use three or four legs. Press propose_stand and read receipt.",
        sockets: "Fixed feet at (-X,-Y),(+X,-Y),(+X,+Y),(-X,+Y); half width X, half depth Y. Each leg ends at the common free centre joint at height Z. Loads there are [Fx,Fy,Fz].",
        brief: structuredClone(b), minimumTotalMm2, remaining: b.designs - trials.length,
        ...(last && { base, completed: completed.map(({ areas, volumeCm3, passes, maxMm, peakMPa, cases }, i) => ({ design: i + 1, areas, totalMm2: sum(areas), volumeCm3, passes, maxMm, peakMPa, governing: axialDemand(b, cases) })),
            current: last.areas.map((area, socket) => {
                const stress = area ? Math.max(...completed[base - 1].cases.map(c => Math.abs(c.stressBySocketMPa[socket]))) : null;
                return { socket, area, worstAbsMPa: stress, utilization: stress === null ? null : stress / b.limitMPa,
                    smaller: [0, ...b.stockMm2].filter(v => v < area && (v || last.areas.every(Boolean))),
                    larger: b.stockMm2.filter(v => v > area) };
            }) }),
    };
}
