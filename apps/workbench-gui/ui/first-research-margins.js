import { rankedMass } from "./first-research-frontier.js";

const symbols = { tip: "|uᵧ|", stress: "σ", mass: "m" };
const stepped = n => Number.isFinite(n) && n >= 0 && n <= 100 && Math.round(n * 1000) / 1000 === n;

// Bind each derived result to its verified candidate and saved limits, never
// to the editable trade-off form. The beam model stays in the native SDK.
function checked(summary, {limits, rows}) {
  const {plan, candidates, variation} = summary;
  const cap = summary.infill?.input.max_mass_g ?? null;
  if (limits?.max_tip_mm !== plan.max_tip_mm || limits.max_stress_mpa !== plan.max_stress_mpa ||
      limits.max_mass_g !== cap || !Array.isArray(rows) || rows.length !== candidates.length) return false;
  return candidates.every((c, i) => {
    const r = rows[i], w = r?.widening;
    if (!w || r.index !== i || r.run_id !== c.run_id || r.material !== c.material ||
        r.thickness_mm !== c.thickness_mm || !Array.isArray(r.tightest)) return false;
    const items = [
      ["tip", r.tip_mm, limits.max_tip_mm, c.peak_tip_mm],
      ["stress", r.stress_mpa, limits.max_stress_mpa, c.peak_stress_mpa],
    ];
    if (cap != null) items.push(["mass", r.mass_g, cap, rankedMass(c)]);
    else if (r.mass_g !== null) return false;
    for (const [, slack, limit, actual] of items) {
      const left = limit - actual, pct = left / limit * 100;
      if (slack?.remaining !== left || slack.percent !== (Number.isFinite(pct) ? pct : null)) return false;
    }
    const min = Math.min(...items.map(([, s]) => s.percent ?? -Infinity));
    const tight = items.filter(([, s]) => (s.percent ?? -Infinity) === min);
    if (r.tightest.length !== tight.length || tight.some(([key], j) => key !== r.tightest[j])) return false;
    if (items.some(([, s]) => s.remaining < 0)) return w.state === "over";
    const m = Number(c.material === "B");
    if (!summary.tolerance_mm && !variation?.load_pct && !variation?.youngs_pct[m] &&
        !(cap != null && variation?.density_pct[m])) return w.state === "fixed";
    if (w.state === "at_least") return w.extra_pct === 100;
    const by = w.limited_by;
    return w.state === "limited" && stepped(w.extra_pct) && w.extra_pct < 100 &&
      Array.isArray(by) && by.length > 0 && by.length === new Set(by).size &&
      by.every(key => key === "model" || items.some(([name]) => key === name));
  });
}

function node(tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

const signed = value => (value > 0 ? "+" : "") + Number(value.toPrecision(4));

export function marginPanel(summary, report, copy) {
  const root = node("div");
  root.id = "sweep-margins";
  function update() {
    if (root.childElementCount) return;
    if (!checked(summary, report)) {
      const error = node("p", copy.screenError);
      error.className = "sweep-over";
      root.append(error);
      return;
    }
    const {limits, rows} = report;
    const hasMass = limits.max_mass_g != null;
    const bar = node("div"), label = node("label", copy.grow + " (%)");
    const input = node("input");
    Object.assign(input, { id: "margin-widening", type: "number", min: "0", max: "100", step: "0.001",
      required: true, value: "0.1" });
    const canGrow = rows.some(r => r.widening.extra_pct != null);
    const count = node("output");
    count.htmlFor.add(input.id);
    label.append(input);
    if (canGrow) bar.append(label, count);
    const caps = node("bdi", "|uᵧ| ≤ " + limits.max_tip_mm + " mm · σ ≤ " + limits.max_stress_mpa +
      " MPa" + (hasMass ? " · m ≤ " + limits.max_mass_g + " g" : ""));
    caps.dir = "ltr";
    bar.append(caps);
    const hint = node("p", copy.marginHint);
    const error = node("p", copy.range + ": 0 … 100 % · Δ 0.001 %");
    error.className = "sweep-over";
    error.setAttribute("role", "alert");
    const list = node("div"), table = node("table");
    list.className = "margin-list";
    table.dir = "ltr";
    table.setAttribute("aria-label", copy.margins);
    const head = table.createTHead().insertRow();
    for (const title of ["t (mm)", "Δ|uᵧ| (mm)", "Δσ (MPa)", ...(hasMass ? ["Δm (g)"] : []), copy.reserve]) {
      const th = node("th", title);
      th.scope = "col";
      head.append(th);
    }
    const body = table.createTBody();
    const order = [...rows].sort((a, b) => Number(a.widening.state === "over") - Number(b.widening.state === "over")
      || a.thickness_mm - b.thickness_mm);
    const verdicts = [];
    for (const r of order) {
      const tr = body.insertRow();
      const point = node("th", r.material + " · " + r.thickness_mm);
      point.scope = "row";
      tr.append(point);
      for (const [name, s] of [["tip", r.tip_mm], ["stress", r.stress_mpa], ["mass", r.mass_g]]) {
        if (!s) continue;
        const cell = tr.insertCell();
        cell.title = String(s.remaining);
        cell.textContent = signed(s.remaining);
        cell.append(node("small", s.percent == null ? "—" : signed(s.percent) + "%"));
        if (r.tightest.includes(name)) cell.dataset.tight = name;
      }
      const w = r.widening, out = tr.insertCell();
      if (w.state === "over" || w.state === "fixed") {
        out.textContent = w.state === "over" ? copy.alreadyOver : "—";
        tr.dataset.margin = w.state;
        continue;
      }
      const model = w.limited_by?.includes("model");
      const reason = w.limited_by?.map(k => k === "model" ? copy.modelRange : symbols[k]).join(", ");
      out.textContent = (w.state === "at_least" ? "≥ " : "") + "+" + w.extra_pct + "%" + (reason ? " · " + reason : "");
      const status = node("small");
      out.append(status);
      verdicts.push(value => {
        const pass = value <= w.extra_pct;
        tr.dataset.margin = pass ? "pass" : model ? "unknown" : "short";
        status.textContent = pass ? copy.meets : model ? copy.modelRange : copy.shortfall;
        return pass;
      });
    }
    list.append(table);
    root.append(bar, hint, error, list);
    input.oninput = () => {
      const value = input.valueAsNumber;
      const valid = stepped(value);
      input.setAttribute("aria-invalid", String(!valid));
      error.hidden = valid;
      list.hidden = !valid;
      let passed = 0;
      if (valid) for (const show of verdicts) if (show(value)) passed++;
      count.textContent = valid ? copy.meets + ": " + passed + " / " + verdicts.length : "";
    };
    input.oninput();
  }
  return {root, update};
}
