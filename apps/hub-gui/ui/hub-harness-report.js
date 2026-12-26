import { capabilityCards, harness, toolFor } from "./shared/harness-tools.js";
import { checkedOutcome, readTrial } from "./shared/harness-decision.js";
import { assess, requirements, selectionConflict } from "./shared/harness-assessment.js";
import { publicModelId } from "./hub-lese-planners.js";
import { studyUsage } from "./hub-study-usage.js";

const titles={
  end_rotation:["Free-end rotation","自由端转角"],
  max_displacement:["Peak displacement","最大位移"], max_stress:["Peak stress","最大应力"],
  max_axial_force:["Peak axial force","最大轴力"],max_force:["Peak force","最大力"],
  max_rotation:["Peak rotation","最大转角"],max_moment:["Peak moment","最大弯矩"],
  max_heat_flux:["Peak heat flux","最大热流密度"],max_temperature:["Peak temperature","最高温度"],
  max_torque:["Peak torque","最大扭矩"],max_temperature_gradient:["Peak gradient","最大温度梯度"],
};
export function metricLabel(key,unit,value,language) {
  const name=titles[key]?.[Number(language.startsWith("zh"))]??key;
  const [scale,display]=({m:[1000,"mm"],Pa:[1e-6,"MPa"],rad:[1000,"mrad"]})[unit]??[1,unit];
  const converted=value*scale;
  const valid=Number.isFinite(converted) && (converted!==0 || value===0);
  return [name,Number((valid?converted:value).toPrecision(7))+" "+(valid?display:unit)];
}

// One rendering for the live panel and the offline record. Never use rounded
// display values to decide whether a selection is eligible.
export function trialFacts(row,language,goal) {
  const zh=language.startsWith("zh");
  const {volumeMm3,checks=[]}=assess(row,requirements(goal));
  const {quantities}=toolFor(row.input.tool,[row.input.tool]);
  const facts=Object.entries(quantities).filter(([k])=>!checks.some(c=>c.metric===k)).map(([key,unit])=>{
    const [name,value]=metricLabel(key,unit,row.metrics[key],language);
    return {name,value,detail:key+" · "+row.metrics[key]+" "+unit};
  });
  for (const c of checks) {
    const name=titles[c.metric][Number(zh)];
    const gap=c.limit-c.value;
    const short=Number(c.value.toPrecision(8));
    const reading=short===c.limit && gap!==0 ? c.value : short;
    const value=reading+(c.within?" ≤ ":" > ")+c.limit+" "+c.unit;
    const detail=(zh?"余量 ":"Margin ")+Number(gap.toPrecision(6))+" "+c.unit;
    facts.push({name,value,detail,within:c.within});
  }
  if (volumeMm3!==undefined) facts.push({name:zh?"杆件体积":"Member volume",
    value:Number(volumeMm3.toPrecision(8))+" mm³",detail:"Σ A·L = "+volumeMm3+" mm³"});
  return facts;
}

// The export contains checked inputs, outputs and a minimal usage ledger.
// Free-form prompts, provider bodies, labels, notes and credentials stay out.
export function harnessDocument({history,selection,phase,jobs},usage,language,agents,goal="") {
  if (phase!=="done" || history.length!==jobs || !Number.isInteger(selection) || !history[selection-1] ||
      usage.length<=jobs || usage.length>harness.maxCalls) throw Error("harness:incomplete");
  const zh=language.startsWith("zh");
  const {modelCalls,ms,counts}=studyUsage(usage);
  const planner=usage[0].model;
  const trials=[],facts=[];
  for (const item of history) {
    const {trial,projectId,modelId,versionId,jobId,workerId,metrics,readings}=item;
    const source=item.temperatureFrom;
    const provenance=source===undefined ? {} : {temperatureFrom:source};
    const checked=readTrial({input:item.input,base:item.base,label:"trial",...provenance},[item.input.tool],trials);
    const proof={trial,projectId,modelId,versionId,jobId,workerId,metrics,readings};
    checkedOutcome(proof,checked,trials,agents);
    const {input,base}=checked;
    const tool=toolFor(input.tool,[input.tool]);
    trials.push({...proof,input,base,...provenance});
    const field=source?" · ΔT ← #"+source.trial+" ("+(zh?"基准 ":"ref. ")+source.referenceC+" °C)":"";
    facts.push(["#"+trial+" · "+tool.kind+(base?" ← #"+base:"")+field,
      trialFacts(trials.at(-1),language,goal).map(f=>f.name+" "+f.value).join(" · ")]);
  }
  const conflict=selectionConflict(trials,selection,requirements(goal));
  if (conflict) throw Error("harness:"+conflict);
  const tools=capabilityCards([...new Set(trials.map(row=>row.input.tool))].sort());
  const calls=[publicModelId(planner) && planner,"API × "+modelCalls.length,(ms/1000).toFixed(2)+" s",
    counts && "↑ "+counts.input+" ↓ "+counts.output+" tokens"].filter(Boolean).join(" · ");
  return JSON.stringify({
    format:harness.protocol,jobGroup:trials[0].projectId,progress:{phase,jobs},selection,
    trials,tools,modelCalls,...(publicModelId(planner) && {planner}),
    readout:{language,caption:"Kyuubiki · Harness / Lese",
      title:(zh?"试算记录 · 模型选择 #":"Trial record · model selection #")+selection,facts,
      notes:[calls,zh?"明细列出各次输入、节点读数、版本与任务编号。":"Details include each input, nodal readings, version and job IDs."],
      caution:zh?"选中方案由模型建议。已核对保存的计算结果，未验证设计满足工程要求。":
        "Selection is the model’s recommendation. Stored results were checked, not design suitability.",
      spec:zh?"项目":"Project",details:zh?"完整数值记录":"Full numeric record"},
  },null,2);
}
