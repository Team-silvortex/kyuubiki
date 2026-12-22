import { requestModelContent, ModelRequestError } from "./hub-model-protocol.js";
import { readStudyFailure } from "./shared/study-model-evidence.js";
import { trussChoice, trussSummary } from "./shared/truss-study.js";

const corrections = {
  fields: "Use exactly the specified keys and no explanation.",
  nodes: "Provide 3 to 12 nodes, each an [x,y] pair in mm, absolute coordinates at most 10000.",
  spacing: "Every two joints must be distinct and at least 1 mm apart.",
  supports: "pin, roller and loadNode must be three distinct zero-based node indices.",
  span: "The pin and roller need equal y coordinates and x separation exactly spanMm.",
  modulus: "Use a finite Young modulus in GPa, between 1 and 500.",
  bars: "For n joints use at least 2*n-3 bars and at most 32. A bar is an object with i, j, areaMm2.",
  indices: "Every bar connects two different existing node indices. Indices begin at zero.",
  area: "Areas must be between 1 and 10000 mm^2.",
  duplicate: "Do not repeat a bar, even in the reverse direction.",
  mechanism: "Unstable. Triangulate: attach every free joint with two non-parallel bars to the stable structure.",
  scale: "Supply one positive numeric scaleAll factor. Every scaled area must remain within 1..10000 mm^2.",
  resize: "Supply one area per bar, in order, or an empty array to finish.",
  repeat: "This area vector has already been tested. Change it or return an empty array to finish.",
  json: "Return a single JSON object only.",
};
const array = (items, minItems, maxItems = minItems) => ({ type: "array", items, minItems, maxItems });
const schema = properties => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const scalar = { type: "number" }, index = { type:"integer", minimum:0, maximum:11 };
const shape = brief => {
  const n = brief.otherJointsMm && brief.otherJointsMm.length + 3;
  const endpoint = n ? {...index,maximum:n-1} : index;
  return schema({
  ...(n ? {} : brief.loadPointMm ? {extraNodes:array(array(scalar,2),0,9)} :
    {nodes:array(array(scalar,2),3,12),pin:index,roller:index,loadNode:index}),
  ...(!brief.modulusGPa && {modulusGPa:{type:"number",minimum:1,maximum:500}}),
  bars:array(schema({i:endpoint, j:endpoint, areaMm2:{type:"number",minimum:1,maximum:10000}}),
    n ? 2*n-3 : 3,n ? Math.min(n*(n-1)/2,32) : 32) });
};
const geometry = brief => [
  "Design a small linear pin-jointed 2D truss from a blank project. No existing bars.",
  "Return one JSON object with exactly " + shape(brief).required.join(", ") + ".",
  brief.otherJointsMm ?
    "The ordered nodes in required.nodesMm are fixed: 0 pin, 1 roller, 2 load, 3 and above are the remaining joints. Use indices 0.." +
      (brief.otherJointsMm.length+2) + ". Return at least " + (2*brief.otherJointsMm.length+3) + " distinct bars." :
  brief.loadPointMm ?
    "Fixed indices: 0 pin, 1 roller, 2 load point. extraNodes: ONLY additional [x,y] coordinates in mm, starting at index 3. Do not repeat fixed nodes." :
    "nodes: 3..12 distinct [x,y] coordinates in mm. Axis y points up. Node indices start at 0.",
  brief.loadPointMm ? "Use all fixed nodes listed in required." :
    "pin (fixed x,y), roller (fixed y) and loadNode must be THREE DIFFERENT integer indices.",
  brief.loadPointMm ? "The pin fixes x,y; the roller fixes y. All forces apply independently at the required load point." :
    "Choose supports at equal y separated horizontally by exactly spanMm. All forces act separately at loadNode.",
  (brief.modulusGPa ? "The material stiffness is fixed. " : "modulusGPa: number from 1 to 500. ") + "bars: objects with i and j (two distinct node indices), areaMm2 (cross-section area).",
  "Triangulate the structure; for 3, 4, 5, 6 nodes use at least 3, 5, 7, 9 bars respectively. At least 2*n-3, at most 32. Area: 1..10000.",
  "Start with a stable candidate. Aim for minimum volume subject to all limits in all cases.",
].join(" ");
const revise = [
  "Improve this solved truss. Keep joints, supports, load cases, stiffness and connectivity unchanged.",
  "Return ONLY JSON with ONE key. Prefer scaleAll: a numeric factor multiplying ALL CURRENT bar areas.",
  "Alternatively, areasMm2: a NEW list of one area per bar in order. Areas must stay within 1 to 10000 mm^2.",
  "Minimize volume while limiting maxMm and absolute peakMPa in every case. Use bar stresses to adjust areas.",
  "Scaling all areas by k scales displacement and stress by 1/k. Do not repeat a tried design.",
  "First find a feasible design, then reduce volume. When none pass, increase areas to cover the worst ratio.",
  "A ratio above 1 exceeds a limit. Prefer a factor from next.uniform.tryScaleAll if available.",
  "Those factors are untested estimates from linear scaling, not new solver results. Otherwise redistribute or stop.",
  "Only if no further test is useful, return {\"areasMm2\":[]}.",
].join(" ");

