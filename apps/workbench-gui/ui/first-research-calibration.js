import { identical } from "./first-research-infill.js";
import { mountTools } from "./first-research-repeats.js";
import { openJoint } from "./first-research-joint.js";

function node(tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function checked(reply, input) {
  if (!identical(input, reply?.input)) return false;
  const {sample, observation: obs} = input;
  const positive = n => Number.isFinite(n) && n > 0;
  if (reply.original_gpa !== obs.search.plan.youngs_gpa[obs.material === "A" ? 0 : 1] ||
      !Array.isArray(reply.original_um) || reply.original_um.length !== 3 ||
      !reply.original_um.every(positive)) return false;
  const fit = reply.fit;
  if (fit === null) return true;
  const contains = (range, n) => Array.isArray(range) && range.length === 2 &&
    range.every(Number.isFinite) && range[0] <= n && n <= range[1];
  if (!positive(fit?.effective_gpa) || !positive(fit.predicted_um) || !Number.isFinite(fit.change_pct) ||
      !contains(fit.bounds_gpa, fit.effective_gpa) || !contains(fit.holdout_um, fit.predicted_um)) return false;
  const [lo, hi] = fit.holdout_um, u = sample.tips_um[2];
  const below = (a, b) => b - a > 16 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
  return fit.consistent === (!below(u, lo) && !below(hi, u));
}

function render(output, report, copy) {
  const fit = report.fit;
  if (!fit) {
    output.textContent = copy.fitConflict;
    return;
  }
  const summary = node("section");
  summary.className = "process-optimum";
  const line = (a, b) => {
    const el = node("div");
    el.append(node("bdi", a), node("bdi", b));
    summary.append(el);
    return el;
  };
  const interval = values => values.map(n => n.toFixed(3)).join(" … ");
  line("E · " + report.original_gpa + " → " + fit.effective_gpa.toFixed(3) + " GPa",
    (fit.change_pct > 0 ? "+" : "") + fit.change_pct.toFixed(2) + "%");
  line(copy.range + " · E", interval(fit.bounds_gpa) + " GPa");
  line("u₃ · " + report.original_um[2].toFixed(2) + " → " + fit.predicted_um.toFixed(2) + " µm",
    copy.range + " · " + interval(fit.holdout_um) + " µm");
  line(fit.consistent ? copy.holdoutOK : copy.holdoutMiss,
    "u₃ = " + report.input.sample.tips_um[2] + " µm").dataset.assured = String(fit.consistent);
  output.replaceChildren(summary);
}

export function openCalibration(root, observation, pair, drafts, copy, invoke, back) {
  const tools = node("div"), close = node("button", "‹ " + copy.observe);
  tools.className = "process-tools";
  close.id = "cal-back";
  close.type = "button";
  close.onclick = back;
  const target = node("select"), source = node("select");
  target.id = "cal-target";
  source.id = "cal-source";
  target.setAttribute("aria-label", copy.thickness);
  source.setAttribute("aria-label", copy.simulated + " / " + copy.manualEntry);
  for (const t of pair) target.add(new Option(observation.material + " · " + t / 1e6 + " mm", t));
  source.add(new Option(copy.simulated, "simulation"));
  source.add(new Option(copy.manualEntry, "manual"));
  tools.append(close, node("b", copy.calibrate), target, source);
  const bounds = node("div"), forces = node("div"), tips = node("div"), output = node("div");
  bounds.className = "process-fields cal-bounds";
  forces.className = tips.className = "process-fields";
  output.setAttribute("aria-live", "polite");
  const {plan, capability} = observation.search;
  const fields = [];
  let revision = 0;
  function field(parent, id, title, placeholder = "") {
    const label = node("label", title), el = node("input");
    Object.assign(el, {type:"number", id:"cal-" + id, required:true, min:0, step:"any", placeholder});
    el.oninput = update;
    label.append(el);
    parent.append(label);
    fields.push(el);
    return el;
  }
  const thickness = field(bounds, "thickness", copy.thickness + " (mm) · ±" + capability.error_nm / 1000 + " µm");
  const meter = field(bounds, "meter", copy.forceError + " ± (N)");
  const loads = plan.loads_n.map((f, i) => field(forces, "f" + i, "F" + (i + 1) + " (N)", f));
  const readings = loads.map((_, i) => field(tips, "u" + i, "u" + (i + 1) + " (µm)"));
  const hint = node("p", copy.fitHint + " · u ±" + observation.sensor_nm / 1000 + " µm");
  let editId = null;
  const mounts = mountTools(root, observation, pair, drafts, copy, invoke, {
    edit({id, sample}) {
      editId = id;
      target.value = String(sample.target_nm);
      const values = [sample.thickness_mm, sample.force_error_n, ...sample.loads_n, ...sample.tips_um];
      fields.forEach((el, i) => { el.value = values[i]; });
      update();
      thickness.focus();
    },
    next() {
      if (editId === null) drafts.delete(key());
      restore();
      thickness.focus();
    },
    refresh: update,
    error() { output.textContent = copy.screenError; },
  });
  const joint = node("button", copy.joint + " ›");
  joint.id = "cal-joint";
  joint.type = "button";
  joint.onclick = () => {
    const controls = [...root.children];
    ++revision;
    openJoint(root, observation, source.value, Number(target.value), drafts, copy, invoke, () => {
      root.replaceChildren(...controls);
      update();
      joint.focus();
    });
  };
  mounts.tools.append(joint);
  root.replaceChildren(tools, hint, bounds, forces, tips, output, mounts.tools);
  target.onchange = source.onchange = restore;
  restore();
  close.focus();

  function key() { return JSON.stringify([observation, source.value, target.value]); }
  function restore() {
    editId = null;
    const saved = drafts.get(key());
    fields.forEach((field, i) => { field.value = saved?.[i] ?? ""; });
    thickness.placeholder = Number(target.value) / 1e6;
    update();
  }
  async function update() {
    const id = ++revision;
    if (editId === null) drafts.set(key(), fields.map(el => el.value));
    output.replaceChildren();
    const target_nm = Number(target.value);
    const current = () => id === revision && output.isConnected && !root.hidden;
    const enableRecord = mounts.refresh(source.value, target_nm, editId, current);
    const radius = capability.process_nm + capability.error_nm;
    thickness.min = (target_nm - radius) / 1e6;
    thickness.max = (target_nm + radius) / 1e6;
    for (const el of fields) {
      const valid = el.validity.valid && (el === meter || el.valueAsNumber > (readings.includes(el)
        ? observation.sensor_nm / 1000 : 0));
      el.setAttribute("aria-invalid", String(!valid && el.value !== ""));
    }
    if (fields.some(el => el.getAttribute("aria-invalid") === "true")) {
      output.textContent = copy.checkReadings;
      return;
    }
    if (fields.some(el => !el.validity.valid)) return;
    const sample = {source: source.value, target_nm, thickness_mm: thickness.valueAsNumber,
      force_error_n: meter.valueAsNumber, loads_n: loads.map(el => el.valueAsNumber),
      tips_um: readings.map(el => el.valueAsNumber)};
    const input = {observation, sample};
    output.textContent = "…";
    try {
      const report = await invoke("study_calibration", {input});
      if (!current()) return;
      if (!checked(report, input)) {
        output.textContent = copy.screenError;
        return;
      }
      render(output, report, copy);
      enableRecord(sample);
    } catch {
      if (current()) output.textContent = copy.checkReadings;
    }
  }
}
