// Local what-if view. The SDK owns the mechanical model and inward rounding.
import { drawFrontier } from "./first-research-frontier.js";
import { noVariation as zero, proposeInfill } from "./first-research-infill.js";

const axes = [
  ["max_tolerance_mm", "tolerance", "mm", "≤", 0, 100],
  ["min_youngs_gpa", "modulus", "GPa", "≥", 0.1, 1000],
  ["max_force_n", "force", "N", "≤", 0.001, 10000],
];

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function sameInput(expected, actual) {
  if (expected === null || typeof expected !== "object") return expected === actual;
  return actual && typeof actual === "object" && Array.isArray(expected) === Array.isArray(actual) &&
    Object.keys(expected).every(k => sameInput(expected[k], actual[k]));
}

function valid(reply, input) {
  if (!sameInput(input, reply?.request)) return false;
  const i = input.material === "A" ? 0 : 1;
  const {plan, variation} = input;
  const current = [input.tolerance_mm, plan.youngs_gpa[i] * (1 - variation.youngs_pct[i] / 100),
    plan.loads_n[2] * (1 + variation.load_pct / 100)];
  return axes.every(([key, , , , min, max], j) => {
    const item = reply[key];
    return item?.current === current[j] && Array.isArray(item.limited_by) && item.limited_by.length > 0 &&
      item.limited_by.every(v => ["tip", "stress", "mass", "model"].includes(v)) &&
      (item.limit === null || (Number.isFinite(item.limit) && item.limit >= min && item.limit <= max &&
        Math.round(item.limit * 1000) / 1000 === item.limit));
  });
}

export function budgetPanel(s, copy, select, invoke, indices, runInfill) {
  const root = element("section"), bar = element("div");
  root.id = "sweep-budget";
  root.setAttribute("aria-label", copy.budget);
  const geometry = element("bdi");
  geometry.dir = "ltr";
  bar.append(geometry);
  const fields = element("div");
  fields.className = "study-limits";
  function field(id, name, unit, value) {
    const label = element("label", name + " (" + unit + ")");
    const input = element("input");
    input.type = "number";
    input.id = "budget-" + id;
    input.min = "0";
    input.step = "any";
    input.required = value !== undefined;
    if (input.required) input.value = String(value);
    else input.placeholder = copy.optional;
    label.append(input);
    fields.append(label);
    return input;
  }
  const tip = field("tip", copy.tipLimit, "mm", s.plan.max_tip_mm);
  const stress = field("stress", copy.stressLimit, "MPa", s.plan.max_stress_mpa);
  const mass = field("mass", copy.massLimit, "g");
  if (s.infill?.input.max_mass_g != null) mass.value = String(s.infill.input.max_mass_g);
  const result = element("div");
  result.setAttribute("aria-live", "polite");
  const hint = element("p");
  root.append(bar, fields, result, hint);

  function draw(reply) {
    const labels = {tip: copy.tipLimit, stress: copy.stressLimit, mass: copy.massLimit, model: copy.range};
    const table = element("table");
    table.dir = "ltr";
    table.setAttribute("aria-label", copy.budget);
    const head = table.createTHead().insertRow();
    for (const text of [copy.budget, copy.adverse, copy.bound, copy.binding]) {
      const th = element("th", text);
      th.scope = "col";
      head.append(th);
    }
    const body = table.createTBody();
    for (const [key, name, unit, sign] of axes) {
      const {current, limit, limited_by} = reply[key];
      const row = body.insertRow();
      row.dataset.axis = key;
      const title = element("th", copy[name] + " (" + unit + ")");
      title.scope = "row";
      row.append(title);
      row.insertCell().textContent = Number(current.toPrecision(10));
      const cell = row.insertCell();
      if (limit === null) {
        cell.className = "sweep-over";
        cell.textContent = copy.infeasible;
      } else {
        cell.textContent = sign + " " + limit.toFixed(3);
      }
      row.insertCell().textContent = limited_by.map(v => labels[v]).join(" · ");
    }
    result.replaceChildren(table);
  }

  let revision = 0, inspect = null;
  function display(pick) {
    inspect = pick;
    bar.hidden = Boolean(pick);
    if (!pick) {
      const c = s.candidates[Number(select.value)];
      const i = c.material === "A" ? 0 : 1;
      const density = s.plan.density_kg_m3[i] * (1 + (s.variation ?? zero).density_pct[i] / 100);
      geometry.textContent = "L " + s.plan.span_mm + " × b " + s.plan.width_mm + " mm · ρₘₐₓ " +
        Number(density.toPrecision(8)) + " kg/m³";
    }
    root.dataset.view = pick ? "pareto" : "budget";
    root.setAttribute("aria-label", pick ? copy.frontier : copy.budget);
    hint.textContent = pick ? copy.frontierHint : copy.budgetHint;
    update();
  }
  async function update() {
    const ticket = ++revision;
    const invalid = [tip, stress, mass].filter(f => !f.validity.valid || (f.value && !(f.valueAsNumber > 0)));
    for (const f of [tip, stress, mass]) f.setAttribute("aria-invalid", String(invalid.includes(f)));
    if (invalid.length) {
      result.textContent = copy.positive;
      return;
    }
    if (inspect) {
      const limits = [mass.value === "" ? Infinity : mass.valueAsNumber, tip.valueAsNumber, stress.valueAsNumber];
      const any = drawFrontier(result, s.candidates, indices, limits, copy, inspect);
      hint.textContent = any ? copy.frontierHint : s.infill ? copy.originalSweep : copy.infillHint;
      if (!any && !s.infill) {
        await proposeInfill(result, s, limits, copy, invoke,
          () => ticket === revision && !root.hidden && root.isConnected, runInfill);
      }
      return;
    }
    const c = s.candidates[Number(select.value)];
    const variation = s.variation ?? zero;
    const input = {plan: {...s.plan, max_tip_mm: tip.valueAsNumber, max_stress_mpa: stress.valueAsNumber},
      thickness_mm: c.thickness_mm, material: c.material, variation, tolerance_mm: s.tolerance_mm ?? 0,
      max_mass_g: mass.value === "" ? null : mass.valueAsNumber};
    result.textContent = "…";
    try {
      const reply = await invoke("study_design_budget", {input});
      if (ticket !== revision || root.hidden || !root.isConnected) return;
      if (!valid(reply, input)) throw new Error(copy.screenError);
      draw(reply);
    } catch {
      if (ticket === revision) result.textContent = copy.screenError;
    }
  }
  fields.addEventListener("input", update);
  return {root, bar, update: () => display(null), compare: display};
}
