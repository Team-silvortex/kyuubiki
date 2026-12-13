import { identical } from "./first-research-infill.js";
import { openSetup } from "./first-research-setup.js";

function node(tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function action(id, title, run) {
  const b = node("button", title);
  Object.assign(b, {id: "joint-" + id, type: "button", onclick: run});
  return b;
}

const readings = ["loads_n", "probe_um", "tips_um"];
const blank = () => ({span_mm: "", probe_pct:50, loads_n: ["","",""], probe_um: ["","",""], tips_um: ["","",""]});

function checked(r, identity, expected) {
  const v = r?.input, fit = r?.fit;
  const band = x => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite) && x[0] <= x[1];
  if (!v || !Number.isFinite(v.thickness_mm) || v.thickness_mm <= 0 ||
      !Number.isFinite(v.force_error_n) || v.force_error_n < 0 ||
      !Object.entries(identity).every(([k,x]) => identical(x,v[k])) ||
      (expected && !identical(v,expected)) || !Array.isArray(v.spans) || v.spans.length < 2 || v.spans.length > 4 ||
      !v.spans.every(s => Number.isFinite(s?.span_mm) && Number.isInteger(s.probe_pct) &&
        s.probe_pct >= 10 && s.probe_pct <= 90 && readings.every(k =>
        Array.isArray(s[k]) && s[k].length === 3 && s[k].every(Number.isFinite))) ||
      r.reference_mm !== Math.max(...v.spans.map(s => s.span_mm)) || !Array.isArray(r.checks)) return false;
  const plan = v.observation.search.plan;
  if (r.nominal_gpa !== plan.youngs_gpa[v.observation.material === "A" ? 0 : 1]) return false;
  if (fit === null) return r.finding === "inconsistent_fit" && !r.checks.length;
  if (!band(fit?.translation_um_per_n) || !band(fit.rotation_tip_um_per_n) ||
      fit.translation_um_per_n[0] < 0 || fit.rotation_tip_um_per_n[0] < 0 ||
      (fit.modulus_gpa !== null && (!band(fit.modulus_gpa) || fit.modulus_gpa[0] <= 0))) return false;
  if (r.checks.length !== v.spans.length || !r.checks.every((c,i) => {
    const s = v.spans[i];
    const inside = (u,[a,b]) => u >= a - 1e-9 && u <= b + 1e-9;
    return c?.span_mm === s.span_mm && band(c.probe_um) && band(c.tip_um) && typeof c.consistent === "boolean" &&
      (!c.consistent || (inside(s.probe_um[2],c.probe_um) && inside(s.tips_um[2],c.tip_um)));
  })) return false;
  // Every span may pass separately without sharing a feasible parameter set.
  if (r.finding === "holdout_mismatch") return true;
  return r.checks.every(c => c.consistent) && (fit.modulus_gpa === null ? r.finding === "unresolved" :
    ["nominal_compatible","ambiguous","modulus_required","fixture_required","both_required"].includes(r.finding));
}

