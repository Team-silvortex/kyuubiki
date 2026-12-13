import { bandIssue, changesLoadCase, checkedBands, describeBands, describeExtremes,
  fillBands, readBands, scenarioKey } from "./first-research-variation.js";
import { checkedSensitivity, sensitivityPanel } from "./first-research-sensitivity.js";
import { budgetPanel } from "./first-research-budget.js";
import { marginPanel } from "./first-research-margins.js";
import { manufacturingPanel } from "./first-research-manufacturing.js";
import { resumeSequence } from "./first-research-sequence.js";
import { checkedFrontier, rankedMass } from "./first-research-frontier.js";
import { checkedProposal, identical, noVariation } from "./first-research-infill.js";

const names = {
  span_mm: "span", width_mm: "width", min_mm: "min", max_mm: "max", step_mm: "step",
  youngs_gpa: ["ea", "eb"], density_kg_m3: ["ra", "rb"], loads_n: ["f1", "f2", "f3"],
  max_tip_mm: "tip", max_stress_mpa: "stress",
};
const positive = v => Number.isFinite(v) && v > 0;
const values = plan => Object.keys(names).flatMap(key => plan[key]);
const fmt = n => Number(n.toPrecision(6)).toString();

// Use integer micrometres like the SDK. Never round an off-grid endpoint into a solve.
function grid(p) {
  const bounds = [p.min_mm, p.max_mm, p.step_mm];
  const [lo, hi, step] = bounds.map(mm => Math.round(mm * 1000));
  if (bounds.some(mm => Math.round(mm * 1000) / 1000 !== mm) ||
      lo < 100 || hi > 100000 || hi <= lo || step < 1 || (hi - lo) % step || (hi - lo) / step >= 12) return [];
  return Array.from({ length: 1 + (hi - lo) / step }, (_, i) => (lo + i * step) / 1000);
}

const um = mm => Math.round(mm * 1000);

function physicalGrid(steps, tolerance, bands) {
  const delta = um(tolerance);
  return new Set(steps.flatMap(t => [um(t), scenarioKey(um(t) - delta, bands)]));
}

function workload(plan, steps, tolerance, adaptive, bands) {
  const base = physicalGrid(steps, tolerance, bands).size * 6;
  const extra = adaptive && steps.length ? Math.min(2, steps.length - 1) *
    Math.min(9, um(plan.step_mm) - 1) * (tolerance || changesLoadCase(bands) ? 12 : 6) : 0;
  return { base, maximum: base + extra };
}

function validTolerance(p, delta) {
  return Number.isFinite(delta) && delta >= 0 && um(delta) / 1000 === delta &&
    um(p.min_mm) - um(delta) >= 100 && um(p.max_mm) + um(delta) <= 100000;
}

// Check the native receipt against the original coarse rows, not just a row count.
function matchesBoundary(steps, rows, points) {
  if (!Array.isArray(points) || points.length > 18 || rows.length < steps.length * 2) return false;
  const expected = new Set();
  for (const material of [0, 1]) {
    let feasible = false;
    for (const [i, t] of steps.entries()) {
      const row = rows[i * 2 + material];
      const pass = !row.over_tip && !row.over_stress;
      if (!pass && feasible) return false;
      if (i && pass && !feasible) {
        const lo = Math.round(steps[i - 1] * 1000), width = Math.round(t * 1000) - lo;
        const parts = Math.min(10, width);
        for (let k = 1; k < parts; ++k) expected.add(lo + Math.floor(k * width / parts));
      }
      feasible = pass;
    }
  }
  return points.length === expected.size && [...expected].sort((a, b) => a - b).every((v, i) => v === points[i]);
}

