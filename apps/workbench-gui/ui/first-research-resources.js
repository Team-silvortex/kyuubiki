import { identical } from "./first-research-infill.js";
import { openSequence } from "./first-research-sequence.js";

function node(tag,text="") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function action(id,title,onclick) {
  return Object.assign(node("button",title),{id:"resource-"+id,type:"button",onclick});
}

function matches(result,input) {
  if (!identical(result?.input,input)) return false;
  const {examined,unverified,qualified,affordable,outcome,plans} = result;
  const {costs:c,specimens} = input;
  if (![examined,unverified,qualified,affordable].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !examined || qualified + unverified > examined || affordable > qualified ||
      !Array.isArray(plans) || plans.length !== qualified || !Array.isArray(result.instruments) ||
      result.instruments.length !== c.instruments.length) return false;
  if (outcome !== (affordable ? "affordable" : qualified ? "over_budget" : unverified ? "unverified" : "no_match")) return false;
  const first = specimens[0], f = first.observation.search.plan.loads_n;
  const schedules = [[f[0]],[first.second_n ?? f[1]],[f[0],first.second_n ?? f[1]]];
  const count = n => Number.isSafeInteger(n) && n > 0;
  if (!plans.every((p,i) => {
    if (!c.instruments.some(q => identical(q,p.instrument)) ||
        !schedules.some(s => identical(s,p.training_n)) || p.holdout_n !== f[2] ||
        !Array.isArray(p.stations) || p.stations.length < 2 ||
        !p.stations.every(({span_mm,probe_pct},k) => (!k || span_mm > p.stations[k-1].span_mm) &&
          first.spans.some(s => s.span_mm === span_mm && (probe_pct === null || probe_pct === s.probe_pct))) ||
        ![p.mounts,p.loads,p.readings].every(count) || !Number.isFinite(p.margin_gpa) ||
        p.margin_gpa <= 0 || p.margin_gpa + 1e-9 < input.min_margin_gpa ||
        (i && p.cost < plans[i-1].cost)) return false;
    const points = p.stations.reduce((n,s) => n+(s.probe_pct === null ? 1 : 2),0);
    const steps = p.training_n.length+1;
    const price = c.mount*p.mounts+c.load*p.loads+c.reading*p.readings;
    return p.mounts === p.stations.length*2*c.rounds && p.loads === p.mounts*steps &&
      p.readings === points*2*c.rounds*steps && p.cost === price+p.instrument.fee &&
      identical(p.costs_by_rounds,[1,2,3].map(n => p.instrument.fee+n*(price/c.rounds)));
  })) return false;
  return result.instruments.every((t,i) => identical(t.instrument,c.instruments[i]) &&
    t.qualified === plans.filter(p => p.instrument.sensor_nm===t.instrument.sensor_nm).length &&
    t.affordable === plans.filter(p => p.instrument.sensor_nm===t.instrument.sensor_nm && p.cost<=c.limit).length) &&
    plans.filter(p => p.cost<=c.limit).length === affordable;
}