function render(body, report, copy) {
  const {fit, finding, checks, reference_mm, nominal_gpa} = report;
  const summary = node("section");
  summary.className = "process-optimum";
  const verdict = {
    inconsistent_fit: copy.fitConflict, holdout_mismatch: copy.holdoutMiss,
    nominal_compatible: copy.nominal_compatible, ambiguous: copy.ambiguous, unresolved: copy.ambiguous,
    modulus_required: copy.requiredEffect + " · E ≠ " + nominal_gpa + " GPa",
    fixture_required: copy.requiredEffect + " · " + copy.fixtureBias,
    both_required: copy.requiredEffect + " · " + copy.fixtureBias + " + E ≠ " + nominal_gpa + " GPa",
  };
  const line = node("div");
  line.append(node("b", verdict[finding]));
  if (!fit || finding === "holdout_mismatch") line.dataset.assured = "false";
  if (fit && finding !== "holdout_mismatch") line.append(node("span",copy.holdoutOK));
  summary.append(line);
  body.replaceChildren(summary);
  if (!fit) return;
  const range = band => band ? band.map(n => n.toFixed(3)).join(" … ") : copy.ambiguous;
  for (const [label, band, unit] of [
    [copy.modulus + " · E₀ = " + nominal_gpa + " GPa",fit.modulus_gpa,"GPa"], [copy.jointShift,fit.translation_um_per_n,"µm/N"],
    [copy.jointRotation + " · " + reference_mm + " mm",fit.rotation_tip_um_per_n,"µm/N"],
  ]) {
    const row = node("div");
    row.append(node("span",label),node("bdi",range(band) + " " + unit));
    summary.append(row);
  }
  const table = node("table");
  table.id = "joint-checks";
  table.dir = "ltr";
  const head = table.createTHead().insertRow();
  const middle = report.input.spans.every(s => s.probe_pct === 50);
  for (const label of ["L (mm)",(middle ? copy.midpoint : copy.probe) + " (µm)",copy.endPoint + " (µm)"]) {
    const th = node("th",label);
    th.scope = "col";
    head.append(th);
  }
  const rows = table.createTBody();
  for (const [i, c] of checks.entries()) {
    const s = report.input.spans[i], tr = rows.insertRow(), th = node("th",c.span_mm);
    th.scope = "row";
    th.append(node("small", c.consistent ? copy.holdoutOK : copy.holdoutMiss));
    tr.dataset.paired = String(c.consistent);
    tr.append(th);
    if (!middle) th.append(node("small","x = " + s.probe_pct + "%"));
    for (const [value,box] of [[s.probe_um[2],c.probe_um],[s.tips_um[2],c.tip_um]]) {
      const cell = tr.insertCell();
      cell.append(node("b", value),node("small",range(box)));
    }
  }
  body.append(table);
}

