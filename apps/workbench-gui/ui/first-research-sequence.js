import { identical } from "./first-research-infill.js";

function node(tag,text="") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function button(id,text,onclick) {
  return Object.assign(node("button",text),{id:"sequence-"+id,type:"button",onclick});
}

function box(id) {
  return Object.assign(node("section"),{id:"sequence-"+id,className:"process-optimum"});
}

function line(parent,name,value) {
  const row = node("div");
  row.append(node("span",name),node("bdi",value));
  parent.append(row);
  return row;
}

const validStates = ["next","complete","budget_stop","exhausted","check_fit","check_holdout"];
function nominal(sample) {
  const {search,material} = sample.observation;
  return search.plan.youngs_gpa[material==="A" ? 0 : 1];
}

function validSupplement(p,input,quote,remaining) {
  const {costs:c,specimens:[,s]}=input;
  const a=p?.fit, lengths=s.spans.map(row=>row.span_mm);
  const loads=s.observation.search.plan.loads_n;
  const step=c.load+2*c.reading;
  return a?.target_nm===s.target_nm && Number.isFinite(a.span_mm) &&
    a.span_mm>=Math.min(...lengths) && a.span_mm<=Math.max(...lengths) &&
    Number.isInteger(a.probe_pct) && a.probe_pct>=10 && a.probe_pct<=90 &&
    a.level===2 && a.load_n===(s.second_n ?? loads[1]) && p.holdout_n===loads[2] &&
    Number.isInteger(p.sensor_nm) && p.sensor_nm>0 && p.sensor_nm<=quote.sensor_nm &&
    Number.isSafeInteger(p.fee) && p.fee>=0 && (p.sensor_nm!==quote.sensor_nm || p.fee===0) &&
    a.cost===c.mount+step+p.fee && p.cost===a.cost+step && p.top_up===Math.max(0,p.cost-remaining);
}

export function validStress(c,bounds,floor) {
  const t=c.stress_test;
  if (!bounds) return t===undefined && c.robust_pass===undefined;
  if (!c.projected_pass) return t===undefined && c.robust_pass===false;
  const b=bounds.setup;
  const axes=(bounds.reading_pct ? 4 : 0)+(b.remount_pct ? 2 : 0)+Number(b.probe_mm>0)+Number(b.span_mm>0);
  if (!t || t.cases!==(axes ? 1+2**axes : 1)) return false;
  const parts=[t.passed,t.fit_conflicts,t.holdout_conflicts,t.below_target];
  return c.robust_pass===(t.passed===t.cases) &&
    parts.every(n=>Number.isInteger(n) && n>=0) && parts.reduce((a,b)=>a+b)===t.cases &&
    Number.isFinite(t.worst_margin_gpa) && t.worst_margin_gpa>=0 && t.worst_margin_gpa<=c.margin_gpa &&
    (t.passed!==t.cases || t.worst_margin_gpa+1e-9>=floor);
}

