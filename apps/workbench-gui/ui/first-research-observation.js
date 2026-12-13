import { identical } from "./first-research-infill.js";
import { openCalibration } from "./first-research-calibration.js";

const mm = n => (n / 1e6).toFixed(n % 1000 ? 6 : 3);
const thicknesses = pair => pair.map(mm).join(" / ") + " mm";
const gap = n => (n > 0 ? "+" : "") + (n / 1000).toFixed(3);

function node(tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

// Match the exact trial and its three recorded loads, not just a material.
function checked(report, input, pair) {
  if (!identical(input, report?.input) || !identical(pair, report.pair_nm) ||
      !Array.isArray(report.readings) || report.readings.length !== 3) return false;
  const {plan, capability: c} = input.search;
  return report.readings.every((r, i) => {
    if (r?.force_n !== plan.loads_n[i] || !Number.isFinite(r.nominal_gap_um) || r.nominal_gap_um <= 0 ||
        !Number.isSafeInteger(r.min_gap_nm) || r.reading_gap_nm !== r.min_gap_nm - 2 * input.sensor_nm ||
        r.sensor_limit_nm !== (r.min_gap_nm > 0 ? Math.floor((r.min_gap_nm - 1) / 2) : null)) return false;
    const light = r.lightest_nm;
    if (r.reading_gap_nm <= 0) return light === null && r.lightest_gap_nm === null;
    return Array.isArray(light) && light.length === 2 && light[0] === pair[0] &&
      Number.isSafeInteger(light[1]) && light[1] <= pair[1] && light[1] % c.step_nm === 0 &&
      light[1] - light[0] > 2 * (c.process_nm + c.error_nm) &&
      Number.isSafeInteger(r.lightest_gap_nm) && r.lightest_gap_nm > 0 && r.lightest_gap_nm <= r.reading_gap_nm &&
      (light[1] !== pair[1] || r.lightest_gap_nm === r.reading_gap_nm);
  });
}

function render(output, readings, copy) {
  const table = node("table");
  table.className = "observation-table";
  table.setAttribute("aria-label", copy.observe);
  table.dir = "ltr";
  const header = table.createTHead().insertRow();
  for (const name of ["F (N)", copy.nominal + " Δu (µm)", copy.worstGap + " (µm)", copy.sensor + " ≤ (µm)"]) {
    const th = node("th", name);
    th.scope = "col";
    header.append(th);
  }
  const body = table.createTBody();
  for (const row of readings) {
    const tr = body.insertRow();
    const th = node("th", row.force_n);
    th.scope = "row";
    tr.append(th);
    tr.dataset.separated = String(row.reading_gap_nm > 0);
    tr.insertCell().textContent = row.nominal_gap_um.toPrecision(5);
    tr.insertCell().textContent = gap(row.reading_gap_nm);
    tr.insertCell().textContent = row.sensor_limit_nm === null ? copy.infeasible : row.sensor_limit_nm / 1000;
  }
  const best = readings.find(row => row.lightest_nm);
  const verdict = node("section");
  verdict.className = "process-optimum";
  const line = node("div");
  line.dataset.assured = String(!!best);
  line.append(node("b", best ? copy.firstLoad + " · " + best.force_n + " N" : copy.ambiguous));
  verdict.append(line);
  if (best) {
    line.append(node("bdi", copy.worstGap + " " + gap(best.reading_gap_nm) + " µm"));
    const light = node("div");
    light.append(node("span", copy.lightestPair), node("bdi", thicknesses(best.lightest_nm)),
      node("bdi", copy.worstGap + " " + gap(best.lightest_gap_nm) + " µm"));
    verdict.append(light);
  }
  output.replaceChildren(table, verdict);
}

export function openObservation(root, search, row, drafts, copy, invoke, back) {
  const pair = [row.assured.first_nm, row.assured.last_nm];
  const tools = node("div"), close = node("button", "‹ " + copy.optimizeProcess);
  close.id = "observe-back";
  close.type = "button";
  close.onclick = back;
  tools.className = "process-tools";
  const calibrate = node("button", copy.calibrate + " ›");
  calibrate.type = "button";
  calibrate.id = "observe-calibrate";
  tools.append(close, node("b", copy.observe), node("bdi", row.material + " · " + thicknesses(pair)), calibrate);
  const fields = node("div"), output = node("div");
  fields.className = "process-fields";
  output.setAttribute("aria-live", "polite");
  let revision = 0;
  function field(id, name, value, max, unit) {
    const label = node("label", name + " ± (" + unit + ")");
    const el = node("input");
    Object.assign(el, {id: "observe-" + id, type: "number", value, min: 0, max,
      step: id === "sensor" ? "0.001" : "any", required: true});
    el.oninput = update;
    label.append(el);
    fields.append(label);
    return el;
  }
  const load = search.variation.load_pct, modulus = search.variation.youngs_pct[row.material === "A" ? 0 : 1];
  const sensor = field("sensor", copy.sensor, 1, 4294967.295, "µm");
  const force = field("load", copy.force, load, load, "%");
  const young = field("young", copy.modulus, modulus, modulus, "%");
  const hint = node("p", copy.observationHint);
  root.replaceChildren(tools, fields, hint, output);
  close.focus();
  update();

  async function update() {
    const id = ++revision;
    calibrate.disabled = true;
    const sensor_nm = Math.round(sensor.valueAsNumber * 1000);
    let invalid;
    for (const el of [sensor, force, young]) {
      const valid = el.validity.valid && (el !== sensor || sensor_nm / 1000 === el.valueAsNumber);
      el.setAttribute("aria-invalid", String(!valid));
      if (!valid) invalid ??= el;
    }
    if (invalid) {
      output.textContent = copy.range + ": 0 … " + invalid.max + (invalid === sensor ? " µm · Δ 0.001 µm" : " %");
      return;
    }
    output.textContent = "…";
    const input = {search, material: row.material, sensor_nm, load_pct: force.valueAsNumber, youngs_pct: young.valueAsNumber};
    const current = () => revision === id && output.isConnected && !root.hidden;
    try {
      const report = await invoke("study_observation", {input});
      if (!current()) return;
      if (!checked(report, input, pair)) throw new Error(copy.screenError);
      render(output, report.readings, copy);
      calibrate.disabled = false;
      calibrate.onclick = () => openCalibration(root, input, pair, drafts, copy, invoke, () => {
        root.replaceChildren(tools, fields, hint, output);
        calibrate.focus();
      });
    } catch {
      if (current()) output.textContent = copy.screenError;
    }
  }
}