export function openJoint(root, observation, source, target_nm, drafts, copy, invoke, back) {
  const identity = {observation,source,target_nm}, key = "joint:" + JSON.stringify(identity);
  const state = drafts.get(key) ?? {data:{...identity,thickness_mm:"",force_error_n:"",spans:[blank(),blank()]},
    active:0,dirty:false,report:null};
  drafts.set(key,state);
  const tools = node("div"), actions = node("div"), body = node("div"), message = node("p");
  tools.className = actions.className = "process-tools";
  message.setAttribute("role","status");
  body.id = "joint-body";
  const close = action("back","‹ " + copy.calibrate,back);
  const load = action("open",copy.openMounts,() => run("open_study_joint"));
  const save = action("save",copy.saveMounts,() => run("save_study_joint"));
  const solve = action("solve",copy.joint,() => run("study_joint"));
  const edit = action("edit",copy.edit,() => { state.report = null; draw(); });
  const origin = source === "simulation" ? copy.simulated : copy.manualEntry;
  const sensor = observation.sensor_nm;
  const alternate = action("precision",copy.simulated,() => {
    const nm = Math.round(budget.valueAsNumber * 1000);
    if (!budget.validity.valid || nm / 1000 !== budget.valueAsNumber || nm >= sensor) {
      message.textContent = copy.checkReadings;
      budget.focus();
      return;
    }
    const input = {...state.data,observation:{...observation,sensor_nm:nm}};
    run("study_joint",input);
  });
  const budget = node("input"), compare = node("span","± ");
  Object.assign(budget,{type:"number",id:"joint-budget",min:0.001,step:0.001,max:(sensor-1)/1000,
    required:true,value:Math.max(1,Math.round(sensor/10))/1000});
  budget.setAttribute("aria-label",copy.sensor+" (µm)");
  compare.className = "joint-budget";
  compare.append(budget,node("span"," µm"),alternate);
  const reset = action("restore","‹ " + copy.reset + " · ±" + sensor/1000 + " µm",() => draw());
  const specimen = node("bdi",observation.material + " · " + target_nm/1e6 + " mm");
  tools.append(close,node("b",copy.joint),specimen);
  const hint = node("p");
  root.replaceChildren(tools,hint,body,actions,message);
  draw();
  close.focus();

  function draw(preview = null) {
    const {data,active,report} = state;
    tools.querySelector("#joint-setup")?.remove();
    message.textContent = "";
    load.disabled = state.dirty;
    hint.textContent = origin + " · u ±" + (preview ? preview.input.observation.sensor_nm/1000 : sensor/1000) + " µm · " + copy.jointHint;
    if (report) {
      render(body,preview ?? report,copy);
      const setup = action("setup",copy.setup,() => {
        setup.remove();
        openSetup({body,hint,actions,message,copy,origin,invoke,state,report:preview ?? report,checked,specimen,
          back:() => { draw(preview); tools.querySelector("#joint-setup").focus(); }});
      });
      tools.append(setup);
      if (preview) actions.replaceChildren(reset);
      else if (source === "simulation" && sensor > 1) actions.replaceChildren(edit,compare,save);
      else actions.replaceChildren(edit,save);
      return;
    }
    const fields = node("div"), tabs = node("div"), grid = node("div");
    fields.className = "process-fields joint-fields";
    grid.className = "process-fields";
    tabs.className = "joint-tabs";
    const span = data.spans[active];
    const field = (parent,id,label,obj,k,placeholder="") => {
      const el = node("input"), wrap = node("label",label);
      Object.assign(el,{type:"number",id:"joint-"+id,min:0,step:"any",required:true,value:obj[k],placeholder});
      el.oninput = () => {
        obj[k] = el.value === "" ? "" : el.valueAsNumber;
        state.dirty = load.disabled = true;
        message.textContent = "";
        if (id === "span") tabs.children[active].textContent = tabTitle(span,active);
      };
      wrap.append(el);
      parent.append(wrap);
    };
    const tabTitle = (s,i) => s.span_mm ? s.span_mm + " mm" : "L" + (i+1);
    data.spans.forEach((s,i) => {
      const tab = action("span-"+i,tabTitle(s,i),() => { state.active = i; draw(); });
      tab.setAttribute("aria-pressed",String(i === active));
      tabs.append(tab);
    });
    const add = action("add","+ L",() => { state.active = data.spans.push(blank())-1; draw(); });
    const remove = action("remove","− L",() => {
      data.spans.splice(active,1);
      state.active = Math.min(active,data.spans.length-1);
      state.dirty = true;
      draw();
    });
    add.disabled = data.spans.length >= 4;
    remove.disabled = data.spans.length <= 2;
    tabs.append(add,remove);
    field(fields,"thickness",copy.thickness + " (mm)",data,"thickness_mm",target_nm/1e6);
    field(fields,"meter",copy.forceError + " ± (N)",data,"force_error_n");
    field(fields,"span","L"+(active+1)+" (mm)",span,"span_mm");
    field(fields,"probe",copy.probe+" (% L)",span,"probe_pct");
    const labels = ["F (N)",copy.probe+" (µm)",copy.endPoint+" (µm)"];
    const nominal = observation.search.plan.loads_n.slice();
    if (data.second_n != null) nominal[1] = data.second_n;
    for (let i=0; i<3; i++) {
      readings.forEach((k,j) => field(grid,k+i,(i+1)+" · "+labels[j],span[k],i,
        j === 0 ? nominal[i] : ""));
    }
    body.replaceChildren(tabs,fields,grid);
    actions.replaceChildren(load,action("plan",copy.experiment,plan),solve);
  }

  async function plan() {
    const data = state.data;
    if (!Number.isFinite(data.force_error_n) || data.force_error_n < 0) {
      message.textContent = copy.forceError + " ± (N)";
      body.querySelector("#joint-meter").focus();
      return;
    }
    const input = {observation,force_error_n:data.force_error_n};
    const pending = node("p","…");
    body.replaceChildren(pending);
    const cancel = action("cancel","‹ "+copy.joint,() => draw());
    actions.replaceChildren(cancel);
    cancel.focus();
    try {
      const report = await invoke("plan_study_joint",{input});
      if (!pending.isConnected || root.hidden) return;
      const layout = report?.recommended;
      if (!identical(input,report?.input) || !Number.isSafeInteger(report.examined) || report.examined < 1 ||
          !Number.isSafeInteger(report.admissible) || report.admissible > report.examined ||
          report.admissible < 0 || (layout === null) !== (report.admissible === 0)) throw new Error();
      if (layout === null && report.admissible === 0) {
        pending.textContent = copy.infeasible;
        return;
      }
      const nominal = observation.search.plan;
      const {loads_n:f, spans_mm:l, probe_pct:p} = layout;
      if (![f,l,p].every(v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) ||
          !(0 < l[0] && l[0] < l[1] && l[1] < l[2] && l[2] === nominal.span_mm) ||
          !p.every(x => Number.isInteger(x) && x >= 20 && x <= 80) ||
          f[0] !== nominal.loads_n[0] || f[2] !== nominal.loads_n[2] ||
          !(nominal.loads_n[1] <= f[1] && f[1] < f[2]) ||
          !Number.isFinite(layout.error_um_per_n) || layout.error_um_per_n < 0) throw new Error();
      const box = node("section"), line = node("div");
      box.className = "process-optimum";
      line.append(node("b",copy.experiment + " · " + report.admissible + " / " + report.examined),
        node("bdi", "F (N) · " + f.map(v => +v.toPrecision(8)).join(" / ")));
      const error = node("div");
      const baseline = report.baseline?.error_um_per_n;
      error.append(node("span",copy.complianceError), node("bdi",
        (baseline == null ? "" : baseline.toFixed(3) + " → ") + layout.error_um_per_n.toFixed(3) + " µm/N"));
      box.append(line,error);
      const table = node("table");
      table.id = "joint-design";
      const header = table.createTHead().insertRow();
      for (const text of ["L · " + copy.endPoint + " (mm)",copy.probe + " (% L)",copy.fromClamp + " (mm)"]) {
        const th = node("th",text);
        th.scope = "col";
        header.append(th);
      }
      const rows = table.createTBody();
      l.forEach((span,i) => {
        const row = rows.insertRow();
        for (const v of [span,p[i],span*p[i]/100]) row.insertCell().textContent = +v.toPrecision(8);
      });
      const apply = action("apply",copy.applyPlan,() => {
        data.spans = l.map((span_mm,i) => ({...blank(),span_mm,probe_pct:p[i]}));
        data.second_n = f[1];
        state.active = 0;
        state.dirty = true;
        draw();
        body.querySelector("#joint-loads_n0").focus();
      });
      apply.disabled = data.spans.some(s => readings.some(k => s[k].some(x => x !== "")));
      if (apply.disabled) message.textContent = copy.blankOnly;
      body.replaceChildren(box,table);
      actions.append(apply);
    } catch {
      if (pending.isConnected) pending.textContent = copy.screenError;
    }
  }

  async function run(command, preview = null) {
    const opening = command === "open_study_joint", saving = command === "save_study_joint";
    if (!opening && !saving) {
      const incomplete = state.data.spans.findIndex(s => !(s.span_mm > 0) ||
        !Number.isInteger(s.probe_pct) || s.probe_pct < 10 || s.probe_pct > 90 ||
        readings.some(k => s[k].some(x => !(x > 0))));
      if (incomplete !== -1 || !state.data.thickness_mm || !Number.isFinite(state.data.force_error_n)) {
        if (incomplete !== -1) state.active = incomplete;
        draw();
        message.textContent = copy.checkReadings;
        return;
      }
    }
    const controls = [...root.querySelectorAll("button,input")].filter(el => !el.disabled);
    controls.forEach(el => { el.disabled = true; });
    const live = () => body.isConnected && !root.hidden;
    try {
      const result = await invoke(command,opening ? {observation} : {input:preview ?? state.data});
      if (!live() || result === null) return;
      if (saving) {
        state.dirty = false;
        message.textContent = result;
        return;
      }
      if (preview) {
        if (!checked(result,{...identity,observation:preview.observation},preview)) throw new Error();
        draw(result);
        reset.focus();
        return;
      }
      if (!checked(result,identity,opening ? null : state.data)) throw new Error();
      if (opening) {
        state.data = structuredClone(result.input);
        state.active = 0;
      }
      state.report = result;
      draw();
    } catch {
      if (live()) message.textContent = opening || saving ? copy.screenError : copy.checkReadings;
    } finally {
      controls.forEach(el => { el.disabled = false; });
    }
  }
}
