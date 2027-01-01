import { capabilityCards, harness, toolFor } from "./shared/harness-tools.js";
import { handoffAt } from "./shared/harness-checkpoint.js";
import { checkedOutcome, readTrial } from "./shared/harness-decision.js";
import { assess, changedGoal, requirements, selectionConflict } from "./shared/harness-assessment.js";
import { publicModelId } from "./hub-lese-planners.js";
import { studyUsage } from "./hub-study-usage.js";
import { comparisonReading, metricLabel, limitName, limitChangeText } from "./shared/harness-readout.js";

// One rendering for the live panel and the offline record. Never use rounded
// display values to decide whether a selection is eligible.
export function trialFacts(row,language,goal,change) {
  const zh=language.startsWith("zh");
  const {volumeMm3,checks=[]}=assess(row,requirements(goal));
  const {quantities}=toolFor(row.input.tool,[row.input.tool]);
  const facts=Object.entries(quantities).filter(([k])=>!checks.some(c=>c.metric===k)).map(([key,unit])=>{
    const [name,value]=metricLabel(key,unit,row.metrics[key],language);
    return {name,value,detail:key+" · "+row.metrics[key]+" "+unit};
  });
  for (const c of checks) {
    const name=limitName(c,language);
    const gap=c.limit-c.value;
    const reading=change?.metric===c.metric
      ? comparisonReading(c.value,change.limit,change.next)
      : comparisonReading(c.value,c.limit);
    const value=reading+(c.within?" ≤ ":" > ")+c.limit+" "+c.unit;
    const detail=(zh?"余量 ":"Margin ")+Number(gap.toPrecision(6))+" "+c.unit;
    facts.push({name,value,detail,within:c.within,metric:c.metric});
  }
  if (volumeMm3!==undefined) facts.push({name:zh?"杆件体积":"Member volume",
    value:Number(volumeMm3.toPrecision(8))+" mm³",detail:"Σ A·L = "+volumeMm3+" mm³"});
  return facts;
}

function comparisonScope(rules,zh) {
  const parts=[];
  if (rules.allLoads) parts.push(rules.minLoads===2
    ? (zh?"同一方案的所有已测工况，至少 2 种不同工况":"All recorded cases for the design, at least 2 distinct load cases")
    : (zh?"同一方案的所有已测工况":"All recorded cases for the design"));
  else if (rules.upper.length || rules.objective) parts.push(zh?"仅所选工况":"Selected load case only");
  if (rules.minTrials) parts.push(zh?"至少 "+rules.minTrials+" 组试算":"At least "+rules.minTrials+" trials");
  if (rules.objective) parts.push(zh?"可比方案中杆件体积最小":"Minimum member volume among comparable trials");
  return parts.length ? [(zh?"选择条件：":"Selection criteria: ")+parts.join(" · ")] : [];
}

// The checkpoint covers only the first visit. The intervening attempts spent
// budget but have no receipts, so neither renumber nor total the sparse rows.
function decisionLedger(previous,usage,jobs,zh) {
  const {digest,priorAttempts,ceiling,model}=previous.decisionRecovery ?? {};
  const first=previous.usage.length;
  if (jobs!==6 || first<4 || first>8 || usage.length!==1 ||
      typeof digest!=="string" || !/^[0-9a-f]{64}$/.test(digest) ||
      !Number.isInteger(priorAttempts) || priorAttempts<first+4 || priorAttempts>11 ||
      ceiling!==priorAttempts+1 || model!==usage[0].model)
    throw Error("harness:incomplete");
  const modelCalls=[...previous.usage,...usage].map(({round,ms,status,tokens},i)=>{
    if (round!==(i===first?ceiling:i+1) || !Number.isSafeInteger(ms) || ms<0 ||
        !Number.isInteger(status) || status<200 || status>=300)
      throw Error("study:missing_call");
    if (tokens===undefined) return {round,ms,status};
    if (!tokens || ![tokens.input,tokens.output].every(n=>Number.isSafeInteger(n) && n>=0))
      throw Error("study:missing_call");
    return {round,ms,status,tokens:{input:tokens.input,output:tokens.output}};
  });
  const missing=priorAttempts-first;
  const gap=zh?"缺失明细 "+missing+" 次":missing+" calls without details";
  const budget=(priorAttempts+1)+"/"+ceiling;
  const calls=previous.model+" × "+first+" → ["+gap+"] → "+model+" × 1 · "+
    (zh?"API 总计占用 "+budget+" 次":"API budget used "+budget);
  return {modelCalls,calls,decisionRecovery:{digest,priorAttempts,ceiling,model}};
}

