import { identical } from "./first-research-infill.js";
import { openPrecision } from "./first-research-precision.js";

function node(tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

const fits = ["nominal_compatible","ambiguous","fixture_required","both_required","modulus_required"];
function tableFor(result, report, budget, copy) {
  if (!identical(result?.input,report.input) || !identical(result.budget,budget) ||
      result.nominal_gpa !== report.nominal_gpa || result.baseline?.finding !== report.finding ||
      !identical(result.baseline.modulus_gpa,report.fit?.modulus_gpa ?? null)) throw new Error();
  const table = node("table");
  table.id = "joint-envelope";
  const header = table.createTHead().insertRow();
  for (const text of [copy.setup, "E (GPa)", "E₀ = " + result.nominal_gpa, copy.fixtureBias]) {
    const th = node("th",text);
    th.scope = "col";
    header.append(th);
  }
  const rows = table.createTBody();
  for (const [key,label] of [["baseline",copy.nominal],["probe",copy.probe],["span",copy.spanBias],
    ["remount",copy.remount],["combined",copy.combined]]) {
    const {modulus_gpa:band,finding} = result[key];
    const row = rows.insertRow(), th = node("th",label);
    row.dataset.case = key;
    th.scope = "row";
    row.append(th);
    if (!fits.includes(finding)) {
      const msg = {unresolved:copy.ambiguous,inconsistent_fit:copy.fitConflict,holdout_mismatch:copy.holdoutMiss};
      if (!Object.hasOwn(msg,finding)) throw new Error();
      const cell = row.insertCell();
      cell.colSpan = 3;
      cell.textContent = msg[finding];
      cell.dataset.conflict = "true";
      continue;
    }
    if (!Array.isArray(band) || band.length !== 2 || !band.every(Number.isFinite) ||
        !(band[0] > 0 && band[0] <= band[1])) throw new Error();
    const excluded = finding === "both_required" || finding === "modulus_required";
    const fixture = finding === "both_required" || finding === "fixture_required";
    const range = node("bdi",band.map(v => v.toFixed(3)).join(" … "));
    range.dir = "ltr";
    row.insertCell().append(range);
    row.insertCell().textContent = excluded ? copy.excluded : copy.notExcluded;
    row.insertCell().textContent = fixture ? copy.requiredEffect : copy.ambiguous;
  }
  return table;
}

export function openSetup({body,hint,actions,message,copy,origin,invoke,state,report,checked,specimen,back}) {
  const input = report.input;
  hint.textContent = origin + " · u ±" + input.observation.sensor_nm/1000 + " µm · " + copy.setupHint;
  const fields = node("div"), output = node("div");
  fields.className = "process-fields";
  const exit = node("button","‹ " + copy.joint), run = node("button",copy.setup);
  Object.assign(exit,{type:"button",id:"joint-return",onclick:back});
  Object.assign(run,{type:"button",id:"joint-assess"});
  const inverse = node("button",copy.precisionPlan);
  Object.assign(inverse,{type:"button",id:"joint-inverse"});
  inverse.onclick = () => {
    const description = hint.textContent, title = specimen.textContent;
    openPrecision({body,hint,actions,message,copy,invoke,checked,specimen,original:state.report,
      start:input.observation.sensor_nm,budget:state.setup,back:() => {
        body.replaceChildren(fields,output);
        hint.textContent = description;
        specimen.textContent = title;
        message.textContent = "";
        actions.replaceChildren(exit,run,inverse);
        inverse.focus();
      }});
  };
  const inputs = {};
  const defaults = state.setup ?? {probe_mm:0.1,span_mm:0.1,remount_pct:5};
  for (const [key,title,unit] of [["probe_mm",copy.probe,"mm"],["span_mm",copy.spanBias,"mm"],
    ["remount_pct",copy.remount,"%"]]) {
    const label = node("label",title+" ± ("+unit+")");
    const el = node("input");
    Object.assign(el,{id:"setup-"+key,type:"number",required:true,min:0,step:"any",value:defaults[key]});
    el.oninput = () => { inverse.remove(); output.replaceChildren(); message.textContent = ""; };
    inputs[key] = el;
    label.append(el);
    fields.append(label);
  }
  body.replaceChildren(fields,output);
  actions.replaceChildren(exit,run);
  message.textContent = "";
  run.onclick = async () => {
    const budget = {};
    for (const [key,el] of Object.entries(inputs)) {
      if (!el.validity.valid || (key === "remount_pct" && el.valueAsNumber >= 100)) {
        message.textContent = copy.checkReadings;
        el.focus();
        return;
      }
      budget[key] = el.valueAsNumber;
    }
    for (const el of [run,...Object.values(inputs)]) el.disabled = true;
    inverse.remove();
    output.replaceChildren();
    message.textContent = "…";
    try {
      const result = await invoke("study_joint_setup",{input,budget});
      if (!output.isConnected) return;
      output.replaceChildren(tableFor(result,report,budget,copy));
      state.setup = budget;
      if (input.source === "simulation" && input.observation.sensor_nm > 0) actions.append(inverse);
      message.textContent = "";
    } catch {
      if (output.isConnected) message.textContent = copy.checkReadings;
    } finally {
      for (const el of [run,...Object.values(inputs)]) el.disabled = false;
    }
  };
  inputs.probe_mm.focus();
}
