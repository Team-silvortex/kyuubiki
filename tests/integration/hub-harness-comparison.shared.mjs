// The job API establishes *what ran*, not which comparison the operator
// confirmed. Observe that separately from project assets, never from the HTML.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { publicModelId } from "../../apps/hub-gui/ui/hub-lese-planners.js";
import { handoffAt, inspectCheckpoint } from "../../apps/hub-gui/ui/shared/harness-checkpoint.js";
import { assess, changedGoal, requirements, selectionConflict } from "../../apps/hub-gui/ui/shared/harness-assessment.js";
import { comparisonReading, limitChangeText, limitName, metricLabel } from "../../apps/hub-gui/ui/shared/harness-readout.js";
import { inspectionSteps } from "../../apps/hub-gui/ui/shared/harness-decision.js";
import { toolFor } from "../../apps/hub-gui/ui/shared/harness-tools.js";

// Read only the literal data records. Never run project programs or retain
// their sources, free-form requests, labels, approvals or model settings.
function literal(script,name) {
  const prefix="fn main() = ";
  assert.equal(script.name,"Study-"+name+".lese");
  assert.ok(script.source.startsWith(prefix));
  const raw=JSON.parse(script.source.slice(prefix.length));
  assert.equal(typeof raw,"string");
  const value=JSON.parse(raw);
  assert.ok(value && typeof value==="object" && !Array.isArray(value) &&
    script.source===prefix+JSON.stringify(JSON.stringify(value)),"expected a single canonical data record");
  return value;
}

function exactFields(record,fields) {
  assert.ok(record && typeof record==="object" && !Array.isArray(record));
  assert.deepEqual(Object.keys(record).sort(),fields.sort());
}

function checkCall(call,round) {
  const counted=Object.hasOwn(call,"tokens");
  exactFields(call,counted?["round","ms","status","tokens"]:["round","ms","status"]);
  assert.equal(call.round,round);
  assert.ok(Number.isSafeInteger(call.ms) && call.ms>=0);
  assert.ok(Number.isInteger(call.status) && call.status>=200 && call.status<300);
  if (counted) {
    exactFields(call.tokens,["input","output"]);
    assert.ok([call.tokens.input,call.tokens.output].every(n=>Number.isSafeInteger(n) && n>=0));
  }
}

// Recheck the same bounds when consuming a serialized observer snapshot.
// Attempts in the gap consume budget, but have no individual receipts.
function checkDecisionLedger({firstModel,decisionRecovery:recovery,modelCalls:calls}) {
  assert.ok(publicModelId(firstModel),"missing or non-public first model in decision evidence");
  exactFields(recovery,["digest","priorAttempts","ceiling","model"]);
  const {digest,priorAttempts,ceiling,model}=recovery;
  assert.match(digest,/^[0-9a-f]{64}$/);
  assert.ok(publicModelId(model));
  assert.ok(Array.isArray(calls));
  const split=calls.length-1;
  assert.ok(split>=4 && split<=8);
  assert.ok(Number.isInteger(priorAttempts) && priorAttempts>=split+4 && priorAttempts<=11);
  assert.ok(ceiling===priorAttempts+1 && ceiling<=12);
  for (const [i,call] of calls.entries()) checkCall(call,i===split?ceiling:i+1);
}

function decisionEvidence(programs,index,{model:firstModel,usage},completed) {
  assert.equal(index,15);
  assert.equal(completed.count,6);
  exactFields(completed,["selection","count","call"]);
  const {claim,...decisionRecovery}=literal(programs[index],"decision");
  assert.ok(typeof claim==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(claim));
  const prefix=programs.slice(0,index);
  const digest=createHash("sha256").update(JSON.stringify(prefix)).digest("hex");
  assert.equal(decisionRecovery.digest,digest,"decision does not cover these fifteen programs");
  const evidence={firstModel,decisionRecovery,modelCalls:[...usage,completed.call]};
  checkDecisionLedger(evidence);
  return evidence;
}

// Only the checkpoint identifies the first model. The final receipt gives
// the cumulative round, not the number of calls with known details.
function decisionBudgetLine({firstModel,decisionRecovery,modelCalls},language) {
  const {model,priorAttempts,ceiling}=decisionRecovery;
  const first=modelCalls.length-1, missing=priorAttempts-first;
  const used=modelCalls.at(-1).round+"/"+ceiling;
  const zh=language.startsWith("zh");
  const gap=zh?"缺失明细 "+missing+" 次":missing+" calls without details";
  return firstModel+" × "+first+" → ["+gap+"] → "+model+" × 1 · "+
    (zh?"API 总计占用 "+used+" 次":"API budget used "+used);
}

// Commit to public values only. Table and property order can change in
// transit, but the order of nodes, readings and continuation steps cannot.
function receiptDigest(row) {
  const canonical=JSON.stringify(row,(_,v)=>v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])) : v);
  return createHash("sha256").update(canonical).digest("hex");
}

