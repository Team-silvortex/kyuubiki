import { validModelPair } from "./hub-lese-planners.js";

export function plannerTrace(calls) {
  const trail=[];
  for (const {model} of calls) {
    if (!model) throw Error("study:missing_planner");
    if (model!==trail.at(-1)?.model) trail.push({model,count:0});
    trail.at(-1).count++;
  }
  return trail.map(({model,count})=>model+" × "+count).join(" → ");
}

// Attach only public names from an approved pair. A proposal from a rejected
// script does not switch the next caller.
export function plannerLedger(lese, usage, modelCalls) {
  if (!lese?.partner) return {modelCalls,models:lese && lese.model+" × "+modelCalls.length};
  if (!validModelPair(lese.model,lese.partner) || usage.length!==modelCalls.length)
    throw Error("study:invalid_planners");
  let owner=lese.model, index=0;
  const reviewed=modelCalls.map((call,i)=>{
    const {model,requestedNext}=usage[i], program=lese.programs[index];
    if (model!==owner || !program || program.stage!==call.stage || call.round!==i+1 ||
        (requestedNext!==undefined && (index+1===lese.programs.length ||
          ![lese.model,lese.partner].includes(requestedNext)))) throw Error("study:invalid_handoff");
    if (call.round===program.round) {
      owner=requestedNext??owner;
      index++;
    }
    return {...call,model,...(requestedNext!==undefined && {requestedNext})};
  });
  if (index!==lese.programs.length) throw Error("study:missing_handoff");
  return {modelCalls:reviewed,models:plannerTrace(reviewed)};
}

// No partial totals: a missing provider count is unknown, not zero.
function tokenTotal(calls) {
  let input = 0, output = 0;
  for (const {tokens} of calls) {
    if (!tokens || ![tokens.input, tokens.output].every(n => Number.isSafeInteger(n) && n >= 0)) return;
    input += tokens.input;
    output += tokens.output;
  }
  if (Number.isSafeInteger(input) && Number.isSafeInteger(output)) return {input, output};
}

// The live meter also shows rejected calls. Only studyUsage admits a final ledger.
export function studyMeterRow(calls, {protocol, partner, compactReview}) {
  const last = calls.at(-1);
  if (!last) return;
  return {
    protocol, count: calls.length, status: last.status,
    partner: !!partner && last.model === partner,
    models: partner ? plannerTrace(calls) : undefined,
    review: !!compactReview && last.round > 1,
    ms: calls.reduce((n, call) => n + call.ms, 0),
    tokens: tokenTotal(calls),
  };
}

// Build a sanitized call ledger; never serialize endpoints or provider payloads.
export function studyUsage(usage,repairs,lese) {
  const modelCalls = usage.map(({round,ms,status,stage,tokens,repair},i) => {
    if (round !== i+1 || !Number.isSafeInteger(ms) || ms < 0 ||
        !Number.isInteger(status) || status < 200 || status >= 300) throw Error("study:missing_call");
    const counts = tokens && [tokens.input, tokens.output].every(v => Number.isSafeInteger(v) && v >= 0)
      ? { input: tokens.input, output: tokens.output } : undefined;
    if (repairs && repair !== undefined && (i===0 || usage[i-1].stage!==stage ||
        !repairs.includes(repair)))
      throw Error("study:invalid_repair");
    return {round,ms,status,tokens:counts,...(repairs && {stage,...(repair && {repair})})};
  });
  const ms=modelCalls.reduce((sum,c)=>sum+c.ms,0);
  return {...plannerLedger(lese,usage,modelCalls),ms,counts:tokenTotal(modelCalls)};
}
