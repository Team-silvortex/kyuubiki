import { identical } from "./first-research-infill.js";
import { optimizeManufacturing } from "./first-research-optimization.js";
import { openObservation } from "./first-research-observation.js";

const mm = nm => (nm / 1e6).toFixed(nm % 1000 === 0 ? 3 : 6);

function node(tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

// Bind a late reply to the exact setpoints, not just to a count or to a
// nominal thickness (materials can share the same thickness and run ID).
function checked(report, input) {
  if (!identical(input, report?.input)) return false;
  const {rows, pairs, covered} = report;
  const {step_nm, process_nm, error_nm} = input.capability;
  const targets = [...input.targets].sort((a, b) =>
    (a.material === "B") - (b.material === "B") || a.thickness_um - b.thickness_um);
  if (covered !== (process_nm <= input.verified_um * 1000) ||
      !Array.isArray(rows) || rows.length !== targets.length || !Array.isArray(pairs)) return false;
  let previous;
  const expected = [];
  for (const [i, target] of targets.entries()) {
    const t = target.thickness_um * 1000, row = rows[i];
    const bounds = width => [t - width, t + width];
    if (!identical(target, row?.target) || row.on_grid !== (t % step_nm === 0) ||
        !identical(bounds(process_nm), row.part_nm) ||
        !identical(bounds(process_nm + error_nm), row.reading_nm)) return false;
    if (!covered || !row.on_grid) continue;
    if (previous?.target.material === target.material) {
      expected.push({material: target.material, lower_um: previous.target.thickness_um, upper_um: target.thickness_um,
        part_gap_nm: row.part_nm[0] - previous.part_nm[1], reading_gap_nm: row.reading_nm[0] - previous.reading_nm[1]});
    }
    previous = row;
  }
  return identical(expected.sort((a, b) => a.reading_gap_nm - b.reading_gap_nm), pairs);
}

function comparison(pairs, copy) {
  const card = node("div"), picker = node("select"), info = node("div");
  card.className = "process-comparison";
  picker.setAttribute("aria-label", copy.manufacturing);
  for (const p of pairs) picker.add(new Option(p.material + " · " + mm(p.lower_um * 1000) + " / " + mm(p.upper_um * 1000) + " mm"));
  const gap = nm => nm === 0 ? copy.contact : (nm < 0 ? copy.overlap : copy.gap) + " " + Math.abs(nm) / 1000 + " µm";
  function update() {
    const p = pairs[picker.selectedIndex];
    const delta = p.upper_um - p.lower_um;
    const distinct = p.reading_gap_nm > 0;
    const head = node("div");
    const boundary = node("bdi", "Δt = " + delta + " µm · " + copy.distinct + " ⇔ Δt > " +
      (1000 * delta - p.reading_gap_nm) / 1000 + " µm");
    boundary.dir = "ltr";
    head.append(node("b", distinct ? copy.distinct : copy.ambiguous), boundary);
    card.dataset.separation = distinct ? "apart" : "ambiguous";
    info.replaceChildren(head, node("p", copy.partBand + " · " + gap(p.part_gap_nm) +
      "　/　" + copy.readBand + " · " + gap(p.reading_gap_nm)));
  }
  if (pairs.length > 1) {
    picker.onchange = update;
    card.append(picker);
  }
  card.append(info);
  update();
  return card;
}

function show(output, {rows, pairs, covered}, copy) {
  const list = node("div"), table = node("table");
  list.className = "process-list";
  table.dir = "ltr";
  table.setAttribute("aria-label", copy.manufacturing);
  const head = table.createTHead().insertRow();
  for (const name of ["t (mm)", copy.partBand + " (mm)", copy.readBand + " (mm)", copy.machineStep]) {
    const th = node("th", name);
    th.scope = "col";
    head.append(th);
  }
  const interval = values => values.map(mm).join(" … ");
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow(), t = row.target;
    const th = node("th", t.material + " · " + mm(t.thickness_um * 1000));
    th.scope = "row";
    tr.append(th);
    tr.dataset.grid = String(row.on_grid);
    tr.insertCell().textContent = interval(row.part_nm);
    tr.insertCell().textContent = interval(row.reading_nm);
    tr.insertCell().textContent = row.on_grid ? copy.onGrid : copy.offGrid;
  }
  list.append(table);
  const notice = pairs.length ? comparison(pairs, copy) : node("p", covered ? copy.noPair : copy.notCovered);
  if (!covered) notice.className = "sweep-over";
  output.replaceChildren(notice, list);
}

