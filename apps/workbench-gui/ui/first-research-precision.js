import { identical } from "./first-research-infill.js";
import { openResources } from "./first-research-resources.js";

function node(tag,text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function action(id,title,onclick) {
  return Object.assign(node("button",title),{type:"button",id:"precision-"+id,onclick});
}

function values(sensor,b) {
  return [sensor/1000,b.probe_mm,b.span_mm,b.remount_pct];
}

function valid(result,input,nominal) {
  if (!identical(result?.input,input) || result.nominal_gpa !== nominal) return false;
  const {examined,passed,unverified,frontier} = result;
  if (![examined,passed,unverified].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !examined || passed + unverified > examined || !Array.isArray(frontier) ||
      frontier.length > passed || (!frontier.length && passed)) return false;
  const initial = values(input.start_sensor_nm,input.budget);
  return frontier.every(({sensor_nm,budget,effort,margin_gpa,modulus_gpa}) => {
    if (!Number.isSafeInteger(sensor_nm) || sensor_nm <= 0 || !budget ||
        !values(sensor_nm,budget).every((v,i) => Number.isFinite(v) && v >= 0 && v <= initial[i]) ||
        !Number.isFinite(effort) || effort < 0 || !Number.isFinite(margin_gpa) || margin_gpa <= 0 ||
        margin_gpa + 1e-9 < input.min_margin_gpa || !Array.isArray(modulus_gpa) || modulus_gpa.length !== 2 ||
        !modulus_gpa.every(b => Array.isArray(b) && b.length === 2 && b.every(Number.isFinite) &&
          b[0] > 0 && b[1] >= b[0])) return false;
    const gaps = modulus_gpa.map(([lo,hi]) => Math.max(lo - nominal,nominal - hi));
    return Math.abs(Math.min(...gaps) - margin_gpa) < 1e-9;
  });
}

export function openPrecision({body,hint,actions,message,copy,invoke,checked,specimen,original,start,budget,back}) {
  const first = original.input;
  const single = specimen.textContent;
  const labels = [copy.sensor,copy.probe,copy.spanBias,copy.remount];
  const units = ["µm","mm","mm","%"];
  const initial = values(start,budget);
  const exit = action("back","‹ "+copy.setup,back);
  const run = action("run",copy.openMounts,calculate);
  const form = node("div"), fields = node("div"), top = node("label",copy.worstGap+" · |E − E₀| (GPa)");
  const floor = node("input");
  Object.assign(floor,{id:"precision-floor",type:"number",min:0,step:"any",required:true,value:0.2});
  top.append(floor);
  form.className = "process-optimum";
  fields.className = "process-fields joint-fields";
  const weights = labels.map((text,i) => {
    const label = node("label",text + " · ±" + initial[i] + " " + units[i]);
    const el = node("input");
    Object.assign(el,{type:"number",id:"precision-weight-"+i,step:"any",min:1e-6,max:1e6,required:true,value:1});
    label.append(el);
    fields.append(label);
    return el;
  });
  form.append(top,node("p",copy.weightHint),fields);
  form.oninput = () => { message.textContent = ""; };
  let partner;
  edit();

  function edit() {
    body.replaceChildren(form);
    if (!partner) specimen.textContent = single;
    hint.textContent = copy.precisionPlan + " · " + copy.simulated + (partner ? "" : " · " + copy.partnerHint);
    message.textContent = "";
    run.textContent = partner ? copy.precisionPlan : copy.openMounts;
    actions.replaceChildren(exit,run);
    floor.focus();
  }

  async function calculate() {
    const fields = [floor,...weights];
    const invalid = fields.find(el => !el.validity.valid);
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    const controls = [...fields,run];
    controls.forEach(el => { el.disabled = true; });
    message.textContent = "…";
    try {
      if (!partner) {
        // Open against the saved plan, not a tighter, unsaved sensor preview.
        const other = await invoke("open_study_joint",{observation:first.observation});
        if (!form.isConnected) return;
        message.textContent = "";
        if (other === null) return;
        if (!checked(other,{observation:first.observation,source:"simulation"}) ||
            other.input.target_nm === first.target_nm) throw new Error();
        partner = other.input;
      }
      const input = {specimens:[first,partner].sort((a,b) => a.target_nm-b.target_nm),
        budget,start_sensor_nm:start,min_margin_gpa:floor.valueAsNumber,weights:weights.map(w=>w.valueAsNumber)};
      const result = await invoke("plan_study_precision",{input});
      if (!form.isConnected) return;
      if (!valid(result,input,original.nominal_gpa)) throw new Error();
      message.textContent = "";
      results(result);
    } catch {
      if (!form.isConnected) return;
      partner = null;
      edit();
      message.textContent = copy.screenError;
    } finally {
      controls.forEach(el => { el.disabled = false; });
    }
  }

  function results(result, selected = 0) {
    const {input,nominal_gpa,frontier,passed,examined,unverified} = result;
    let i = selected;
    specimen.textContent = first.observation.material+" · "+input.specimens.map(r => r.target_nm/1e6).join(" / ")+" mm";
    const heading = copy.precisionPlan+" · "+copy.simulated+" · "+copy.meets+" "+passed+" / "+examined;
    hint.textContent = heading + (unverified ? " · "+copy.checkMount+" "+unverified : "");
    const change = action("edit",copy.edit,edit);
    const resources = action("resources",copy.resources,() => openResources({
      body,hint,actions,message,copy,invoke,input,setup:frontier[i]?.budget ?? input.budget,
      back:() => { message.textContent = ""; results(result,i); resourcesFocus(); },
    }));
    function resourcesFocus() { actions.querySelector("#precision-resources").focus(); }
    actions.replaceChildren(exit,change,resources);
    if (!frontier.length) {
      body.replaceChildren(node("p",unverified === examined ? copy.checkMount : copy.noPoints));
      change.focus();
      return;
    }
    const prev = action("prev","‹",() => show(i-1)), next = action("next","›",() => show(i+1));
    const pages = node("div"), index = node("bdi");
    pages.className = "joint-tabs";
    pages.append(prev,index,next);
    actions.append(pages);
    function show(n) {
      i = n;
      prev.disabled = !i;
      next.disabled = i === frontier.length-1;
      index.textContent = (i+1)+" / "+frontier.length;
      prev.setAttribute("aria-label",copy.frontier+" "+i);
      next.setAttribute("aria-label",copy.frontier+" "+(i+2));
      const item = frontier[i];
      const bounds = values(item.sensor_nm,item.budget);
      const box = node("section");
      box.className = "process-optimum";
      box.id = "precision-choice";
      box.setAttribute("aria-live","polite");
      const line = (name,value) => {
        const row = node("div");
        row.append(node("span",name),node("bdi",value));
        box.append(row);
        return row;
      };
      line(copy.frontier,copy.effort+" "+item.effort.toFixed(3));
      labels.forEach((label,k) => {
        const from = initial[k] === bounds[k] ? "" : "±" + initial[k] + " → ";
        line(label,from+"±"+(+bounds[k].toPrecision(10))+" "+units[k]);
      });
      item.modulus_gpa.forEach(([lo,hi],k) => {
        const target = input.specimens[k].target_nm / 1e6;
        line("E · "+target+" mm",lo.toFixed(4)+" … "+hi.toFixed(4)+" GPa");
      });
      const shown = item.margin_gpa.toFixed(4);
      const gap = +shown > 0 && +shown >= input.min_margin_gpa ? shown : item.margin_gpa;
      line(copy.worstGap+" · E₀ = "+nominal_gpa+" GPa",gap+" ≥ "+
        input.min_margin_gpa+" GPa").dataset.assured = "true";
      body.replaceChildren(box);
    }
    show(i);
    change.focus();
  }
}