function checked(r,input,quote,previous,reopen=false,checks=[],restart=null) {
  const {costs:c,specimens} = input;
  const source = specimens[0].source;
  if (!["simulation","manual"].includes(source) || specimens.some(s=>s.source!==source) ||
      !validStates.includes(r?.state) || !identical(r.instrument,quote) ||
      r.min_margin_gpa!==input.min_margin_gpa || !Array.isArray(r.history) ||
      (!reopen && r.history.length!==(previous ? previous.history.length+1 : 0)) ||
      (r.next!==null)!==(r.state==="next") || !Array.isArray(r.evidence) || r.evidence.length!==2 ||
      !Number.isSafeInteger(r.spent) || r.spent<0 || r.spent>r.limit || r.remaining!==r.limit-r.spent ||
      !Number.isSafeInteger(r.shortfall) || r.shortfall<0 || (r.shortfall>0)!==(r.state==="budget_stop")) return false;
  if (previous && (!identical(previous.history,r.history.slice(0,-1)) ||
      !identical(restart ?? previous.next,r.history.at(-1)?.action))) return false;
  if (!Array.isArray(checks) || checks.length>64 || (checks.length && source!=="manual")) return false;
  const extras=r.supplements ?? [];
  if (!Array.isArray(extras) || (extras.length && source!=="manual")) return false;
  let spent = 0, index = 0, count = 0, limit=c.limit, cursorExtra=0;
  const seen = new Set(), latest = new Map();
  const groups = new Map();
  for (const entry of [...r.history,...(r.next ? [{action:r.next}] : [])]) {
    const {action:a,reading} = entry;
    const sample = specimens.find(s => s.target_nm===a.target_nm);
    const extra=extras[cursorExtra]?.first_step===count+1 ? extras[cursorExtra++].option : null;
    if (extra) {
      if (a===r.next || !validSupplement(extra,input,quote,limit-spent) || !identical(extra.fit,a) ||
          r.history[count-1]?.action.level!==3) return false;
      limit+=extra.top_up;
    }
    const preceding=extras[cursorExtra-1];
    const hold=preceding?.first_step===count && a.level===3 ? preceding.option.fit : null;
    const span=extra?.fit ?? hold ?? sample?.spans.find(s => s.span_mm===a.span_mm && s.probe_pct===a.probe_pct);
    if (hold && (a.span_mm!==hold.span_mm || a.probe_pct!==hold.probe_pct || a.target_nm!==hold.target_nm)) return false;
    const j = a.level-1;
    if (!span || ![0,1,2].includes(j)) return false;
    const f = sample.observation.search.plan.loads_n;
    const batches=groups.get(a.target_nm) ?? [];
    if (a!==r.next) {
      const prior=checks[index-1];
      if (count && prior?.after_step===count && prior.verdict!=="compatible") {
        if (prior.verdict!=="remount" || r.history[count-1].action.target_nm!==a.target_nm ||
            a.level===3 || a.span_mm!==Math.max(...sample.spans.map(s=>s.span_mm))) return false;
        batches.at(-1).closed=true;
      }
      if (!batches.length || batches.at(-1).closed) {
        batches.push({first:count+1,size:0,partial:0});
        groups.set(a.target_nm,batches);
      }
      const b=batches.at(-1);
      b.size++;
      b.partial=a.level===3 ? 0 : b.partial+1;
    }
    const key = a.target_nm+":"+batches.length+":"+a.span_mm;
    const point = key+":"+a.level;
    const amount = (seen.size ? 0 : quote.fee)+(seen.has(key) ? 0 : c.mount)+c.load+2*c.reading+(extra?.fee ?? 0);
    if (seen.has(point) || a.cost!==amount || spent+amount>limit ||
        a.load_n!==[f[0],sample.second_n ?? f[1],f[2]][j]) return false;
    if (a===r.next) break;
    seen.add(key);
    seen.add(point);
    spent+=amount;
    if (entry.spent!==spent || ![reading?.force_n,reading?.probe_um,reading?.tip_um].every(v=>Number.isFinite(v) && v>0)) return false;
    if (source==="simulation" && !identical(reading,{force_n:span.loads_n[j],
      probe_um:span.probe_um[j],tip_um:span.tips_um[j]})) return false;
    latest.set(a.target_nm,entry.evidence);
    count++;
    while (checks[index]?.after_step===count) {
      const item = checks[index++];
      const changed = item.baseline.kind==="changed_mount";
      if (!["compatible","remount","rezero","inconclusive"].includes(item.verdict) ||
          (changed && item.verdict!=="remount") || (!changed && item.baseline.kind!=="same_mount") ||
          item.cost!==(changed ? 0 : c.load+6*c.reading) || item.spent!==spent+item.cost) return false;
      spent = item.spent;
    }
  }
  if (cursorExtra!==extras.length || limit!==r.limit || index!==checks.length || spent!==r.spent ||
      r.evidence.every(v=>v.passed)!==(r.state==="complete")) return false;
  const fixtures=r.batches ?? [];
  let cursor=0;
  for (const [target,batches] of groups) {
    if (batches.length<2) continue;
    const sample=specimens.find(s=>s.target_nm===target);
    for (const [i,b] of batches.entries()) {
      const fit=fixtures[cursor++], excluded=b.closed ? b.partial : 0;
      if (!fit || fit.target_nm!==target || fit.batch!==i+1 || fit.first_step!==b.first ||
          fit.included!==b.size-excluded || fit.excluded!==excluded ||
          fit.reference_mm!==Math.max(...sample.spans.map(s=>s.span_mm))) return false;
      for (const band of [fit.translation_um_per_n,fit.rotation_tip_um_per_n]) {
        if (band===null && (!fit.included || r.state==="check_fit")) continue;
        if (!Array.isArray(band) || band.length!==2 || !band.every(Number.isFinite) || band[0]<0 || band[1]<band[0]) return false;
      }
    }
  }
  if (fixtures.length!==cursor) return false;
  return r.evidence.every((v,i) => {
    const history = latest.get(specimens[i].target_nm);
    if (!history) return !v.passed && v.checked_spans===0 && v.modulus_gpa===null;
    if (!identical(history,v)) return false;
    const band = v.modulus_gpa;
    if (band===null) return !v.passed;
    const e0 = nominal(specimens[i]);
    return Array.isArray(band) && band.length===2 && band.every(Number.isFinite) &&
      band[0]>0 && band[0]<=band[1] && Number.isFinite(v.margin_gpa) &&
      Math.abs(Math.max(0,band[0]-e0,e0-band[1])-v.margin_gpa)<1e-9 &&
      (!v.passed || (v.checked_spans>=2 && v.finding==="both_required" &&
        v.margin_gpa>0 && v.margin_gpa+1e-9>=input.min_margin_gpa));
  });
}