function accepted(report, submitted, agent, adaptive, tolerance, variation, proposal) {
  const s = report?.summary, p = s?.plan;
  const delta = s?.tolerance_mm ?? 0;
  const bands = s?.variation;
  if (report?.state !== "complete" || report.error || !report.directory || !s?.agent_id || !p ||
      !Array.isArray(s.candidates) || !Array.isArray(s.run_sha256) ||
      !validTolerance(p, delta) || (submitted && delta !== tolerance) ||
      !checkedBands(bands, submitted ? variation : undefined) ||
      !values(p).every(positive) || p.loads_n?.length !== 3 || p.density_kg_m3?.length !== 2 ||
      p.youngs_gpa?.length !== 2 || (submitted && (agent !== s.agent_id ||
        values(p).some((v, i) => v !== values(submitted)[i])))) return false;
  let steps = grid(p);
  const refined = s.refinement_um !== undefined;
  if (submitted && (adaptive !== refined || !identical(proposal, s.infill ?? null))) return false;
  if (s.infill) {
    const input = s.infill.input;
    if (refined || !steps.length || !input || !s.infill.solves ||
        !checkedProposal(s.infill, {...input, plan: p, tolerance_mm: delta, variation: bands ?? noVariation})) return false;
    steps = s.infill.points_um.map(t => t / 1000);
  }
  if (refined) {
    if (!steps.length || !matchesBoundary(steps, s.candidates, s.refinement_um)) return false;
    steps.push(...s.refinement_um.map(t => t / 1000));
  }
  if (bandIssue(p, bands, delta)) return false;
  const physical = physicalGrid(steps, delta, bands);
  if (!steps.length || s.run_sha256.length !== physical.size ||
      !s.run_sha256.every(v => /^[a-f0-9]{64}$/.test(v)) ||
      report.completed !== physical.size * 6 || s.candidates.length !== steps.length * 2) return false;
  // A repeated thickness only shares a run when the load and stiffness also match.
  const ids = new Map(), readings = new Map();
  function matches(t, id, material, tip, stress) {
    if (!physical.has(t) || !/^beam-\d{1,39}$/.test(id) || (ids.has(t) && ids.get(t) !== id)) return false;
    ids.set(t, id);
    const key = t + material;
    const reading = readings.get(key);
    if (reading) return reading.tip === tip && reading.stress === stress;
    readings.set(key, { tip, stress });
    return true;
  }
  for (const [i, row] of s.candidates.entries()) {
    const e = row.envelope, t = um(row.thickness_mm);
    const mass = (thickness, scale = 1) => p.span_mm * p.width_mm * (thickness / 1000) * 1e-6 *
      (p.density_kg_m3[i % 2] * scale);
    if (row.material !== "AB"[i % 2] || row.thickness_mm !== steps[Math.floor(i / 2)] ||
        (row.over_mass ?? false) !== (rankedMass(row) > (s.infill?.input.max_mass_g ?? Infinity)) ||
        Boolean(e) !== Boolean(delta || bands) || Math.abs(mass(t) - row.mass_g) > 1e-12 * row.mass_g ||
        ![row.mass_g, row.peak_tip_mm, row.peak_stress_mpa].every(positive) ||
        row.over_tip !== (row.peak_tip_mm > p.max_tip_mm) ||
        row.over_stress !== (row.peak_stress_mpa > p.max_stress_mpa)) return false;
    if (e && (e.lower_mm !== (t - um(delta)) / 1000 ||
        ![e.nominal_tip_mm, e.nominal_stress_mpa, e.max_mass_g].every(positive) ||
        Math.abs(mass(t + um(delta), 1 + (bands?.density_pct[i % 2] ?? 0) / 100) - e.max_mass_g) > 1e-12 * e.max_mass_g ||
        e.nominal_tip_mm > row.peak_tip_mm || e.nominal_stress_mpa > row.peak_stress_mpa ||
        !matches(scenarioKey(t - um(delta), bands), e.lower_run_id, row.material, row.peak_tip_mm, row.peak_stress_mpa))) return false;
    if (!matches(t, row.run_id, row.material, e?.nominal_tip_mm ?? row.peak_tip_mm,
      e?.nominal_stress_mpa ?? row.peak_stress_mpa)) return false;
  }
  const best = Math.min(...s.candidates.filter(meets).map(rankedMass));
  return checkedFrontier(s.candidates, report.nondominated) &&
    checkedSensitivity(s, report.sensitivity) && new Set(ids.values()).size === physical.size &&
    s.candidates.every(r => r.lightest ===
    (meets(r) && rankedMass(r) - best <= 8 * Number.EPSILON * best));
}