function reportLedger(previous,usage,jobs,zh) {
  if (previous) {
    if (!Array.isArray(previous.usage) || !Array.isArray(usage) || previous.count!==handoffAt ||
        !publicModelId(previous.model) || !publicModelId(usage[0]?.model)) throw Error("harness:incomplete");
    if (previous.decisionRecovery!==undefined) return decisionLedger(previous,usage,jobs,zh);
    if (previous.count>jobs || usage.length<jobs-previous.count+2) throw Error("harness:incomplete");
    usage=[...previous.usage,...usage];
  }
  if (usage.length<=jobs || usage.length>harness.maxCalls) throw Error("harness:incomplete");
  const {modelCalls,ms,counts}=studyUsage(usage);
  const planner=previous ? undefined : usage[0].model;
  const trail=previous && [previous.model+" × "+previous.usage.length,
    usage.at(-1).model+" × "+(usage.length-previous.usage.length)].join(" → ");
  const calls=[trail || (publicModelId(planner) && planner),"API × "+modelCalls.length,(ms/1000).toFixed(2)+" s",
    counts && "↑ "+counts.input+" ↓ "+counts.output+" tokens"].filter(Boolean).join(" · ");
  return {modelCalls,calls,planner};
}

// The export contains checked inputs, outputs and a minimal usage ledger.
// Free-form prompts, provider bodies, labels, notes and credentials stay out.
export function harnessDocument({history,selection,phase,jobs,previous},usage,language,agents,goal="") {
  if (phase!=="done" || history.length!==jobs || !Number.isInteger(selection) || !history[selection-1])
    throw Error("harness:incomplete");
  const zh=language.startsWith("zh");
  const {modelCalls,calls,planner,decisionRecovery}=reportLedger(previous,usage,jobs,zh);
  const readBack=decisionRecovery ? jobs : previous?.count;
  if (previous) goal=previous.change ? changedGoal(previous.goal,previous.change) : previous.goal;
  const trials=[],facts=[];
  for (const item of history) {
    const {trial,projectId,modelId,versionId,jobId,workerId,metrics,readings}=item;
    const source=item.temperatureFrom;
    const provenance=source===undefined ? {} : {temperatureFrom:source};
    const plan=item.inspect===undefined ? {} : {inspect:item.inspect};
    const checked=readTrial({input:item.input,base:item.base,label:"trial",...provenance,...plan},[item.input.tool],trials);
    // A planned view is not evidence. Only include the bounded vocabulary
    // after all corresponding Workbench acknowledgements arrived in order.
    const {inspect}=checked;
    if (inspect ? !Array.isArray(item.inspected) || item.inspected.length!==inspect.length ||
        inspect.some((step,index)=>item.inspected[index]!==step) : item.inspected!==undefined)
      throw Error("harness:viewport_unconfirmed");
    const proof={trial,projectId,modelId,versionId,jobId,workerId,metrics,readings};
    checkedOutcome(proof,checked,trials,agents);
    const {input,base}=checked;
    const tool=toolFor(input.tool,[input.tool]);
    trials.push({...proof,input,base,...provenance});
    const field=source?" · ΔT ← #"+source.trial+" ("+(zh?"基准 ":"ref. ")+source.referenceC+" °C)":"";
    const change=previous?.change && trial<=previous.count ? previous.change : undefined;
    const values=trialFacts(trials.at(-1),language,goal,change).map(f=>f.name+" "+f.value);
    if (change) {
      const prior=trialFacts(trials.at(-1),language,previous.goal,change).find(f=>f.metric===change.metric);
      values.unshift((zh?"原上限 · ":"Original limit · ")+(prior?prior.name+" "+prior.value:
        (zh?"此项未测":"Unmeasured")));
    }
    if (inspect) values.push((zh?"已确认视图：":"Confirmed views: ")+inspect.join(" → "));
    const origin=!previous?.change ? "" : change ?
      (zh?" · 沿用读数":" · Reused reading") : (zh?" · 新增试算":" · New trial");
    facts.push(["#"+trial+" · "+tool.kind+(base?" ← #"+base:"")+field+origin,values.join(" · ")]);
  }
  const selectionRules=requirements(goal);
  const conflict=selectionConflict(trials,selection,selectionRules);
  if (conflict) throw Error("harness:"+conflict);
  const tools=capabilityCards([...new Set(trials.map(row=>row.input.tool))].sort());
  return JSON.stringify({
    format:harness.protocol,jobGroup:trials[0].projectId,progress:{phase,jobs},selection,
    trials,tools,modelCalls,...(publicModelId(planner) && {planner}),decisionRecovery,
    readout:{language,caption:"Kyuubiki · Harness / Lese",
      selectionRules,...(previous?.change && {limitChange:previous.change}),
      title:(zh?"试算记录 · 模型选择 #":"Trial record · model selection #")+selection,facts,
      notes:[calls,...(previous?[zh?"工程回读 "+readBack+" 组 · 接续新算 "+(jobs-readBack)+" 组" :
        readBack+" read back from project · "+(jobs-readBack)+" new solves"]:[]),
        ...(previous?.change?[limitChangeText(previous.change,language) +
          (zh?" · 已记录的对应读数按新上限重判。":" · Applicable readings reassessed against the new limit.")]:[]),
        ...comparisonScope(selectionRules,zh),
        zh?"明细列出各次输入、节点读数、版本与任务编号。":"Details include each input, nodal readings, version and job IDs."],
      caution:zh?"选中方案由模型建议。已核对保存的计算结果，未验证设计满足工程要求。":
        "Selection is the model’s recommendation. Stored results were checked, not design suitability.",
      spec:zh?"项目":"Project",details:zh?"完整数值记录":"Full numeric record"},
  },null,2);
}