function validGate(log,reopened) {
  const {report:r,baseline:gate,input:{costs,specimens}} = log;
  const action = r.history.at(-1)?.action;
  const partial = specimens[0].source==="manual" && action && r.next &&
    r.next.target_nm===action.target_nm && r.next.span_mm===action.span_mm;
  const last = log.checks.at(-1);
  const blocked = last?.after_step===r.history.length && last.verdict!=="compatible";
  if ((reopened && partial || blocked) && !gate) return false;
  if (!gate) return gate===null;
  if (gate.restart) {
    const {first,batch,retained,excluded,reserve,shortfall}=gate.restart;
    const i=specimens.findIndex(s=>s.target_nm===action.target_nm);
    const sample=specimens[i], rows=r.history.filter(h=>h.action.target_nm===action.target_nm);
    const past=r.batches?.filter(b=>b.target_nm===action.target_nm) ?? [];
    const partialCount=rows.length-1-rows.findLastIndex(h=>h.action.level===3);
    const step=costs.load+2*costs.reading;
    const withheld=past.reduce((n,b)=>n+b.excluded,0)+Math.min(partialCount,past.at(-1)?.included ?? rows.length);
    if (!gate.remount || batch!==(past.length || 1)+1 || excluded!==withheld || retained!==rows.length-excluded ||
        reserve!==(i===0 ? 4 : 2)*(costs.mount+2*step) || shortfall!==Math.max(0,reserve-r.remaining) ||
        (first===null)!==(shortfall>0)) return false;
    if (first) {
      const span=sample.spans.reduce((a,b)=>a.span_mm>b.span_mm ? a : b);
      const level=r.remaining>=reserve+step ? 1 : 2;
      const loads=sample.observation.search.plan.loads_n;
      if (first.target_nm!==action.target_nm || first.span_mm!==span.span_mm || first.probe_pct!==span.probe_pct ||
          first.level!==level || first.cost!==costs.mount+step ||
          first.load_n!==(level===1 ? loads[0] : sample.second_n ?? loads[1])) return false;
    }
  }
  return partial && gate.after_step===r.history.length && gate.cost===costs.load+6*costs.reading &&
    Number.isSafeInteger(gate.reserve) && gate.reserve>=r.next.cost &&
    gate.shortfall===Math.max(0,gate.cost+gate.reserve-r.remaining) &&
    gate.remount===(blocked && last.verdict==="remount");
}

function outcome(copy,verdict) {
  return {compatible:copy.refOK,rezero:copy.refZero,inconclusive:copy.refUnclear,remount:copy.refStop}[verdict];
}

function baselineForm(log,copy,decision,actions,recheck,begin) {
  const {report:r,baseline:gate,checks} = log;
  const {action:a,reading} = r.history.at(-1);
  const receipt = checks.at(-1);
  const x = +(a.span_mm*a.probe_pct/100).toPrecision(10);
  decision.dataset.baseline="true";
  line(decision,copy.refCheck+" · #"+gate.after_step,a.target_nm/1e6+" mm · L "+a.span_mm+" mm · x "+x+" mm");
  if (receipt?.after_step===gate.after_step && receipt.verdict!=="compatible") {
    const delta=receipt.residual_um?.map(v=>+v.toFixed(4)).join(" / ");
    line(decision,outcome(copy,receipt.verdict),delta ? "Δ "+delta+" µm" : "").dataset.assured="false";
  }
  if (gate.remount) {
    const plan=gate.restart;
    if (!plan) return;
    line(decision,copy.keptGroups+" / "+copy.heldGroups,plan.retained+" / "+plan.excluded);
    line(decision,copy.remaining,r.remaining+" · "+copy.batchReserve+" "+plan.reserve);
    if (plan.first) actions.append(button("restart",copy.newBatch+"…",begin));
    else line(decision,copy.overBudget,"+"+plan.shortfall).dataset.assured="false";
    return;
  }
  if (gate.shortfall) {
    line(decision,copy.overBudget,"+"+gate.shortfall).dataset.assured="false";
    return;
  }
  line(decision,copy.remaining,r.remaining+" − "+gate.cost+" = "+(r.remaining-gate.cost));
  const mount = node("label");
  const same = Object.assign(node("input"),{type:"checkbox",id:"baseline-same",required:true});
  mount.append(same," "+copy.sameMount);
  const form = node("section");
  form.id="baseline-grid";
  form.append(node("span","µm"),node("span",copy.probe),node("span",copy.endPoint));
  const fields=[];
  function number(parent,id,label) {
    const el=Object.assign(node("input"),{type:"number",step:"any",id:"baseline-"+id,required:true,autocomplete:"off"});
    el.setAttribute("aria-label",label);
    parent.append(el);
    fields.push(el);
    return el;
  }
  function pair(id,label) {
    form.append(node("span",label));
    return ["probe","tip"].map((p,i)=>number(form,id+"-"+p,label+" · "+(i ? copy.endPoint : copy.probe)+" (µm)"));
  }
  const before=pair("before",copy.zeroBefore);
  const forceLabel=node("label","F (N) ≈ "+reading.force_n);
  forceLabel.id="baseline-force-label";
  const force=number(forceLabel,"force","F (N)");
  force.min="0.001";
  form.append(forceLabel);
  const raw=pair("loaded",copy.rawLoaded);
  const after=pair("after",copy.zeroAfter);
  const value=el=>el.valueAsNumber;
  const send=button("verify",copy.refCheck,()=>{
    if (!same.reportValidity() || !fields.every(el=>el.reportValidity())) return;
    recheck({kind:"same_mount",before_um:before.map(value),after_um:after.map(value),
      loaded:{force_n:value(force),probe_um:value(raw[0]),tip_um:value(raw[1])}});
  });
  send.disabled=true;
  same.onchange=()=>{send.disabled=!same.checked;};
  const confirm=node("section");
  confirm.id="baseline-confirm";
  confirm.hidden=true;
  const changed=button("changed",copy.changedMount+"…",()=>{
    form.hidden=mount.hidden=changed.hidden=send.hidden=true;
    confirm.hidden=false;
    confirm.querySelector("button").focus();
  });
  confirm.append(node("p",copy.refStop),button("cancel","‹ "+copy.back,()=>{
    confirm.hidden=true;
    form.hidden=mount.hidden=changed.hidden=send.hidden=false;
    changed.focus();
  }),button("end",copy.saveMounts,()=>recheck({kind:"changed_mount"})));
  decision.append(mount,form,confirm);
  actions.append(changed,send);
  same.focus();
}