const meets = r => !r.over_tip && !r.over_stress && !r.over_mass;

// Keep the nearest rejected point, first accepted point and original coarse
// choice for each material. A material with no feasible point still shows its limit.
function resultViews(body, summary, copy, {overview, legend, panel, budget, margin, manufacturing, select}) {
  const refined = Boolean(summary.refinement_um?.length);
  const coarseCount = grid(summary.plan).length * 2;
  const focus = new Set();
  const rows = [...body.rows];
  for (const material of ["A", "B"]) {
    const entries = summary.candidates.filter(c => c.material === material).sort((a, b) => a.thickness_mm - b.thickness_mm);
    const first = entries.findIndex(meets);
    if (first !== 0) focus.add(first < 0 ? entries.at(-1) : entries[first - 1]);
    if (first >= 0) focus.add(entries[first]);
    const original = summary.candidates.slice(0, coarseCount).find(c => c.material === material && meets(c));
    if (original) focus.add(original);
  }
  const controls = node("div");
  controls.className = "sweep-filter";
  const boundary = node("button", copy.boundary), all = node("button", copy.allPoints);
  const sorted = summary.candidates.map((c, i) => ({ c, row: rows[i], i }))
    .sort((a, b) => a.c.thickness_mm - b.c.thickness_mm);
  body.replaceChildren(...sorted.map(entry => entry.row));
  select.dir = "ltr";
  select.setAttribute("aria-label", copy.allPoints);
  for (const {c, i} of sorted) {
    select.add(new Option(c.material + " · " + c.thickness_mm + " mm", String(i)));
  }
  const best = summary.candidates.findIndex(c => c.lightest);
  if (best >= 0) select.value = String(best);
  const effects = node("button", copy.sensitivity);
  const inverse = node("button", copy.budget);
  const frontier = node("button", copy.frontier);
  const reserve = node("button", copy.margins);
  const process = node("button", copy.manufacturing);
  const buttons = [...(refined ? [boundary] : []), all, ...(panel ? [effects] : []),
    inverse, frontier, ...(margin ? [reserve, process] : [])];
  function show(active) {
    for (const button of buttons) button.setAttribute("aria-pressed", String(button === active));
    const detail = active !== boundary && active !== all;
    overview.hidden = body.closest("table").hidden = detail;
    if (legend) legend.hidden = detail;
    if (panel) panel.root.hidden = active !== effects;
    budget.root.hidden = active !== inverse && active !== frontier;
    if (margin) margin.root.hidden = active !== reserve;
    manufacturing.root.hidden = active !== process;
    if (active === process) {
      manufacturing.update();
    } else if (active === reserve) {
      margin.update();
    } else if (active === frontier) {
      budget.compare(index => {
        select.value = String(index);
        show(inverse);
        select.focus();
      });
    } else if (detail) {
      const view = active === effects ? panel : budget;
      view.bar.prepend(select);
      select.onchange = view.update;
      view.update();
    }
    for (const {c, row} of sorted) row.hidden = active === boundary && !focus.has(c);
  }
  for (const button of buttons) {
    button.type = "button";
    button.onclick = () => show(button);
    controls.append(button);
  }
  show(buttons[0]);
  return controls;
}

function node(tag, label) {
  const el = document.createElement(tag);
  if (label) el.textContent = label;
  return el;
}