export function manufacturingPanel(summary, copy, invoke) {
  const root = node("div");
  root.id = "sweep-manufacturing";
  const targets = summary.candidates.filter(c => !(c.over_tip || c.over_stress || c.over_mass))
    .map(c => ({material: c.material, thickness_um: Math.round(c.thickness_mm * 1000)}));
  const verified_um = Math.round((summary.tolerance_mm ?? 0) * 1000);
  const fields = node("div"), output = node("div");
  fields.className = "process-fields";
  output.setAttribute("aria-live", "polite");
  let revision = 0;
  function field(name, title, value, min, max) {
    const label = node("label", title + " (µm)"), input = node("input");
    Object.assign(input, {id: "process-" + name, type: "number", value, min, max, step: "0.001", required: true});
    input.oninput = update;
    label.append(input);
    fields.append(label);
    return input;
  }
  const step = field("step", copy.machineStep, 1, 0.001, 100000);
  const screenMax = Math.min(100000, ...targets.map(t => t.thickness_um)) - 0.001;
  const process = field("bound", copy.processBound + " ±", verified_um, 0, screenMax);
  const error = field("error", copy.readError + " ±", 1, 0, 100000);
  const hint = node("p", copy.tolerance + " ±" + verified_um + " µm · " + copy.machineHint);
  const tools = node("div"), mode = node("button", copy.optimizeProcess);
  mode.type = "button";
  mode.id = "process-optimize";
  mode.setAttribute("aria-pressed", "false");
  const domain = "t · " + summary.plan.min_mm + " … " + summary.plan.max_mm + " mm";
  const range = node("bdi", domain);
  range.dir = "ltr";
  tools.className = "process-tools";
  tools.append(mode, range);
  const controls = [tools, fields, hint, output];
  const drafts = new Map();
  root.append(...controls);
  function observe(search, row, trigger) {
    openObservation(root, search, row, drafts, copy, invoke, () => {
      root.replaceChildren(...controls);
      trigger.focus();
    });
  }
  let optimizing = false;
  mode.onclick = () => {
    optimizing = !optimizing;
    process.max = optimizing ? 100000 : screenMax;
    range.textContent = optimizing ? copy.optimizeProcess + " · " + domain : domain;
    mode.setAttribute("aria-pressed", String(optimizing));
    mode.textContent = optimizing ? "‹ " + copy.manufacturing : copy.optimizeProcess;
    hint.textContent = optimizing ? copy.optimizeHint : copy.tolerance + " ±" + verified_um + " µm · " + copy.machineHint;
    update();
  };
  async function update() {
    if (root.firstChild !== tools) root.replaceChildren(...controls);
    const ticket = ++revision;
    if (!optimizing && !targets.length) {
      output.textContent = copy.noPoints;
      return;
    }
    const nm = el => Math.round(el.valueAsNumber * 1000);
    let invalid;
    for (const el of [step, process, error]) {
      const valid = el.validity.valid && nm(el) / 1000 === el.valueAsNumber;
      el.setAttribute("aria-invalid", String(!valid));
      if (!valid) invalid ??= el;
    }
    if (invalid) {
      output.textContent = copy.range + ": " + invalid.min + " … " + invalid.max + " µm · Δ 0.001 µm";
      return;
    }
    const capability = {step_nm: nm(step), process_nm: nm(process), error_nm: nm(error)};
    output.textContent = "…";
    try {
      if (optimizing) {
        const content = await optimizeManufacturing(summary, capability, copy, invoke, observe);
        if (ticket === revision) output.replaceChildren(content);
        return;
      }
      const input = {verified_um, targets, capability};
      const report = await invoke("study_manufacturing_screen", {input});
      if (ticket !== revision) return;
      if (!checked(report, input)) throw new Error(copy.screenError);
      show(output, report, copy);
    } catch {
      if (ticket === revision) output.textContent = copy.screenError;
    }
  }
  return {root, update};
}