function field(parent,id,label,zero=false) {
  const row = node("label",label);
  const el = Object.assign(node("input"),{id:"sequence-"+id,type:"number",step:"any",min:0,required:true});
  el.autocomplete = "off";
  el.oninput = () => el.setCustomValidity(!zero && el.valueAsNumber===0 ? "> 0" : "");
  row.append(el);
  parent.append(row);
  return el;
}

function manualPlan(input,manual) {
  return {...input,specimens:input.specimens.map((s,i)=>({...s,source:"manual",
    thickness_mm:manual.thickness_mm[i],force_error_n:manual.force_error_n,
    spans:s.spans.map(p=>({...p,loads_n:[0,0,0],probe_um:[0,0,0],tips_um:[0,0,0]}))}))};
}

export function resumeSequence(result,opened,copy,invoke,back) {
  const root = node("section"), hint = node("p"), actions = node("div"), message = node("p"), body = node("div");
  root.id = "sweep-manufacturing";
  body.className = "sequence-view";
  actions.className = "process-tools";
  message.setAttribute("role","status");
  root.append(hint,body,actions,message);
  result.replaceChildren(root);
  openSequence({body,hint,actions,message,copy,invoke,input:opened.log.input,back,opened});
}

export function openSequence({body,hint,actions,message,copy,invoke,input,back,opened}) {
  const {costs,specimens} = input;
  const exit = button("back","‹ "+(opened ? copy.back : copy.resources),back);
  const manual = specimens[0].source==="manual";
  const origin = copy.sequence+" · "+(manual ? copy.manualEntry : copy.simulated);
  let log = opened?.log;
  if (opened) {
    const report = log.report;
    const quote = costs.instruments.find(q=>q.sensor_nm===report.instrument.sensor_nm);
    if (!opened.directory || !/^[a-f0-9]{64}$/.test(log.revision) || !validGate(log,true) ||
        !checked(report,input,quote,null,true,log.checks)) throw new Error();
    show(report);
    return;
  }
  const chooser = box("quotes");
  hint.textContent = origin;
  line(chooser,copy.limitCost,costs.limit);
  line(chooser,copy.worstGap,input.min_margin_gpa+" GPa");
  chooser.append(node("p",copy.fee));
  for (const q of costs.instruments) {
    const b = button("pick-"+q.sensor_nm,"±"+q.sensor_nm/1000+" µm",()=>advance(q,null));
    const row = node("div");
    row.append(b,node("bdi",q.fee));
    chooser.append(row);
  }
  body.replaceChildren(chooser);
  actions.replaceChildren(exit);
  message.textContent = "";
  chooser.querySelector("button").focus();

  async function pending(task) {
    const current = body.firstElementChild;
    const controls = [...body.querySelectorAll("button:enabled,input:enabled"),...actions.querySelectorAll("button:enabled")];
    controls.forEach(b => { b.disabled=true; });
    message.textContent = "…";
    try {
      const apply = await task();
      if (!current.isConnected) return;
      controls.forEach(b => { b.disabled=false; });
      message.textContent = "";
      apply?.();
    } catch {
      if (current.isConnected) message.textContent = opened ? copy.failed+" · "+copy.checkReadings+" · "+copy.openMounts :
        body.querySelector("#sequence-setup") ? copy.checkReadings : copy.screenError;
    } finally {
      controls.forEach(b => { b.disabled=false; });
    }
  }

  function advance(quote,previous,reading=null,restart=null,supplement=null) {
    return pending(async () => {
      const steps = previous ? previous.history.length+1 : 0;
      if (!opened) {
        const result = await invoke("plan_study_sequence",{input,sensorNm:quote.sensor_nm,steps});
        if (!checked(result,input,quote,previous)) throw new Error();
        return ()=>show(result);
      }
      const entry = supplement ? {revision:log.revision,supplement,reading} :
        restart ? {revision:log.revision,after_step:previous.history.length,restart,reading} :
        {revision:log.revision,action:previous.next,reading};
      const updated = await append(entry);
      const extras=[...(previous.supplements ?? [])];
      if (supplement) extras.push({first_step:steps,option:supplement});
      if (updated.baseline || !identical(updated.checks,log.checks) || !identical(extras,updated.report.supplements ?? []) ||
          !checked(updated.report,input,quote,previous,false,updated.checks,supplement?.fit ?? restart) ||
          (manual && !identical(updated.report.history.at(-1).reading,reading))) throw new Error();
      return () => {log=updated; show(log.report);};
    });
  }

  async function append(entry) {
    const updated = await invoke("append_study_log",{entry});
    if (!identical(input,updated.input) || !/^[a-f0-9]{64}$/.test(updated.revision) ||
        log.revision===updated.revision || !validGate(updated,false)) throw new Error();
    return updated;
  }

  function recheck(baseline) {
    return pending(async () => {
      const after_step=log.report.history.length;
      const updated=await append({revision:log.revision,after_step,baseline});
      const {report:r,checks}=updated, last=checks.at(-1);
      if (!identical(log.checks,checks.slice(0,-1)) || last.after_step!==after_step ||
          !identical(last.baseline,baseline) || (last.verdict==="compatible")!==!updated.baseline ||
          !identical({...r,spent:log.report.spent,remaining:log.report.remaining},log.report) ||
          !checked(r,input,log.report.instrument,null,true,checks)) throw new Error();
      return () => {log=updated; show(r);};
    });
  }

  function create(r,settings) {
    return pending(async () => {
      const created = await invoke("create_study_log",{input,sensorNm:r.instrument.sensor_nm,manual:settings});
      if (created===null) return;
      const expected = settings ? manualPlan(input,settings) : input;
      if (!identical(created.log.input,expected) || !checked(created.log.report,expected,r.instrument,null)) throw new Error();
      return ()=>openSequence({body,hint,actions,message,copy,invoke,input:expected,back,opened:created});
    });
  }

  function setup(r) {
    const fields = box("setup");
    fields.classList.add("sequence-fields");
    const gauges = specimens.map((s,i)=>field(fields,"thickness-"+i,copy.thickness+" · "+s.target_nm/1e6+" mm"));
    const force = field(fields,"error",copy.forceError+" ± (N)",true);
    body.replaceChildren(node("p",copy.manualEntry+" · "+copy.fitHint),fields);
    const save = button("create",copy.saveMounts+"…",()=>{
      if (![...gauges,force].every(el=>el.reportValidity())) return;
      create(r,{thickness_mm:gauges.map(el=>el.valueAsNumber),force_error_n:force.valueAsNumber});
    });
    actions.replaceChildren(button("cancel","‹ "+copy.back,()=>show(r)),save);
    gauges[0].focus();
  }

  function compare(r) {
    const floor=r.min_margin_gpa, current=r.instrument.sensor_nm;
    const setup=box("quote"), info=box("aim");
    const gap=r.evidence[1].margin_gpa;
    const currentGap=Number.isFinite(gap) ? +gap.toPrecision(5)+" GPa" : "—";
    line(info,copy.worstGap,currentGap+" · ≥ "+floor+" GPa");
    line(info,copy.remaining,r.remaining+" · "+copy.mountUnit+" "+costs.mount+" + 2 × "+(costs.load+2*costs.reading));
    setup.classList.add("sequence-fields");
    const sensor=field(setup,"sensor","± nm",true);
    const fee=field(setup,"fee",copy.extraFee,true);
    const paid=r.supplements?.find(h=>h.option.sensor_nm<current)?.option;
    Object.assign(sensor,{step:"1",max:String(current-1),value:String(paid?.sensor_nm ?? Math.floor(current/2))});
    Object.assign(fee,{step:"1",max:"4294967295",value:paid ? "0" : "40"});
    const toggle=node("label"), stress=node("input");
    Object.assign(stress,{type:"checkbox",id:"sequence-stress"});
    toggle.append(stress," "+copy.stressScreen);
    const controls=box("stress-fields");
    controls.classList.add("sequence-fields");
    controls.hidden=true;
    stress.onchange=()=>{controls.hidden=!stress.checked;};
    function range(id,name,max,value=max) {
      const el=field(controls,id,name,true);
      el.max=String(max);
      el.value=String(value);
      return el;
    }
    const noise=range("noise",copy.noisePct,100);
    const probe=range("dx",copy.probe+" ± mm",input.setup.probe_mm);
    const span=range("dl",copy.spanBias+" ± mm",input.setup.span_mm,0);
    const fixture=range("drift",copy.remount+" ± %",input.setup.remount_pct);
    const calculate=button("forecast",copy.supplement,()=>{
      if (!sensor.reportValidity() || !fee.reportValidity()) return;
      if (stress.checked && ![noise,probe,span,fixture].every(el=>el.reportValidity())) return;
      const bounds=stress.checked ? {reading_pct:noise.valueAsNumber,setup:{probe_mm:probe.valueAsNumber,
        span_mm:span.valueAsNumber,remount_pct:fixture.valueAsNumber}} : null;
      const upgrade=sensor.valueAsNumber ? {sensor_nm:sensor.valueAsNumber,fee:fee.valueAsNumber} : null;
      pending(async ()=>{
        const plan=await invoke("plan_study_supplement",{revision:log.revision,upgrade,stress:bounds});
        if (plan.revision!==log.revision || !identical(plan.stress ?? null,bounds) ||
          !Array.isArray(plan.ranked) || plan.ranked.some(c=>{
          const p=c.option;
          return !validSupplement(p,input,r.instrument,r.remaining) || !validStress(c,bounds,floor) ||
            (p.sensor_nm!==current && (p.sensor_nm!==upgrade?.sensor_nm || p.fee!==upgrade.fee)) ||
            (c.margin_gpa!==null && !Number.isFinite(c.margin_gpa)) ||
            typeof c.projected_pass!=="boolean" || (c.projected_pass && !(c.margin_gpa>0 && c.margin_gpa+1e-9>=floor));
        })) throw new Error();
        return ()=>render(plan);
      });
    });
    setup.append(calculate);
    const leave=button("cancel","‹ "+copy.back,()=>show(r));
    function clear() {
      body.replaceChildren(info,node("p",copy.quoteHint),toggle,controls,setup);
      actions.replaceChildren(leave);
      message.textContent="";
    }
    function render({ranked,original,stress:bounds}) {
      const qualifies=c=>bounds ? c.robust_pass : c.projected_pass;
      const groups=new Set();
      const leaders=ranked.filter(({option:p})=>{
        const key=[p.fit.span_mm===original?.span_mm,p.fit.probe_pct===original?.probe_pct,p.sensor_nm].join(":");
        if (groups.has(key)) return false;
        groups.add(key);
        return true;
      });
      const head=box("forecast-summary"), best=ranked[0];
      const passes=ranked.filter(qualifies).length;
      if (original) {
        const x=+(original.span_mm*original.probe_pct/100).toPrecision(8);
        line(head,copy.originalLayout,"L "+original.span_mm+" mm · x "+x+" mm · ±"+current+" nm");
      }
      line(head,copy.worstGap+" · E₀ = "+nominal(specimens[1])+" GPa",currentGap);
      if (bounds) {
        const b=bounds.setup;
        line(head,copy.noisePct,bounds.reading_pct+"% · x ±"+b.probe_mm+" mm · L ±"+b.span_mm+" mm · "+
          copy.remount+" ±"+b.remount_pct+"%");
      }
      line(head,(bounds ? copy.stressScreen+" · " : "")+copy.forecast,passes+" / "+ranked.length+" · ≥ "+floor+" GPa");
      if (best && qualifies(best)) {
        const p=best.option;
        line(head,copy.lowest,p.cost+" · "+copy.remaining+" "+r.remaining+" · "+copy.topUp+" +"+p.top_up);
      } else line(head,copy.lowest,bounds ? copy.noRobust : "—").dataset.assured="false";
      const table=node("table");
      table.id="sequence-comparison";
      table.dataset.stress=String(!!bounds);
      const row=table.createTHead().insertRow();
      const stats=bounds ? ["min ΔE (GPa)",copy.casesPassed] : ["ΔE (GPa)"];
      for (const name of ["L mm","x mm","± nm",...stats,copy.topUp]) row.append(node("th",name));
      const rows=table.createTBody();
      function list(all,page) {
        rows.replaceChildren();
        const options=all ? ranked : leaders;
        for (const c of options.slice(page*8,page*8+8)) {
          const p=c.option, a=p.fit, tr=rows.insertRow();
          const x=+(a.span_mm*a.probe_pct/100).toPrecision(8);
          const t=c.stress_test, gap=bounds ? t?.worst_margin_gpa : c.margin_gpa;
          const value=gap?.toFixed(4);
          const delta=value && Math.sign(+value-floor)!==Math.sign(gap-floor) ? gap : value;
          for (const v of [+a.span_mm.toPrecision(8),x,p.sensor_nm,delta ?? "—"])
            tr.append(node("td",v));
          if (bounds) {
            const cell=tr.insertCell();
            cell.textContent=t ? t.passed+" / "+t.cases : "—";
            if (t) cell.title=[copy.fitConflict+" "+t.fit_conflicts,copy.worstGap+" < "+floor+": "+t.below_target,
              copy.holdoutMiss+" "+t.holdout_conflicts].join("\n");
          }
          tr.dataset.pass=String(qualifies(c));
          const select=button("choose-"+ranked.indexOf(c),"+"+p.top_up,()=>show(r,null,p));
          select.disabled=!qualifies(c);
          select.setAttribute("aria-label",copy.supplement+" · L "+a.span_mm+" mm · x "+x+" mm · ±"+p.sensor_nm+" nm · +"+p.top_up);
          tr.insertCell().append(select);
        }
        actions.replaceChildren(leave,button("edit-quote",(bounds ? copy.stressScreen : copy.extraFee)+"…",clear));
        if (ranked.length>leaders.length) actions.append(button("all",all ? copy.byType : copy.allPoints,()=>list(!all,0)));
        if (options.length>8) {
          const prev=button("prev","‹",()=>list(true,page-1)), next=button("more","›",()=>list(true,page+1));
          prev.disabled=page===0;
          next.disabled=(page+1)*8>=options.length;
          actions.append(prev,node("bdi",page+1+" / "+Math.ceil(options.length/8)),next);
        }
      }
      body.replaceChildren(head,table);
      list(false,0);
      (table.querySelector("button:enabled") ?? leave).focus();
    }
    clear();
    calculate.focus();
  }

  function show(r,restart=null,supplement=null) {
    const {history} = r, next=supplement?.fit ?? restart ?? r.next;
    const lastExtra=r.supplements?.at(-1);
    const active=supplement ?? (lastExtra && history.length-lastExtra.first_step<=1 && !restart ? lastExtra.option : null);
    message.textContent = "";
    hint.textContent = origin+" · ±"+(active ?? r.instrument).sensor_nm/1000+" µm · "+copy.limitCost+" "+r.limit;
    if (opened) {
      const folder = node("bdi",opened.directory.split(/[\\/]/).pop());
      folder.title = opened.directory;
      hint.append(" · ",folder);
    }
    const summary = box("status"), decision = box("decision");
    line(summary,copy.spent+" / "+copy.remaining,r.spent+" / "+r.remaining);
    r.evidence.forEach((e,i) => {
      if (log?.baseline?.remount && specimens[i].target_nm===next.target_nm) return;
      const b = e.modulus_gpa;
      const text = b ? b.map(x=>x.toFixed(4)).join(" … ")+" GPa" : "…";
      const row = line(summary,"E · "+specimens[i].target_nm/1e6+" mm",text);
      if (e.passed) row.dataset.assured = "true";
    });
    const last = history.at(-1)?.reading;
    if (last) {
      line(summary,"#"+history.length+" · "+last.force_n+" N",last.probe_um+" / "+last.tip_um+" µm");
    }
    body.replaceChildren(summary,decision);
    actions.replaceChildren(exit);
    if (last) actions.append(button("history",copy.details,()=>ledger(r)));
    if (log?.baseline && !restart) {
      baselineForm(log,copy,decision,actions,recheck,()=>show(r,log.baseline.restart.first));
      return;
    }
    if (supplement) {
      line(summary,copy.supplement+" · "+copy.limitCost,r.limit+" + "+supplement.top_up+" = "+(r.limit+supplement.top_up));
      actions.replaceChildren(button("cancel","‹ "+copy.back,()=>show(r)));
    } else if (restart) {
      line(summary,copy.newBatch,copy.batch+" "+log.baseline.restart.batch);
      actions.replaceChildren(button("cancel","‹ "+copy.back,()=>show(r)));
    } else if (log?.checks.at(-1)?.after_step===history.length) {
      line(summary,copy.refCheck,copy.refOK).dataset.assured="true";
    }
    if (!restart && !supplement && r.batches?.length) {
      const b=r.batches.at(-1);
      line(summary,copy.commonE+" · "+b.target_nm/1e6+" mm",copy.batch+" "+b.batch+" · "+copy.details);
    }
    if (next) {
      const x = +(next.span_mm*next.probe_pct/100).toPrecision(10);
      line(decision,"#"+(history.length+1)+" · "+(next.level===3 ? copy.holdout : copy.training),
        next.target_nm/1e6+" mm · L = "+next.span_mm+" mm");
      const index = specimens.findIndex(s=>s.target_nm===next.target_nm);
      const gap = r.evidence[index].margin_gpa;
      if (!restart && Number.isFinite(gap)) {
        const floor = r.min_margin_gpa;
        const comparison = gap<floor ? " < " : gap>floor ? " > " : " = ";
        const rounded = +gap.toPrecision(5);
        const value = Math.sign(rounded-floor)===Math.sign(gap-floor) ? rounded : gap;
        const row = line(decision,copy.worstGap+" · E₀ = "+nominal(specimens[index])+" GPa",
          value+comparison+floor+" GPa");
        if (gap<floor || !gap) row.dataset.assured = "false";
      }
      line(decision,copy.fromClamp,"x = "+x+" mm + "+copy.endPoint);
      line(decision,copy.force,next.load_n+" N");
      const available=r.remaining+(supplement?.top_up ?? 0);
      line(decision,copy.remaining,available+" − "+next.cost+" = "+(available-next.cost));
      if (supplement) line(decision,copy.holdout,supplement.holdout_n+" N · "+(supplement.cost-next.cost));
      if (manual) {
        const fields = box("readings");
        fields.classList.add("sequence-fields");
        const force = field(fields,"force","F (N)");
        const probe = field(fields,"probe",copy.probe+" (µm)");
        const tip = field(fields,"tip",copy.endPoint+" (µm)");
        body.append(fields);
        const send=button(restart ? "begin" : "submit",copy.saveMounts,()=>{
          if ((confirm && !confirm.reportValidity()) || ![force,probe,tip].every(el=>el.reportValidity())) return;
          advance(r.instrument,r,{force_n:force.valueAsNumber,probe_um:probe.valueAsNumber,tip_um:tip.valueAsNumber},restart,supplement);
        });
        let confirm;
        if (restart || supplement) {
          const label=node("label");
          confirm=Object.assign(node("input"),{type:"checkbox",id:"baseline-new",required:true});
          send.disabled=true;
          confirm.onchange=()=>{send.disabled=!confirm.checked;};
          label.append(confirm," "+(supplement ? copy.confirmExtra+" +"+supplement.top_up : copy.confirmBatch));
          decision.append(label);
        }
        actions.append(send);
        force.focus();
      } else {
        if (!opened && !last) {
          actions.append(button("manual",copy.manualEntry+"…",()=>setup(r)),
            button("save",copy.saveMounts+"…",()=>create(r,null)));
        }
        const run = button("next",copy.takeNext,()=>advance(r.instrument,r));
        actions.append(run);
        run.focus();
      }
    } else {
      const reason = {complete:copy.meets+" · "+copy.holdoutOK,budget_stop:copy.overBudget,
        exhausted:copy.exhausted,check_fit:copy.fitConflict,check_holdout:copy.holdoutMiss};
      const status = line(decision,reason[r.state],r.shortfall ? "+"+r.shortfall : "");
      status.dataset.assured = String(r.state==="complete");
      if (r.state==="budget_stop" && last) {
        const gap=history.at(-1).evidence.margin_gpa;
        if (Number.isFinite(gap) && gap<r.min_margin_gpa)
          line(decision,copy.worstGap,+gap.toPrecision(5)+" < "+r.min_margin_gpa+" GPa").dataset.assured="false";
      }
      if (r.state==="complete") {
        line(decision,copy.worstGap,Math.min(...r.evidence.map(v=>v.margin_gpa)).toPrecision(5)+" GPa");
      }
      if (opened && manual && ["budget_stop","exhausted"].includes(r.state) && r.evidence[0].passed &&
          !r.evidence[1].passed && r.evidence[1].checked_spans>=2 && r.evidence[1].checked_spans<4) {
        actions.append(button("supplement",copy.supplement+"…",()=>compare(r)));
      }
      exit.focus();
    }
  }

  function ledger(r) {
    const previous = [...body.children], tools = [...actions.children];
    const list = box("ledger");
    if (manual) {
      list.append(node("p",copy.thickness+" (mm) · "+specimens.map(s=>s.target_nm/1e6+" → "+s.thickness_mm).join(" / ")+
        " · "+copy.forceError+" ±"+specimens[0].force_error_n+" N"));
    }
    const band=v=>v ? v.map(x=>x.toFixed(3)).join(" … ")+" µm/N" : "—";
    for (const b of r.batches ?? []) {
      const box=node("section");
      box.className="sequence-fixture";
      line(box,b.target_nm/1e6+" mm · "+copy.batch+" "+b.batch,
        copy.keptGroups+" "+b.included+" · "+copy.heldGroups+" "+b.excluded);
      line(box,copy.jointShift,band(b.translation_um_per_n));
      line(box,copy.jointRotation+" · "+b.reference_mm+" mm",band(b.rotation_tip_um_per_n));
      list.append(box);
    }
    for (const [i,{action:a,reading:u,spent}] of r.history.entries()) {
      const extra=r.supplements?.find(h=>h.first_step===i+1)?.option;
      if (extra) line(list,copy.supplement+" · ±"+extra.sensor_nm/1000+" µm",copy.limitCost+" +"+extra.top_up);
      const b=r.batches?.find(b=>b.target_nm===a.target_nm && b.first_step<=i+1 && i+1<b.first_step+b.included+b.excluded);
      if (b && b.first_step===i+1) list.append(node("strong",copy.batch+" "+b.batch));
      if (b && i+1===b.first_step+b.included) list.append(node("p",copy.heldGroups+" · "+b.excluded));
      const x = +(a.span_mm*a.probe_pct/100).toPrecision(10);
      line(list,"#"+(i+1)+" · "+a.target_nm/1e6+" mm · L "+a.span_mm+" · x "+x+" mm · "+u.force_n+" N",
        u.probe_um+" / "+u.tip_um+" µm · "+copy.spent+" "+spent);
      for (const c of log?.checks ?? []) {
        if (c.after_step!==i+1) continue;
        const record=node("details");
        record.append(node("summary",copy.refCheck+" · "+outcome(copy,c.verdict)+" · "+copy.spent+" "+c.spent));
        const {loaded,before_um,after_um}=c.baseline;
        if (loaded) {
          record.append(node("p",copy.probe+" / "+copy.endPoint+" (µm)"));
          for (const [name,pair] of [[copy.zeroBefore,before_um],[loaded.force_n+" N",[loaded.probe_um,loaded.tip_um]],
            [copy.zeroAfter,after_um],["Δ",c.residual_um]]) {
            record.append(node("p",name+" · "+pair.map(v=>+v.toFixed(6)).join(" / ")));
          }
        }
        list.append(record);
      }
    }
    body.replaceChildren(list);
    const close = button("return","‹ "+copy.sequence,()=>{
      body.replaceChildren(...previous);
      actions.replaceChildren(...tools);
      actions.querySelector("#sequence-history").focus();
    });
    actions.replaceChildren(close);
    close.focus();
  }
}
