const metrics = ["tip_pct", "stress_pct", "mass_pct"];
const factors = ["thickness", "youngs", "density", "load"];
const close = (a, b) => Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(b));

// The two materials share a run ID. Don't let a valid but mismatched row
// explain a different candidate, or present a stale combined response.
export function checkedSensitivity(s, items) {
  if (items === undefined) return true; // Older desktop previews have no analysis view.
  if (!Array.isArray(items) || items.length !== s.candidates.length) return false;
  return items.every((item, index) => {
    const row = s.candidates[index], e = row.envelope;
    if (!e || item?.run_id !== row.run_id || item.material !== row.material ||
        item.thickness_mm !== row.thickness_mm) return false;
    if (![...factors, "combined"].every(key => metrics.every(name =>
      Number.isFinite(item[key]?.[name]) && item[key][name] >= 0))) return false;
    const {thickness, youngs, density, load, combined} = item;
    const v = s.variation, i = index % 2, delta = s.tolerance_mm ?? 0;
    const ratio = pct => 1 + pct / 100;
    return close(ratio(thickness.tip_pct) * (e.lower_mm / row.thickness_mm) ** 3, 1) &&
      close(ratio(thickness.stress_pct) * (e.lower_mm / row.thickness_mm) ** 2, 1) &&
      close(thickness.mass_pct, 100 * delta / row.thickness_mm) &&
      close(ratio(youngs.tip_pct) * (1 - (v?.youngs_pct[i] ?? 0) / 100), 1) &&
      youngs.stress_pct === 0 && youngs.mass_pct === 0 &&
      density.mass_pct === (v?.density_pct[i] ?? 0) && density.tip_pct === 0 && density.stress_pct === 0 &&
      load.tip_pct === (v?.load_pct ?? 0) && load.stress_pct === load.tip_pct && load.mass_pct === 0 &&
      close(ratio(combined.tip_pct), row.peak_tip_mm / e.nominal_tip_mm) &&
      close(ratio(combined.stress_pct), row.peak_stress_mpa / e.nominal_stress_mpa) &&
      close(ratio(combined.mass_pct), e.max_mass_g / row.mass_g);
  });
}

function element(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

const percent = n => n === 0 ? "0%" : "+" + (n < 0.01 ? n.toPrecision(2) : Number(n.toFixed(2))) + "%";

export function sensitivityPanel(s, items, copy) {
  const panel = element("section"), bar = element("div"), select = element("select");
  panel.id = "sweep-sensitivity";
  panel.setAttribute("aria-label", copy.sensitivity);
  select.dir = "ltr";
  select.setAttribute("aria-label", copy.allPoints);
  const options = items.map((_, i) => i).sort((a, b) =>
    items[a].thickness_mm - items[b].thickness_mm);
  for (const i of options) {
    const item = items[i];
    select.add(new Option(item.material + " · " + item.thickness_mm + " mm", String(i)));
  }
  const best = s.candidates.findIndex(c => c.lightest);
  if (best >= 0) select.value = String(best);
  const verdict = element("output");
  const limits = element("bdi", "|uᵧ| ≤ " + s.plan.max_tip_mm + " mm · σ ≤ " + s.plan.max_stress_mpa + " MPa");
  limits.dir = "ltr";
  bar.append(select, verdict, limits);
  const table = element("table");
  table.className = "sensitivity-table";
  table.dir = "ltr";
  table.setAttribute("aria-label", copy.sensitivity);
  const head = table.createTHead().insertRow();
  for (const title of ["Δ", "|uᵧ|", "σₘₐₓ", "m"]) {
    const th = element("th", title);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody(), foot = table.createTFoot();
  function update() {
    const index = Number(select.value), row = s.candidates[index], item = items[index];
    const v = s.variation, m = index % 2;
    const limit = [row.over_tip && "|uᵧ|↑", row.over_stress && "σ↑"].filter(Boolean).join(" ");
    verdict.textContent = limit || (row.lightest ? copy.lightest : copy.meets);
    verdict.classList.toggle("sweep-over", Boolean(limit));
    const labels = {
      thickness: copy.thickness + " ±" + (s.tolerance_mm ?? 0) + " mm",
      youngs: copy.modulus + " −" + (v?.youngs_pct[m] ?? 0) + "%",
      density: copy.density + " +" + (v?.density_pct[m] ?? 0) + "%",
      load: copy.force + " +" + (v?.load_pct ?? 0) + "%",
      combined: copy.combined,
    };
    const peaks = metrics.map(k => Math.max(...factors.map(f => item[f][k])));
    body.replaceChildren();
    foot.replaceChildren();
    for (const key of [...factors, "combined"]) {
      const joint = key === "combined";
      const tr = (joint ? foot : body).insertRow();
      tr.dataset.factor = key;
      const label = element("th", labels[key]);
      label.scope = "row";
      tr.append(label);
      for (const [i, k] of metrics.entries()) {
        const cell = tr.insertCell(), value = item[key][k];
        cell.textContent = percent(value);
        if (!joint && value > 0) {
          cell.style.setProperty("--impact", 100 * value / peaks[i] + "%");
          cell.classList.toggle("dominant", value === peaks[i]);
        }
        if (joint) {
          const actual = [row.peak_tip_mm, row.peak_stress_mpa, row.envelope.max_mass_g][i];
          const detail = element("small", Number(actual.toPrecision(6)) + [" mm", " MPa", " g"][i]);
          if ([row.over_tip, row.over_stress, false][i]) detail.className = "sweep-over";
          cell.append(detail);
        }
      }
    }
  }
  select.onchange = update;
  update();
  panel.append(bar, element("p", copy.effectsHint), table);
  return panel;
}
