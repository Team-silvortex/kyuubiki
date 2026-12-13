import { identical, noVariation } from "./first-research-infill.js";

const mm = nm => (nm / 1e6).toFixed(nm % 1000 === 0 ? 3 : 6);
const interval = (a, b) => (a === b ? mm(a) : mm(a) + " … " + mm(b)) + " mm";
const nm = n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;

// The SDK owns the physics. Independently verify the grid and the guard
// band against its returned thickness limits before displaying a recommendation.
function consistent(r, input, material) {
  if (r?.material !== material) return false;
  const {step_nm: step, process_nm: p, error_nm: u} = input.capability;
  const part = r.part_nm;
  if (part !== null && !(Array.isArray(part) && part.length === 2 && part.every(nm) &&
    part[0] >= 100000 && part[0] <= part[1])) return false;
  const [lo, hi] = part ?? [1, 0];
  const min = Math.round(input.plan.min_mm * 1e6), max = Math.round(input.plan.max_mm * 1e6);
  function onGrid(series, radius) {
    const first = Math.ceil(Math.max(min, lo + radius) / step) * step;
    const last = Math.floor(Math.min(max, hi - radius) / step) * step;
    return first > last ? series === null : series?.first_nm === first && series.last_nm === last &&
      series.count === (last - first) / step + 1;
  }
  if (!identical(lo + u <= hi - u ? [lo + u, hi - u] : null, r.accept_nm) ||
      !onGrid(r.physical, p) || !onGrid(r.assured, p + 2 * u)) return false;
  const stride = Math.floor(2 * (p + u) / step) + 1;
  if (r.distinguishable !== (r.assured ? Math.ceil(r.assured.count / stride) : 0)) return false;
  const first = Math.ceil(Math.max(min, lo) / step) * step;
  const last = Math.floor(Math.min(max, hi) / step) * step;
  const best = Math.min(last, Math.max(first, Math.floor((lo + hi + step - 1) / (2 * step)) * step));
  const room = first > last ? -1 : Math.min(best - lo, hi - best);
  return r.balanced_nm === (room >= p ? best : null) &&
    r.max_process_nm === (room >= 2 * u ? room - 2 * u : null) &&
    r.max_error_nm === (room >= p ? Math.floor((room - p) / 2) : null);
}

function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function materialPanel(row, copy, capability, observe) {
  const box = node("section");
  box.className = "process-optimum";
  const head = node("div");
  box.append(head);
  head.append(node("b", row.material + " · " + copy.processFit),
    node("bdi", row.physical ? interval(row.physical.first_nm, row.physical.last_nm) +
      " × " + row.physical.count : copy.infeasible));
  if (row.physical) {
    const verdict = node("div"), line = node("div");
    verdict.dataset.assured = String(!!row.assured);
    verdict.append(node("span", copy.assured), node("bdi", row.assured ?
      interval(row.assured.first_nm, row.assured.last_nm) + " × " + row.assured.count : copy.infeasible));
    line.append(node("span", copy.centered + " · " + mm(row.balanced_nm) + " mm"),
      node("span", copy.distinct + " × " + row.distinguishable));
    box.append(verdict, line);
    if (row.distinguishable >= 2) {
      // The two endpoints maximize reading separation, not distance to the
      // physical limits. Keep this comparison separate from the central pick.
      const {first_nm, last_nm} = row.assured;
      const gap = last_nm - first_nm - 2 * (capability.process_nm + capability.error_nm);
      const pair = node("div");
      pair.append(node("bdi", mm(first_nm) + " / " + mm(last_nm) + " mm"),
        node("span", copy.readBand + " · " + copy.gap + " " + gap / 1000 + " µm"));
      const inspect = node("button", copy.observe + " ›");
      inspect.type = "button";
      inspect.dataset.observe = row.material;
      inspect.onclick = () => observe(row, inspect);
      pair.append(inspect);
      box.append(pair);
    }
    if (row.accept_nm) {
      const readings = node("div");
      readings.append(node("span", copy.acceptBand), node("bdi", interval(...row.accept_nm)));
      box.append(readings);
    }
  }
  if (!row.assured) {
    const options = [];
    if (row.max_process_nm != null) options.push(copy.processBound + " ≤ " + row.max_process_nm / 1000 + " µm");
    if (row.max_error_nm != null) options.push(copy.readError + " ≤ " + row.max_error_nm / 1000 + " µm");
    if (options.length) box.append(node("p", copy.adjustOne + ": " + options.join(" / ")));
  }
  return box;
}

export async function optimizeManufacturing(summary, capability, copy, invoke, observe) {
  const input = {
    plan: summary.plan, variation: summary.variation ?? noVariation,
    max_mass_g: summary.infill?.input.max_mass_g ?? null, capability,
  };
  const report = await invoke("study_manufacturing_optimum", {input});
  if (!identical(input, report?.input) || !Array.isArray(report.materials) || report.materials.length !== 2 ||
      !report.materials.every((r, i) => consistent(r, input, "AB"[i]))) throw new Error(copy.screenError);
  const result = document.createDocumentFragment();
  for (const row of report.materials) {
    result.append(materialPanel(row, copy, capability, (r, trigger) => observe(input, r, trigger)));
  }
  return result;
}