function renderSummary(root, {summary, sensitivity, nondominated, margins}, copy, invoke, runInfill) {
  const p = summary.plan;
  const delta = summary.tolerance_mm;
  const bands = summary.variation;
  const info = node("div");
  info.dir = "ltr";
  info.append(node("p", "L " + p.span_mm + " × b " + p.width_mm + " mm · F ↓ " + p.loads_n.join(" / ") + " N"),
    node("p", ["A", "B"].map((name, i) => name + " " + p.youngs_gpa[i] + " GPa · " +
      p.density_kg_m3[i] + " kg/m³").join("   /   ")),
    node("p", "|uᵧ| ≤ " + p.max_tip_mm + " mm · σ ≤ " + p.max_stress_mpa + " MPa" +
      (summary.infill?.input.max_mass_g ? " · m ≤ " + summary.infill.input.max_mass_g + " g" : "")));
  if (bands) {
    info.append(node("p", describeBands(bands)), node("p", describeExtremes(p, bands)));
  }
  if (delta || bands) info.append(node("p", (delta ? copy.tolerance + " ±" + delta + " mm · " : "") +
    (bands ? copy.boundCase : copy.envelope)));
  const table = node("table");
  table.dir = "ltr";
  table.setAttribute("aria-label", copy.sweep);
  const head = table.createTHead().insertRow();
  for (const name of ["t (mm)", "A/B", "max |uᵧ| (mm)", "σₘₐₓ (MPa)", "m (g)", copy.screen]) {
    const th = node("th", name);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  const best = [], entries = node("details");
  const records = new Map();
  entries.append(node("summary", copy.details + " · " + summary.agent_id));
  for (const item of summary.candidates) {
    const row = body.insertRow();
    const reason = [item.over_tip && "|uᵧ|↑", item.over_stress && "σ↑", item.over_mass && "m↑"].filter(Boolean).join(" ");
    row.dataset.sweepResult = reason ? "over" : item.lightest ? "best" : "ok";
    const e = item.envelope;
    for (const v of [item.thickness_mm, item.material, fmt(e?.nominal_tip_mm ?? item.peak_tip_mm),
      fmt(e?.nominal_stress_mpa ?? item.peak_stress_mpa), fmt(item.mass_g),
      reason || (item.lightest ? copy.lightest : copy.meets)]) row.insertCell().textContent = v;
    if (item.lightest) best.push(item.material + " · " + item.thickness_mm + " mm · " +
      (delta || bands ? "mₘₐₓ " : "") + fmt(rankedMass(item)) + " g");
    records.set(item.run_id, item.thickness_mm + " mm");
    if (e) {
      records.set(e.lower_run_id, e.lower_mm + " mm" + (changesLoadCase(bands) ? " · Eₘᵢₙ / Fₘₐₓ" : ""));
      for (const [col, label, over] of [[0, (delta ? "↓ " : "") + e.lower_mm], [2, fmt(item.peak_tip_mm), item.over_tip],
        [3, fmt(item.peak_stress_mpa), item.over_stress], [4, fmt(e.max_mass_g), item.over_mass]]) {
        const cell = row.cells[col], worst = node("span", label);
        if (over) worst.className = "sweep-over";
        cell.replaceChildren(node("small", cell.textContent), worst);
      }
    }
  }
  for (const [i, [id, t]] of [...records].entries()) {
    entries.append(node("p", t + " · Kyuubiki-beam-" +
      String(i + 1).padStart(2, "0") + " · " + id));
  }
  const overview = node("div");
  overview.className = "sweep-overview";
  overview.append(info);
  if (best.length) overview.append(node("strong", copy.lightest + ": " + best.join(" / ")));
  const select = node("select");
  const panel = sensitivity?.length ? sensitivityPanel(summary, sensitivity, copy, select) : null;
  const budget = budgetPanel(summary, copy, select, invoke, nondominated, runInfill);
  const margin = margins == null ? null : marginPanel(summary, margins, copy);
  const manufacturing = manufacturingPanel(summary, copy, invoke);
  let legend;
  if (delta || bands) {
    legend = node("div");
    legend.className = "sweep-legend";
    legend.append(node("span", "1 · " + copy.nominal), node("span", "2 · " +
      (delta ? "↓ tₘᵢₙ · " : "") + "|uᵧ|ₘₐₓ · σₘₐₓ · mₘₐₓ"));
  }
  root.replaceChildren();
  root.append(resultViews(body, summary, copy, {overview, legend, panel, budget, margin, manufacturing, select}));
  root.append(overview);
  if (legend) root.append(legend);
  root.append(table);
  if (panel) root.append(panel.root);
  root.append(budget.root);
  if (margin) root.append(margin.root, manufacturing.root);
  root.append(entries);
}

export function bindStudySweep(dialog, invoke, getAgent, retry) {
  const find = id => dialog.querySelector("#sweep-" + id);
  const toggle = dialog.querySelector("#study-sweep"), close = dialog.querySelector("#study-close");
  const view = find("view"), fields = find("plan"), action = find("action"), open = find("open");
  const result = find("result"), status = find("status"), progress = find("progress");
  const resume = find("resume");
  const adaptive = find("adaptive"), tolerance = find("tolerance");
  let knownTotal = null;
  let original = null;
  let copy, checking, report, requestId, error = "", count = 0, revision = 0, phase = "edit";
  const busy = () => phase === "running" || phase === "stopping";
  const value = id => find(id).valueAsNumber;
  const read = () => Object.fromEntries(Object.entries(names).map(([key, id]) =>
    [key, Array.isArray(id) ? id.map(value) : value(id)]));
  function fill(p) {
    Object.values(names).flat().forEach((id, i) => { find(id).value = String(values(p)[i]); });
  }
  function issue(p, steps, delta, bands) {
    for (const input of fields.querySelectorAll('input[type="number"]')) {
      if (input === tolerance || input.closest("#sweep-variation")) continue;
      if (!input.validity.valid || !positive(input.valueAsNumber)) {
        return input.min === "0" ? copy.positive : copy.range + ": " + input.min + " … " + input.max;
      }
    }
    if (!steps.length) return copy.grid;
    if (!tolerance.validity.valid || !validTolerance(p, delta)) {
      return copy.tolerance + ": 0 … " + Math.min(um(p.min_mm) - 100, 100000 - um(p.max_mm)) / 1000 + " mm · " + copy.step + " 0.001 mm";
    }
    if (p.youngs_gpa[0] === p.youngs_gpa[1]) return "Eₐ ≠ Eᵦ";
    const [lo, mid, hi] = p.loads_n;
    if (!(lo < mid && mid < hi)) return "F₁ < F₂ < F₃";
    const problem = bandIssue(p, bands, delta);
    if (problem) return copy.variation + ": " + problem;
    if (p.span_mm < 10 * ((um(p.max_mm) + um(delta)) / 1000)) return "L ≥ 10 tₘₐₓ";
    const span = p.span_mm / 1000;
    const tip = 4 * hi * span ** 3 / (Math.min(...p.youngs_gpa) * 1e9 * (p.width_mm / 1000) *
      ((um(p.min_mm) - um(delta)) / 1e6) ** 3);
    return tip > span * 0.05 ? copy.limit + " · |uᵧ| ≤ 5% L" : "";
  }

  function render(savedNodes) {
    toggle.textContent = view.hidden ? copy.sweep : "‹ " + copy.back;
    if (view.hidden) return;
    const logging = phase==="log";
    resume.textContent = copy.sequence+" · "+copy.openMounts;
    resume.hidden = phase!=="edit" && phase!=="opening";
    resume.disabled = phase==="opening";
    open.hidden = action.hidden = logging;
    if (logging) {
      fields.hidden = true;
      result.hidden = false;
      status.textContent = "";
      find("error").hidden = true;
      return;
    }
    const plan = read(), steps = grid(plan), delta = tolerance.valueAsNumber;
    const bands = readBands(find);
    const {base, maximum} = workload(plan, steps, delta, adaptive.checked, bands);
    const total = knownTotal ?? maximum;
    const problem = issue(plan, steps, delta, bands);
    find("bands").textContent = bands && !problem ? describeBands(bands) : "";
    find("scope").textContent = bands ? copy.boundCase : delta ? copy.envelope : copy.sweepScope;
    const done = phase === "complete", locked = busy() || phase === "opening";
    view.dataset.phase = phase;
    close.disabled = toggle.disabled = busy();
    fields.disabled = open.disabled = locked;
    fields.hidden = !["edit", "opening"].includes(phase);
    result.hidden = !done;
    if (done && Array.isArray(savedNodes)) result.replaceChildren(...savedNodes);
    else if (done) renderSummary(result, report, copy, invoke,
      getAgent() === report.summary.agent_id ? proposal => submit(false, proposal) : null);
    else result.replaceChildren();
    progress.hidden = !busy();
    progress.max = total || 1;
    progress.value = count;
    const expected = maximum > base && knownTotal === null ? base + "–" + total : total;
    const amount = copy.solves + ": " + (phase === "edit" ? expected : count + " / " + expected);
    const ok = report?.summary?.candidates.filter(meets).length;
    const supplement = original || report?.summary?.infill;
    const added = !supplement && adaptive.checked && (done || count > base) ? " · " + copy.extraSolves + ": " + (count - base) : "";
    status.textContent = done || busy() ? (supplement ? copy.infill + " · " : "") + amount + added :
      phase === "opening" ? "…" : phase === "stopped" ? copy.stopped + " · " + amount :
      phase === "failed" ? copy.failed : checking ? "…" : !getAgent() ? copy.unavailable :
      problem || amount + " · " + getAgent();
    if (done) status.append(node("span", " · " + copy.meets + ": " + ok + " / " + report.summary.candidates.length));
    find("error").hidden = !error;
    find("error").querySelector("code").textContent = error;
    find("path").textContent = report?.directory || "";
    action.disabled = phase === "opening" || phase === "stopping" || (busy() && count === total) ||
      (phase === "edit" && (checking || (Boolean(getAgent()) && Boolean(problem))));
    action.textContent = busy() ? copy.stop : original ? "‹ " + copy.frontier : ["complete", "failed", "stopped"].includes(phase) ?
      copy.edit : !getAgent() ? copy.retry : copy.run;
  }

  function reset() {
    ++revision;
    original = null;
    phase = "edit";
    knownTotal = null;
    count = 0;
    error = "";
    report = null;
    find("error").open = false;
  }

  function setOpen(show) {
    reset();
    view.hidden = action.hidden = !show;
    dialog.toggleAttribute("data-sweeping", show);
    dialog.setAttribute("aria-labelledby", show ? "sweep-title" : "study-title");
    dialog.setAttribute("aria-describedby", show ? "sweep-status" : "study-description");
    render();
    dialog.scrollTop = 0;
  }

  function restore(previous) {
    ({ phase, report, count, error, knownTotal, original } = previous);
    if (report?.summary) loadSettings(report.summary);
    render(previous.nodes);
    dialog.scrollTop = previous.scrollTop;
  }

  function loadSettings(summary) {
    adaptive.checked = Array.isArray(summary.refinement_um);
    tolerance.value = String(summary.tolerance_mm ?? 0);
    fillBands(find, summary.variation);
    fill(summary.plan);
  }

  async function submit(reopening, proposal = null) {
    if (busy() || phase === "opening") return;
    const previous = { phase, report, count, error, knownTotal, original,
      nodes: [...result.childNodes], scrollTop: dialog.scrollTop };
    const plan = proposal?.input.plan ?? read(), agent = getAgent(), refine = !proposal && adaptive.checked;
    const delta = tolerance.valueAsNumber;
    const variation = readBands(find);
    const {base, maximum} = proposal ? {base: proposal.solves, maximum: proposal.solves} :
      workload(plan, grid(plan), delta, refine, variation);
    if (!reopening && (!agent || issue(plan, grid(plan), delta, variation))) return;
    if (proposal && (phase !== "complete" || agent !== report.summary.agent_id || report.summary.infill)) return;
    const ticket = ++revision;
    original = proposal ? previous : null;
    phase = reopening ? "opening" : "running";
    knownTotal = proposal?.solves ?? null;
    count = 0;
    report = null;
    error = "";
    render();
    try {
      let reply;
      if (reopening) reply = await invoke("open_study_sweep");
      else {
        requestId = crypto.getRandomValues(new Uint32Array(1))[0];
        const channel = new window.__TAURI__.core.Channel();
        channel.onmessage = message => {
          const [n, total] = Array.isArray(message) ? message : [message, null];
          if (ticket === revision && busy() && Number.isInteger(n) && n > count && n <= maximum) {
            if (Number.isInteger(total) && total >= Math.max(base, n) && total <= maximum && total % 6 === 0) {
              knownTotal = total;
            }
            count = n;
            render();
          }
        };
        const search = proposal ? {infill: proposal} : {plan, adaptive: refine, tolerance_mm: delta};
        reply = await invoke("run_study_sweep", { agent, search, variation: proposal ? null : variation,
          id: requestId, progress: channel });
      }
      if (ticket !== revision) return;
      if (reply === null) {
        return restore(previous);
      } else if (accepted(reply, reopening ? null : plan, agent, refine, delta, variation, proposal)) {
        report = reply;
        knownTotal = count = report.completed;
        loadSettings(report.summary);
        phase = "complete";
      } else if (!reopening && ["stopped", "failed"].includes(reply.state) && !reply.summary &&
          Number.isInteger(reply.completed) && reply.completed >= 0 &&
          reply.completed <= maximum) {
        report = reply;
        count = reply.completed;
        phase = reply.state;
        error = String(reply.error || "");
      } else throw new Error(copy.screenError);
    } catch (err) {
      if (ticket !== revision) return;
      phase = "failed";
      error = String(err);
    }
    render();
    dialog.scrollTop = 0;
  }

  fields.addEventListener("input", render);
  toggle.addEventListener("click", () => { if (!busy()) setOpen(view.hidden); });
  dialog.addEventListener("close", () => { if (!view.hidden) setOpen(false); });
  open.addEventListener("click", () => submit(true));
  resume.addEventListener("click",async () => {
    if (phase!=="edit") return;
    const attempt = ++revision;
    phase = "opening";
    error = "";
    render();
    try {
      const opened = await invoke("open_study_log");
      if (attempt!==revision) return;
      if (opened) {
        phase = "log";
        render();
        resumeSequence(result,opened,copy,invoke,()=>{
          reset();
          render();
          resume.focus();
        });
        return;
      }
    } catch {
      if (attempt!==revision) return;
      error = copy.sequence+" · "+copy.failed;
    }
    phase = "edit";
    render();
    if (error) status.textContent = error;
    resume.focus();
  });
  action.addEventListener("click", async () => {
    if (phase === "edit") return getAgent() ? submit(false) : retry();
    if (phase === "running") {
      const ticket = revision;
      phase = "stopping";
      render();
      try {
        if (await invoke("stop_study", { id: requestId })) return;
      } catch { /* The terminal report takes precedence. */ }
      if (ticket === revision && phase === "stopping") {
        phase = "running";
        render();
      }
    } else if (!busy() && phase !== "opening") {
      if (original) return restore(original);
      reset();
      render();
      find("min").focus();
    }
  });
  return { busy, refresh(next, locked, probing) {
    copy = next;
    checking = probing;
    toggle.disabled = locked;
    render();
  } };
}