export async function observeComparison(projectId,lese,rows) {
  const {scripts:assets,bindings}=lese;
  assert.ok(Array.isArray(assets) && Array.isArray(bindings));
  if (!assets.some(s=>s.name==="Study-checkpoint.lese")) {
    assert.ok(!assets.some(s=>s.name==="Study-decision.lese"),"decision without a checkpoint");
    return {projectId,status:"not-archived"};
  }
  if (!assets.some(s=>s.name==="Study-completed.lese")) return {projectId,status:"incomplete"};
  const owned=new Set(assets.map(s=>s.guid));
  assert.equal(owned.size,assets.length);
  for (const b of bindings) assert.ok(b.model_id===null && owned.delete(b.script_guid));
  assert.equal(owned.size,0);
  // Snapshot in digest order before the asynchronous checkpoint read. GUIDs
  // and bindings belong to the project container, not the program bytes.
  const scripts=assets.map(({name,source})=>{
    assert.ok(typeof source==="string" && source.trim());
    return {name,source};
  });
  const methods=[...new Set(rows.map(r=>"solve_"+r.version.kind))];
  const agents=[...new Set(rows.map(r=>r.job.worker_id.replace(/^rust-agent-rpc@/,"")))];
  const start=handoffAt+3;
  const {data,ref}=await inspectCheckpoint(scripts.slice(0,start),methods,agents);
  assert.equal(ref.projectId,projectId);
  const claim=literal(scripts[start],"resumed");
  assert.equal(claim.after,handoffAt);
  const completed=literal(scripts.at(-1),"completed");
  const {selection,count}=completed;
  assert.ok(Number.isInteger(count) && count>=handoffAt && count<=6 && count===rows.length);
  assert.ok(Number.isInteger(selection) && selection>=1 && selection<=count);
  let goal=data.goal;
  const change=claim.change;
  if (Object.hasOwn(claim,"change")) {
    assert.equal(claim.digest,ref.digest);
    goal=changedGoal(goal,change);
  } else assert.ok(!Object.hasOwn(claim,"digest"));
  const history=[...data.history];
  assert.equal(scripts[start+1].name,"Study-next-activate.lese");
  assert.equal(scripts[start+2].name,"Study-next-observe.lese");
  let next=start+3;
  for (let i=handoffAt+1;i<=count;i++) {
    assert.equal(scripts[next++].name,"Study-trial-"+i+".lese");
    history.push(literal(scripts[next++],"receipt-"+i));
  }
  let decision;
  if (scripts[next].name==="Study-decision.lese") {
    decision=decisionEvidence(scripts,next,data,completed);
    next++;
  } else exactFields(completed,["selection","count"]);
  assert.equal(scripts[next].name,"Study-finish.lese");
  assert.equal(next+2,scripts.length);
  const jobs=new Map(rows.map(r=>[r.job.job_id,r]));
  const order=history.map((r,i)=>{
    const saved=jobs.get(r.jobId);
    assert.ok(saved && jobs.delete(r.jobId) && r.trial===i+1 && r.projectId===projectId &&
      saved.job.project_id===projectId && saved.version.model_id===r.modelId &&
      saved.version.version_id===r.versionId && saved.job.worker_id===r.workerId);
    return r.jobId;
  });
  const views=[];
  const receipts=history.map(({label,inspect,inspected,...row})=>{
    assert.deepEqual(inspected,inspect);
    if (inspected!==undefined) assert.ok(row.input.tool==="solve_truss_3d" &&
      Array.isArray(inspected) && inspected.length>0 && inspected.length<=4 &&
      new Set(inspected).size===inspected.length && inspected.every(step=>inspectionSteps.includes(step)));
    views.push(inspected ?? null);
    return receiptDigest(row);
  });
  return {projectId,status:"completed",order,receipts,views,selection,rules:requirements(goal),...(change && {change}),...decision};
}

// Don't ask the renderer to validate its own scope line. A correct numeric
// limit alone doesn't say which trials were eligible for selection.
export function verifyComparisonNotes(readout,rules,change,count,readBack=handoffAt) {
  const {notes,language}=readout;
  const zh=language.startsWith("zh");
  const summary=[zh?"工程回读 "+readBack+" 组 · 接续新算 "+(count-readBack)+" 组"
    : readBack+" read back from project · "+(count-readBack)+" new solves"];
  if (change) summary.push(limitChangeText(change,language)+(zh?" · 已记录的对应读数按新上限重判。":
    " · Applicable readings reassessed against the new limit."));
  const scope=[];
  if (rules.allLoads) scope.push(rules.minLoads===2
    ? (zh?"同一方案的所有已测工况，至少 2 种不同工况":"All recorded cases for the design, at least 2 distinct load cases")
    : (zh?"同一方案的所有已测工况":"All recorded cases for the design"));
  else if (rules.upper.length || rules.objective) scope.push(zh?"仅所选工况":"Selected load case only");
  if (rules.minTrials) scope.push(zh?"至少 "+rules.minTrials+" 组试算":"At least "+rules.minTrials+" trials");
  if (rules.objective) scope.push(zh?"可比方案中杆件体积最小":"Minimum member volume among comparable trials");
  if (scope.length) summary.push((zh?"选择条件：":"Selection criteria: ")+scope.join(" · "));
  summary.push(zh?"明细列出各次输入、节点读数、版本与任务编号。":"Details include each input, nodal readings, version and job IDs.");
  assert.deepEqual(notes.slice(1),summary,"visible comparison notes do not match the project");
}