const round = n => Number(n.toPrecision(7));
// Convert the model-facing named fields, not an inferred topology. In particular
// never clamp an out-of-range index or silently add missing bars.
function parseProposal(value, prior, brief) {
  if (prior) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value,"scaleAll")) return value;
    const k = value.scaleAll;
    if (Object.keys(value).length !== 1 || !Number.isFinite(k) || k <= 0) throw Error("scale");
    const areasMm2 = prior.bars.map(b => b[2]*k);
    if (areasMm2.some(a => a < 1 || a > 10000)) throw Error("scale");
    return {areasMm2};
  }
  if (!Array.isArray(value?.bars)) throw Error("bars");
  if (Object.keys(value).sort().join(",") !== shape(brief).required.sort().join(",")) throw Error("fields");
  if (brief.loadPointMm) {
    const extra = brief.otherJointsMm ?? value.extraNodes;
    if (!Array.isArray(extra)) throw Error("nodes");
    value = { nodes:[[0,0],[brief.spanMm,0],[...brief.loadPointMm],...extra], bars:value.bars,
      pin:0, roller:1, loadNode:2, modulusGPa:value.modulusGPa };
  }
  if (brief.modulusGPa) value = {...value,modulusGPa:brief.modulusGPa};
  return { ...value, bars:value.bars.map(bar => {
    if (!bar || typeof bar !== "object" || Object.keys(bar).sort().join(",") !== "areaMm2,i,j") throw Error("bars");
    return [bar.i,bar.j,bar.areaMm2];
  }) };
}

function correctionDetail(value,code,brief) {
  const count = brief.loadPointMm ? 3+(brief.otherJointsMm ?? value?.extraNodes)?.length : value?.nodes?.length;
  if (code === "bars" && Number.isInteger(count) && count <= 12 && Array.isArray(value?.bars))
    return count + " total nodes require at least " + (2*count-3) + " bars. You gave " + value.bars.length + ".";
  if (code !== "indices") return;
  if (!Number.isInteger(count) || count < 3 || count > 12 || !Array.isArray(value?.bars)) return;
  for (const [k,b] of value.bars.entries()) {
    if (!Number.isInteger(b?.i) || !Number.isInteger(b?.j)) return;
    if (b.i < 0 || b.j < 0 || b.i === b.j || b.i >= count || b.j >= count)
      return "Bar " + k + " used (" + b.i + "," + b.j + "); use two distinct indices from 0 to " + (count-1) + ".";
  }
}

// For this linear truss only, scaling every area by k scales K by k and
// displacement and stress by 1/k. These are proposal hints, never receipts.
function uniformHints(brief, trials, ratios) {
  const current = trials.at(-1);
  const areas = current.design.bars.map(bar => bar[2]);
  const volume = trussSummary(brief, current).volumeCm3;
  const best = Math.min(...trials.map(trial => {
    const summary = trussSummary(brief, trial);
    return summary.pass ? summary.volumeCm3 : Infinity;
  }));
  const lower = Math.max(...ratios, 1 / Math.min(...areas));
  const upper = Math.min(10000 / Math.max(...areas), best / volume);
  const room = Math.min(upper - lower, lower * 0.08);
  const options = new Set();
  if (room > 0) for (const fraction of [0.125, 0.5, 0.875]) {
    const factor = round(lower + room * fraction);
    if (factor <= lower || factor >= upper) continue;
    if (trials.some(t => t.design.bars.every((b, i) => Math.abs(b[2] / areas[i] - factor) < 1e-10))) continue;
    options.add(factor);
  }
  return { tryScaleAll: [...options] };
}

