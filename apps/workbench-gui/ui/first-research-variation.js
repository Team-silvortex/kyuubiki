// Relative half-widths in percent. The mechanics do not depend on density.
const fields = ["ea-pct", "eb-pct", "ra-pct", "rb-pct", "load-pct"];
const parts = v => [...v.youngs_pct, ...v.density_pct, v.load_pct];
const percent = n => Number.isFinite(n) && n >= 0 && n < 100;
export const changesLoadCase = v => Boolean(v && (v.load_pct || v.youngs_pct.some(n => n !== 0)));
export const scenarioKey = (t, v) => changesLoadCase(v) ? "bound:" + t : t;
export const describeBands = v => v ? "A/B · E ±" + v.youngs_pct.join("/") + "% · ρ ±" +
  v.density_pct.join("/") + "% · F ±" + v.load_pct + "%" : "";

export function readBands(find) {
  const [ea, eb, ra, rb, force] = fields.map(id => find(id).valueAsNumber);
  const v = {youngs_pct: [ea, eb], density_pct: [ra, rb], load_pct: force};
  return parts(v).every(n => n === 0) ? null : v;
}

export function fillBands(find, v) {
  const values = v ? parts(v) : [];
  fields.forEach((id, i) => { find(id).value = String(values[i] ?? 0); });
  find("variation").open = Boolean(v);
}

export function checkedBands(v, submitted) {
  if (!v) return v === undefined && !submitted;
  if (!Array.isArray(v.youngs_pct) || v.youngs_pct.length !== 2 ||
      !Array.isArray(v.density_pct) || v.density_pct.length !== 2 ||
      !parts(v).every(percent) || !parts(v).some(Boolean)) return false;
  if (submitted === undefined) return true; // An offline report supplies its own inputs.
  return Boolean(submitted) && parts(v).every((n, i) => n === parts(submitted)[i]);
}

function extremes(p, v) {
  return {
    youngs: p.youngs_gpa.map((n, i) => n * (1 - v.youngs_pct[i] / 100)),
    density: p.density_kg_m3.map((n, i) => n * (1 + v.density_pct[i] / 100)),
    loads: p.loads_n.map(n => n * (1 + v.load_pct / 100)),
  };
}

export function describeExtremes(p, v) {
  const {youngs, density, loads} = extremes(p, v);
  const format = list => list.map(n => Number(n.toPrecision(7))).join(" / ");
  return "Eₘᵢₙ " + format(youngs) + " GPa · ρₘₐₓ " + format(density) + " kg/m³ · Fₘₐₓ " + format(loads) + " N";
}

export function bandIssue(p, v, delta) {
  if (!v) return "";
  if (!parts(v).every(percent)) return "0 ≤ Δ < 100%";
  // Match the SDK: a nonzero interval must remain distinct on both sides
  // after multiplying by the actual material property or force.
  const lost = (n, pct) => pct > 0 && (n * (1 - pct / 100) >= n || n * (1 + pct / 100) <= n);
  if (p.youngs_gpa.some((n, i) => lost(n, v.youngs_pct[i]))) return "Eₘᵢₙ < E < Eₘₐₓ";
  if (p.density_kg_m3.some((n, i) => lost(n, v.density_pct[i]))) return "ρₘᵢₙ < ρ < ρₘₐₓ";
  if (p.loads_n.some(n => lost(n, v.load_pct))) return "Fₘᵢₙ < F < Fₘₐₓ";
  const {youngs, density, loads} = extremes(p, v);
  if (youngs[0] === youngs[1]) return "Eₐ,min ≠ Eᵦ,min";
  for (let i = 0; i < 2; ++i) {
    if (youngs[i] < 0.1 || p.youngs_gpa[i] * (1 + v.youngs_pct[i] / 100) > 1000)
      return "0.1 ≤ E ≤ 1000 GPa";
    if (!Number.isFinite(density[i]) || !(p.density_kg_m3[i] * (1 - v.density_pct[i] / 100) > 0))
      return "0 < ρ < ∞";
  }
  if (p.loads_n[0] * (1 - v.load_pct / 100) < 0.001 || loads[2] > 10000) return "0.001 ≤ F ≤ 10000 N";
  const minThickness = (Math.round(p.min_mm * 1000) - Math.round(delta * 1000)) / 1e6;
  const span = p.span_mm / 1000;
  const tip = 4 * loads[2] * span ** 3 / (Math.min(...youngs) * 1e9 * (p.width_mm / 1000) * minThickness ** 3);
  return tip > 0.05 * span ? "|uᵧ|ₘₐₓ ≤ 5% L" : "";
}
