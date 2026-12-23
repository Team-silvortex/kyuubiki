// Build a sanitized call ledger; never serialize endpoints or provider payloads.
export function studyUsage(usage,repairs) {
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
  const counts=modelCalls.every(c=>c.tokens) ? modelCalls.reduce((all,{tokens})=>({
    input:all.input+tokens.input,output:all.output+tokens.output,
  }),{input:0,output:0}) : undefined;
  return {modelCalls,ms,counts};
}
