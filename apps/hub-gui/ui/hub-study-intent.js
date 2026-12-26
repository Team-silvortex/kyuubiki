// A suggestion for the existing review form, never a grant or solver input.
// IMEs, paste and typing all deliver the same plain text.
import { routes, studyRoute } from "./hub-study-routes.js";
export { routes, studyRoute } from "./hub-study-routes.js";
// Independent of the current interface language: a multilingual IME may
// commit a request in a different language from the Hub menu.
const cantilevers = [
    "kragträger", "poutre en porte-à-faux", "trave a sbalzo", "viga em balanço",
    "uitkragende balk", "udkraget bjælke", "utkraget bjelke", "konsolbalk", "ulokepalkki",
    "консольная балка", "консольна балка", "vetknutý nosník", "belka wspornikowa",
    "grindă în consolă", "πρόβολος", "konsol kiriş", "외팔보", "balok kantilever",
    "rasuk julur", "iliyofungwa upande mmoja", "dầm công xôn", "คานยื่น", "كمرة كابولية",
    "קורה זיזית", "تیر یک‌سرگیردار", "کینٹی لیور بیم", "कैंटिलीवर बीम", "ক্যান্টিলিভার বিম", "நெடுங்கை விட்ட",
];
function candidates(text) {
    const matches = [];
    const lower = text.toLowerCase();
    const rack = /[二两兩][维維](?:仪器|儀器)?支架|2d\s*(?:stand|支架)/iu.test(text);
    if (!rack && /支架|三[维維]支撐|スタンド|架台|\b(?:stands?|tripods?|soporte)\b/iu.test(text))
        matches.push("lese-stand");
    if (/悬臂|懸臂|梁|片持ち|\b(?:cantilevers?|beams?|viga|voladizo)\b/iu.test(text) ||
        cantilevers.some(name => lower.includes(name))) {
        matches.push(/批量|扫描|掃描|スイープ|\b(?:batch|sweep|barrido)\b/iu.test(text) ? "batch" : "lese-beam");
    }
    if (rack || /机架|機架|仪器支座|儀器支座|ラック|\b(?:racks?|instrument support|bastidor)\b/iu.test(text))
        matches.push("lese");
    if (/场传递|場傳遞|电热|電熱|熱応力|e\s*→\s*t|\b(?:field transfer|electrothermal|electrot[eé]rmic[oa])\b/iu.test(text))
        matches.push("lese-field");
    if (/桁架|トラス|\b(?:truss(?:es)?|cercha)\b/iu.test(text))
        matches.push("truss");
    return matches;
}
const decimal = String.raw `[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const number = "(" + decimal + ")";
const unitEnd = "(?![a-zA-Z0-9²³]|\\s*(?:[/⁄∕^·⋅×*%]|[.-]?\\s*(?:[cCmM]?[mM]\\b|毫米|米)|每))";
const newtons = "(?:N|牛顿|牛頓)" + unitEnd;
const vector = new RegExp("\\[\\s*" + number + "\\s*,\\s*" + number + "\\s*,\\s*" + number + "\\s*\\]\\s*" + newtons, "gu");
const mm = "(?:mm|毫米)";
const box = new RegExp(number + "\\s*[×xX*]\\s*" + number + "\\s*[×xX*]\\s*" + number + "\\s*" + mm + unitEnd, "gu");
const topLoad = new RegExp("(?:(?:顶点|頂點|顶部|頂部|顶端|頂端)\\s*(?:竖直|垂直)?向下\\s*(?:受力|载荷|施力|施加|載荷|承受)?|" +
    "(?:apex|top)\\s+downward\\s+(?:load|force)(?:\\s+of)?)\\s*[:=]?\\s*" + number + "\\s*" + newtons, "giu");
const unsupportedLoad = /力矩|扭矩|moment|torque|均布|distributed|冲击|衝擊|impact|自重|self.weight|周期|cyclic|±/iu;
const massUnit = /(?:kg|公斤|千克|吨|磅|lb[s]?\b)/iu;
const remaining = (s) => /\p{N}|[零〇一二三四五六七八九十百千万两兩]/u.test(s.replace(/一[根个個座台副种種套只]|三[维維]/gu, ""));
function standHint(source) {
    const stand = {};
    let conflict = false;
    let rest = source.replace(vector, (_, x, y, z) => {
        (stand.loadsN ??= []).push([Number(x), Number(y), Number(z)]);
        return " ";
    });
    // A downward load has an unambiguous axis only at this stand's apex.
    // Never assume an arbitrary scalar is another independent load case.
    rest = rest.replace(topLoad, (match, value) => {
        if (match.endsWith("n") || stand.loadsN || !(Number(value) > 0))
            conflict = true;
        stand.loadsN = [[0, 0, -Number(value)]];
        return " ";
    });
    rest = rest.replace(box, (_, x, y, z) => {
        if (stand.widthMm !== undefined)
            conflict = true;
        Object.assign(stand, { widthMm: Number(x), depthMm: Number(y), heightMm: Number(z) });
        return " ";
    });
    const scalars = [
        ["widthMm", "(?:宽度?|寬度?|\\bwidth)", mm],
        ["depthMm", "(?:深度?|\\bdepth)", mm],
        ["heightMm", "(?:高度?|\\bheight)", mm],
        ["modulusGPa", "(?:弹性模量|彈性模量|\\bmodulus|\\bE)", "GPa"],
        ["limitMPa", "(?:应力|應力|\\bstress|σ)", "MPa"],
        ["limitMm", "(?:位移|挠度|撓度|\\bdisplacement|\\bdeflection)", mm],
    ];
    for (const [key, label, unit] of scalars) {
        const qualifier = key.startsWith("limit")
            ? "(?:上限|不超过|不超過|不得超过|不得超過|限值|limit|max)?\\s*(?:≤|<=|[:=])?"
            : "(?:为|為|是|[:=])?";
        const pattern = new RegExp(label + "\\s*" + qualifier + "\\s*" + number + "\\s*" + unit + unitEnd, "giu");
        rest = rest.replace(pattern, (match, value) => {
            // Labels are case insensitive, SI prefixes are not (mPa != MPa).
            if (!/(?:mm|毫米|MPa|GPa)$/u.test(match) || stand[key] !== undefined)
                conflict = true;
            stand[key] = Number(value);
            return " ";
        });
    }
    const count = stand.loadsN?.length;
    if (count && count <= 4) {
        const counts = "[" + count + "〇一二三四"[count] + (count === 2 ? "两兩" : "") + "]";
        rest = rest.replace(new RegExp(counts + "\\s*(?:组|組|种|種|个|個)\\s*(?:工况|工況|载荷|載荷|力)|\\b" + count + "\\s+(?:load cases?|loads?)\\b", "giu"), " ");
    }
    // An empty hint is an invitation to fill in the form. An ambiguous hint
    // has no stand property: we cannot safely apply even a subset of it.
    if (conflict || remaining(rest) || massUnit.test(rest) || unsupportedLoad.test(source))
        return { mode: "lese-stand", check: true };
    return { mode: "lese-stand", stand, check: !stand.widthMm || !stand.depthMm || !stand.heightMm || !stand.loadsN };
}
function beamHint(mode, text) {
    let force, count = 0;
    const rest = text.replace(new RegExp(number + "\\s*" + newtons, "gu"), (_, value) => {
        count++;
        force = Number(value);
        return " ";
    });
    if (count !== 1 || !force || remaining(rest) || massUnit.test(rest) || unsupportedLoad.test(text) ||
        /向上|上向き|朝上|upward|\bup\b|hacia arriba|\+|\bF[xz]\b|水平|横向|側向|侧向|中点|中點|中间|中間|midspan|middle/iu.test(text))
        return { mode, check: true };
    if (force > 0 && /向下|朝下|下向き|downward|\bdown\b|hacia abajo/iu.test(text))
        force = -force;
    return force < 0 ? { mode, force, check: false } : { mode, check: true };
}
export function suggestStudy(input, preferred = "") {
    if (!input.trim() || input.length > 1000)
        return;
    const source = input.normalize("NFKC").replaceAll("−", "-").replace(/\b3d\b|3D(?=[^\x00-\x7F])/giu, " ");
    const matches = candidates(source);
    const auto = matches.length === 1 ? matches[0] : undefined;
    const mode = preferred ? routes.find(id => id === preferred) : auto;
    if (!mode)
        return;
    // The user can pick a type first and then specify just the inputs. Conflicting
    // object names, however, must never move another object's load into this one.
    const route = studyRoute(mode);
    if (matches.length && auto !== mode && !(route.fields.includes("force") && auto === "lese-beam"))
        return { mode, check: true };
    if (route.fields.includes("stand"))
        return standHint(source);
    if (route.fields.includes("force"))
        return beamHint(mode, source);
    return { mode, check: !auto || route.fields.includes("fixed") || remaining(source) };
}