export function openResources({body,hint,actions,message,copy,invoke,input,setup,back}) {
  const form = node("div"), rates = node("div"), goals = node("div"), offers = node("div"), errors = node("div");
  form.className = "process-optimum resource-form";
  rates.className = goals.className = errors.className = offers.className = "process-fields";
  const exit = action("back","‹ "+copy.precisionPlan,back);
  const run = action("run",copy.resources,() => solve(false));
  const sequence = action("sequence",copy.sequence,() => solve(true));
  const maximum = input.specimens[0].observation.sensor_nm;
  const fields = [];
  function field(parent,id,name,value,min=0,max=4294967295,step=1) {
    const label = node("label",name), el = node("input");
    Object.assign(el,{id:"resource-"+id,type:"number",min,max,step,value,required:true});
    fields.push(el);
    label.append(el);
    parent.append(label);
    return el;
  }
  const limit = field(goals,"limit",copy.limitCost,180);
  const rounds = field(goals,"rounds",copy.cycles,1,1,3);
  const floor = field(goals,"floor",copy.worstGap+" (GPa)",input.min_margin_gpa,0,Number.MAX_VALUE,"any");
  const mount = field(rates,"mount",copy.mountUnit,5);
  const load = field(rates,"load",copy.force,2);
  const reading = field(rates,"reading",copy.readingUnit,1);
  const sensors = [...new Set([100,200,400].map(n => Math.min(n,maximum)))];
  const bounds = sensors.map((nm,i) => field(errors,"sensor-"+i,"#"+(i+1)+" ± (µm)",nm/1000,0.001,maximum/1000,0.001));
  const quotes = sensors.map((_,i) => field(offers,"fee-"+i,"#"+(i+1),[80,40,10][i]));
  const description = copy.simulated+" · "+copy.probe+" ±"+setup.probe_mm+" mm · "+copy.spanBias+
    " ±"+setup.span_mm+" mm · "+copy.remount+" ±"+setup.remount_pct+"%";
  form.append(goals,node("p",copy.unitCosts),rates,node("p",copy.sensor),errors,
    node("p",copy.fee),offers,node("p",copy.resourceHint));
  form.oninput = () => { message.textContent = ""; };
  function edit() {
    hint.textContent = description;
    body.replaceChildren(form);
    actions.replaceChildren(exit,sequence,run);
    message.textContent = "";
    limit.focus();
  }
  edit();

  async function solve(sequential) {
    const invalid = fields.find(el => !el.validity.valid);
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    const nm = bounds.map(el => Math.round(el.valueAsNumber*1000));
    const bad = nm.findIndex((n,i) => n/1000 !== bounds[i].valueAsNumber || nm.indexOf(n)!==i);
    if (bad>=0) {
      const first = nm.indexOf(nm[bad]);
      message.textContent = first === bad ? copy.checkReadings : copy.sensor+" · #"+(first+1)+" ≠ #"+(bad+1);
      bounds[bad].focus();
      return;
    }
    const costs = {limit:limit.valueAsNumber,rounds:rounds.valueAsNumber,mount:mount.valueAsNumber,
      load:load.valueAsNumber,reading:reading.valueAsNumber,
      instruments:quotes.map((el,i) => ({sensor_nm:nm[i],fee:el.valueAsNumber}))};
    const request = {specimens:input.specimens,setup,min_margin_gpa:floor.valueAsNumber,costs};
    if (sequential) {
      if (costs.rounds !== 1) {
        message.textContent = copy.sequence+" · "+copy.cycles+" = 1 · "+copy.resourceHint;
        rounds.focus();
        return;
      }
      openSequence({body,hint,actions,message,copy,invoke,input:request,back:edit});
      return;
    }
    const controls = [...fields,run,sequence];
    controls.forEach(el => { el.disabled = true; });
    message.textContent = "…";
    try {
      const report = await invoke("plan_study_resources",{input:request});
      if (!form.isConnected) return;
      if (!matches(report,request)) throw new Error();
      message.textContent = "";
      display(report);
    } catch {
      if (form.isConnected) message.textContent = copy.screenError;
    } finally {
      controls.forEach(el => { el.disabled = false; });
    }
  }

  function display(report) {
    const {plans,examined,qualified,affordable,unverified,outcome} = report;
    const c = report.input.costs;
    const heading = node("section");
    heading.className = "process-optimum";
    heading.id = "resource-review";
    const verdict = {affordable:copy.within,over_budget:copy.overBudget,no_match:copy.noPoints,unverified:copy.checkMount};
    hint.textContent = copy.resources + " · " + copy.simulated + " · "+copy.meets+" "+qualified+" / "+examined+
      (unverified ? " · "+copy.checkMount+" "+unverified : "");
    const status = node("div");
    status.dataset.assured = String(outcome==="affordable");
    status.append(node("b",verdict[outcome]+(qualified ? " · "+affordable+" / "+qualified : "")));
    if (plans.length) status.append(node("bdi",copy.lowest+" "+plans[0].cost+" / "+c.limit+
      (outcome==="over_budget" ? " (+"+(plans[0].cost-c.limit)+")" : "")));
    const tiers = node("p",copy.within+" / "+copy.meets);
    for (const t of report.instruments) {
      tiers.append(" · ",node("bdi","±"+t.instrument.sensor_nm/1000+" µm: "+
        (t.qualified ? t.affordable+"/"+t.qualified : unverified ? copy.checkMount : copy.infeasible)));
    }
    heading.append(status,tiers);
    const adjust = action("edit",copy.edit,edit);
    body.replaceChildren(heading);
    actions.replaceChildren(exit,adjust);
    adjust.focus();
    if (!plans.length) return;
    const box = node("section"), pages = node("div"), index = node("bdi");
    box.className = "process-optimum";
    box.id = "resource-choice";
    box.setAttribute("aria-live","polite");
    body.append(box);
    let i = 0;
    const prev = action("prev","‹",()=>show(i-1)), next = action("next","›",()=>show(i+1));
    pages.className = "joint-tabs";
    pages.append(prev,index,next);
    actions.append(pages);
    function show(n) {
      i = n;
      const p = plans[i];
      prev.disabled = !i;
      next.disabled = i === plans.length-1;
      index.textContent = (i+1)+" / "+plans.length;
      prev.setAttribute("aria-label",copy.resources+" "+i);
      next.setAttribute("aria-label",copy.resources+" "+(i+2));
      box.replaceChildren();
      const line = (label,value) => {
        const row = node("div");
        row.append(node("span",label),node("bdi",value));
        box.append(row);
        return row;
      };
      const ok = p.cost<=c.limit;
      line((ok ? copy.within : copy.overBudget)+" · ±"+p.instrument.sensor_nm/1000+" µm",
        p.instrument.fee+" + "+p.mounts+"×"+c.mount+" + "+p.loads+"×"+c.load+" + "+p.readings+"×"+c.reading+" = "+p.cost)
        .dataset.assured=String(ok);
      line(copy.mountUnit+" / "+copy.force+" / "+copy.readingUnit,p.mounts+" / "+p.loads+" / "+p.readings);
      line(copy.training+" → "+copy.holdout,p.training_n.join(" + ")+" → "+p.holdout_n+" N");
      for (const s of p.stations) {
        const probe = +(s.span_mm*s.probe_pct/100).toPrecision(9);
        line("L = "+s.span_mm+" mm",copy.endPoint+(s.probe_pct===null ? "" : " + x = "+probe+" mm"));
      }
      line(copy.worstGap,p.margin_gpa.toPrecision(5)+" GPa");
      line(copy.cycles+" · 1 / 2 / 3",p.costs_by_rounds.join(" / "));
      box.append(node("p",copy.resourceHint));
    }
    show(0);
  }
}