export function verifyOrdinaryCalls(report) {
  assert.ok(!Object.hasOwn(report,"decisionRecovery"),"missing independent decision record");
  const calls=report.modelCalls;
  assert.ok(Array.isArray(calls) && calls.length>report.trials.length && calls.length<=10);
  for (const [i,call] of calls.entries()) checkCall(call,i+1);
}

export function verifyComparison(report,observations) {
  const {readout,trials,jobGroup}=report;
  const matching=observations?.filter(o=>o.projectId===jobGroup);
  if (observations) assert.equal(matching.length,1,"expected exactly one observation of this project");
  const observed=matching?.[0];
  if (!observed || observed.status==="not-archived") {
    verifyOrdinaryCalls(report);
    assert.ok(!Object.hasOwn(readout,"limitChange"),"missing independent amendment record");
    return "not-observed";
  }
  assert.equal(observed.status,"completed","checkpoint has no confirmed conclusion");
  const {rules,change}=observed;
  const decision=Object.hasOwn(observed,"decisionRecovery");
  if (decision) {
    assert.equal(trials.length,6);
    assert.ok(!Object.hasOwn(report,"planner"),"decision recovery cannot include a single planner");
    checkDecisionLedger(observed);
    assert.deepEqual(report.decisionRecovery,observed.decisionRecovery,"decision reservation differs from the project");
    assert.deepEqual(report.modelCalls,observed.modelCalls,"known calls differ from the project");
    assert.equal(readout.notes[0],decisionBudgetLine(observed,readout.language),
      "visible decision budget differs from the project");
  } else verifyOrdinaryCalls(report);
  assert.deepEqual(trials.map(t=>t.jobId),observed.order);
  assert.equal(report.selection,observed.selection);
  assert.deepEqual(readout.selectionRules,rules,"selection rules differ from the project");
  assert.deepEqual(readout.limitChange,change,"limit change differs from the project");
  assert.equal(selectionConflict(trials,report.selection,rules),undefined);
  const language=readout.language, zh=language.startsWith("zh");
  verifyComparisonNotes(readout,rules,change,trials.length,decision?6:handoffAt);
  assert.equal(observed.receipts.length,trials.length);
  assert.equal(observed.views.length,trials.length);
  assert.equal(readout.facts.length,trials.length);
  assert.equal(readout.title,(zh?"试算记录 · 模型选择 #":"Trial record · model selection #")+observed.selection);
  for (const [i,trial] of trials.entries()) {
    assert.equal(receiptDigest(trial),observed.receipts[i],"archived receipt differs at trial "+(i+1));
    const prior=i<handoffAt && change;
    const tool=toolFor(trial.input.tool,[trial.input.tool]);
    let heading="#"+(i+1)+" · "+tool.kind+(trial.base?" ← #"+trial.base:"");
    const source=trial.temperatureFrom;
    if (source) heading+=" · ΔT ← #"+source.trial+" ("+(zh?"基准 ":"ref. ")+source.referenceC+" °C)";
    if (change) heading+=prior?(zh?" · 沿用读数":" · Reused reading"):(zh?" · 新增试算":" · New trial");
    assert.equal(readout.facts[i][0],heading,"visible trial identity or origin differs at trial "+(i+1));
    const {checks=[],volumeMm3}=assess(trial,rules);
    const text=(c,limit)=>{
      const reading=prior && c.metric===prior.metric ? comparisonReading(c.value,prior.limit,prior.next)
        : comparisonReading(c.value,limit);
      return limitName(c,language)+" "+reading+(c.value<=limit?" ≤ ":" > ")+limit+" "+c.unit;
    };
    const expected=[];
    if (prior) {
      const old=checks.find(c=>c.metric===prior.metric);
      expected.push(zh?"原上限":"Original limit",old?text(old,prior.limit):(zh?"此项未测":"Unmeasured"));
    }
    for (const [key,unit] of Object.entries(tool.quantities)) {
      if (!checks.some(c=>c.metric===key)) expected.push(metricLabel(key,unit,trial.metrics[key],language).join(" "));
    }
    for (const c of checks) expected.push(text(c,c.limit));
    if (volumeMm3!==undefined) expected.push((zh?"杆件体积 ":"Member volume ")+Number(volumeMm3.toPrecision(8))+" mm³");
    if (observed.views[i]) expected.push((zh?"已确认视图：":"Confirmed views: ")+observed.views[i].join(" → "));
    assert.equal(readout.facts[i][1],expected.join(" · "),"visible limits or readings disagree at trial "+(i+1));
  }
  return "confirmed-project";
}