export function trussCard(goal, brief, trials, correction, detail, preferScale = false) {
  const current = trials.at(-1)?.design;
  const checked = trials.map(trial => {
    const {volumeCm3,maxMm,peakMPa,pass} = trussSummary(brief, trial);
    return { areasMm2: trial.design.bars.map(b => b[2]), volumeCm3:round(volumeCm3),
      maxMm:round(maxMm), peakMPa:round(peakMPa), pass };
  });
  const evidence = trials.at(-1)?.results.map(({maxMm,peakMPa,stressesMPa}) => ({
    maxMm:round(maxMm), peakMPa:round(peakMPa), stressesMPa:stressesMPa.map(round),
  }));
  const last = trials.at(-1);
  const ratios = last && last.results.map(row => Math.max(row.maxMm/brief.displacementMm,row.peakMPa/brief.stressMPa));
  const next = ratios && { priority:checked.some(t => t.pass) ? "reduce volume while feasible" : "increase areas to pass",
    barCount:current.bars.length, areasMm2:current.bars.map(b => b[2]), worstRatio:round(Math.max(...ratios)),
    uniform:uniformHints(brief, trials, ratios) };
  // A repeated area vector is often a small model copying the current input.
  // Offer one scalar decision, not another long array it can echo by mistake.
  const repeat = correction === "repeat";
  if (current && (repeat || (preferScale && !correction && next.uniform.tryScaleAll.length))) {
    const range = {min:Math.max(...next.areasMm2.map(a=>1/a)),max:Math.min(...next.areasMm2.map(a=>10000/a))};
    return {
      messages:[{role:"system",content:[
        repeat ? "The last vector was already solved. Choose a NEW uniform area multiplier or stop."
          : "Review the newly solved loads. Choose a NEW uniform area multiplier or stop.",
        "Return exactly one JSON object: scaleAll (number) to multiply all current areas, or areasMm2: [] to stop.",
        "A multiplier of 1 repeats the design. Dividing worstRatio by the multiplier must give at most 1.",
        "Choose one untested factor from tryScaleAll or stop. Lower factors use less volume.",
        "These are only predictions; the solver will check all loads. If no factor is offered, stop.",
      ].join(" ")},{role:"user",content:JSON.stringify({goal,priority:next.priority,range,
        fix:repeat ? corrections.repeat : undefined,
        worstRatio:next.worstRatio,tryScaleAll:next.uniform.tryScaleAll,checked:checked.map(({volumeCm3,pass})=>({volumeCm3,pass}))})}],
      responseSchema:{oneOf:[schema({scaleAll:{type:"number",minimum:range.min,maximum:range.max}}),
        schema({areasMm2:array(scalar,0)})]},
    };
  }
  const task = { goal, spanMm:brief.spanMm, casesFxFyN:brief.forcesN,
    required:(brief.loadPointMm || brief.modulusGPa) ? {
      nodesMm:brief.loadPointMm && [[0,0],[brief.spanMm,0],brief.loadPointMm,...(brief.otherJointsMm ?? [])],
      modulusGPa:brief.modulusGPa,
    } : undefined,
    limits:{maxMm:brief.displacementMm,peakMPa:brief.stressMPa}, current, checked, evidence, next,
    fix:correction && corrections[correction], detail };
  return {
    messages:[{role:"system",content:current ? revise : geometry(brief)},{role:"user",content:JSON.stringify(task)}],
    responseSchema:current ? { oneOf:[
      schema({scaleAll:{type:"number",minimum:0.0001,maximum:10000}}),
      schema({areasMm2:array({type:"number",minimum:1,maximum:10000},0,current.bars.length)}),
    ] } : shape(brief),
  };
}

export function createTrussAdvisor({ connection, goal, brief, signal, current, record, onAttempt,
  request = requestModelContent, timeoutMs = 115_000 }) {
  let count = 0, active = false, ended = false, preferScale = false;
  const valid = () => !signal.aborted && current();
  return async function decide(trials, beforeCall) {
    if (ended || active || !valid()) throw Error("truss:inactive");
    active = true;
    let fix, detail;
    const attempts = new Set();
    try {
      while (count < brief.calls) {
        await beforeCall();
        if (!valid()) throw Error("truss:inactive");
        const call = ++count, controller = new AbortController();
        const abort = () => controller.abort();
        const timer = setTimeout(abort, timeoutMs);
        signal.addEventListener("abort", abort, { once:true });
        const at = performance.now();
        let status, requestId, tokens, rejected;
        try {
          onAttempt(call, fix ? "repair" : trials.length ? "revision" : "proposal");
          const reply = await request({ ...connection, ...trussCard(goal,brief,trials,fix,detail,preferScale), signal:controller.signal,
            onResponse:(code,id) => { status = code; requestId = id; }, onUsage:t => { tokens = t; } });
          if (!valid() || controller.signal.aborted) throw Error("truss:inactive");
          // Only a known invalid proposal is eligible for another call. No
          // transport retries, no guessed substitutions or unconfirmed writes.
          let value;
          try {
            if (reply.length > 16384) throw Error("json");
            value = JSON.parse(reply);
            const design = trussChoice(parseProposal(value,trials.at(-1)?.design,brief),brief,trials);
            if (!design) ended = true;
            // Retain a successful repair strategy for this run only. Fall back to
            // full per-member feedback when no useful uniform estimate remains.
            if (design && trials.length) preferScale = (preferScale || fix === "repeat") && Object.hasOwn(value, "scaleAll");
            return { design, call };
          } catch (error) {
            fix = rejected = Object.hasOwn(corrections,error.message) ? error.message : "json";
            detail = correctionDetail(value,fix,brief);
            const key = fix + ":" + (detail ?? "");
            // After a checked trial, a final duplicate changes nothing. Ask
            // the editor to recheck its head and finish, not to submit it again.
            if (trials.length && fix === "repeat" && (count === brief.calls || attempts.has(key))) {
              ended = true;
              return { design:null, call };
            }
            if (attempts.has(key)) { ended = true; return { rejected:fix }; }
            attempts.add(key);
          }
        } catch (error) {
          ended = true;
          if (!valid()) throw Error("truss:inactive");
          const code = controller.signal.aborted ? "timeout" : error instanceof ModelRequestError ? error.code : "transport";
          return { failure:readStudyFailure({code,protocol:connection.protocol,status,providerCode:error.providerCode}) };
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort",abort);
          record({round:call,ms:Math.round(performance.now()-at),status,requestId,tokens,rejected});
        }
      }
      ended = true;
      return { rejected:fix };
    } finally { active = false; }
  };
}
