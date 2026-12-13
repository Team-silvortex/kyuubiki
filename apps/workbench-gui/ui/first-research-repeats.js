import { identical } from "./first-research-infill.js";

function node(tag, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function button(id, text) {
  const el = node("button", text);
  Object.assign(el, {id, type: "button"});
  return el;
}

const factors = [
  ["zero_um", "zeroBias", "µm"],
  ["span_delta_mm", "spanBias", "mm"],
  ["fixture_um_per_n", "fixtureBias", "µm/N"],
  ["modulus_gpa", "modulus", "GPa"],
];
const recommendations = new Set(["remeasure_thickness", "nominal_compatible", "unload_and_zero",
  "check_mounts", "measure_span", "measure_span_and_fixture"]);

function checked(report, observation, pair, source, expected) {
  const input = report?.input, parts = report?.specimens;
  if (!identical(observation, input?.observation) || (expected && !identical(expected, input)) ||
      !Array.isArray(input.mounts) || !input.mounts.length || !Array.isArray(parts) || parts.length !== 2 ||
      input.mounts.some(m => m?.sample?.source !== source || !pair.includes(m.sample.target_nm))) return false;
  const interval = v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) && v[0] <= v[1];
  const validBands = bands => factors.every(([k]) => bands?.[k] === null || interval(bands?.[k]));
  const ready = parts.every(p => p?.bias?.ranges);
  if (ready ? !validBands(report.shared_bias) : report.shared_bias !== null) return false;
  return parts.every((part, i) => {
    const mounts = input.mounts.filter(m => m.sample.target_nm === pair[i]);
    if (part?.target_nm !== pair[i] || !Array.isArray(part.rows) || part.rows.length !== mounts.length ||
        mounts.length > 12 || new Set(mounts.map(m => m.id)).size !== mounts.length) return false;
    const bias = part.bias;
    if (mounts.length < 3 ? bias !== null : !recommendations.has(bias?.next_check) ||
        (bias.next_check === "remeasure_thickness" ? bias.ranges !== null : !validBands(bias.ranges))) return false;
    const s = part.dispersion, n = part.rows.filter(r => r?.effective_gpa != null).length;
    if (n === 0 ? s !== null : s?.count !== n || !Number.isFinite(s.mean_gpa) ||
        (n > 1 ? ![s.sample_sd_gpa, s.cv_pct].every(x => Number.isFinite(x) && x >= 0)
          : s.sample_sd_gpa !== null || s.cv_pct !== null)) return false;
    if (part.common_gpa !== null && (n < 3 || !interval(part.common_gpa) ||
        !part.rows.every(r => r.holdout_ok === true && !r.review))) return false;
    return part.rows.every((r, k) => {
      const {id, sample} = mounts[k];
      if (r?.id !== id || !Number.isInteger(id) || id <= 0 || typeof r.review !== "boolean" ||
          (r.effective_gpa === null ? r.holdout_ok !== null :
            !Number.isFinite(r.effective_gpa) || typeof r.holdout_ok !== "boolean")) return false;
      if (!parts[1-i]?.common_gpa) return r.cross === null;
      if (!interval(r.cross?.predicted_um)) return false;
      const [a,b] = r.cross.predicted_um, u = sample.tips_um[2];
      const below = (x, y) => y - x > 16 * Number.EPSILON * Math.max(Math.abs(x), Math.abs(y));
      return r.cross.consistent === (!below(u, a) && !below(b, u));
    });
  });
}

function diagnosis(body, copy, part, shared) {
  const {bias} = part;
  const advice = node("section");
  advice.className = "process-optimum";
  advice.setAttribute("role", "status");
  const next = bias?.next_check;
  const prompt = next === "check_mounts" ? copy.checkMount + " · " + copy.checkReadings : copy[next];
  advice.append(node("b", bias ? prompt : copy.needMounts));
  body.replaceChildren(advice);
  if (!bias?.ranges) return;
  const table = node("table");
  table.id = "mount-bands";
  table.setAttribute("aria-label", copy.biasLabel);
  const head = table.createTHead().insertRow();
  const labels = [copy.biasLabel, part.target_nm / 1e6 + " mm"];
  if (shared) labels.push(copy.sharedBias);
  for (const label of labels) {
    const th = node("th", label);
    th.scope = "col";
    head.append(th);
  }
  const rows = table.createTBody();
  for (const [key, label, unit] of factors) {
    const row = rows.insertRow(), heading = node("th", copy[label]);
    heading.scope = "row";
    heading.append(node("bdi", " (" + unit + ")"));
    row.append(heading);
    for (const bands of shared ? [bias.ranges, shared] : [bias.ranges]) {
      const value = bands[key], cell = row.insertCell();
      if (value) {
        // Keep the sign of small corrections visible.
        cell.dir = "ltr";
        cell.textContent = value.map(x => x !== 0 && Math.abs(x) < 0.0005 ?
          x.toExponential(2) : x.toFixed(3)).join(" … ");
      } else {
        cell.textContent = copy.infeasible;
        cell.dataset.match = "false";
      }
    }
  }
  body.append(table);
}

function review(root, report, copy, invoke, selected, leave) {
  const tools = node("div"), body = node("div"), status = node("p");
  tools.className = "process-tools";
  body.id = "mount-review";
  status.setAttribute("role", "status");
  const back = button("mount-back", "‹ " + copy.calibrate);
  const toggle = button("mount-bias", copy.biasLabel);
  toggle.setAttribute("aria-controls", body.id);
  let diagnosing = false;
  toggle.onclick = () => {
    diagnosing = !diagnosing;
    draw();
  };
  const save = button("mount-save", copy.saveMounts);
  const target = node("select");
  target.id = "mount-target";
  target.setAttribute("aria-label", copy.thickness);
  const {mounts, observation} = report.input;
  for (const p of report.specimens) {
    target.add(new Option(observation.material + " · " + p.target_nm / 1e6 + " mm (" + p.rows.length + ")", p.target_nm));
  }
  target.value = String(selected);
  tools.append(back, toggle, target, save);
  const source = mounts[0].sample.source === "simulation" ? copy.simulated : copy.manualEntry;
  const hint = node("p");
  root.replaceChildren(tools, hint, body, status);
  back.onclick = () => leave();
  save.onclick = async () => {
    save.disabled = true;
    try {
      const name = await invoke("save_study_repeats", {input: report.input});
      status.textContent = name ?? "";
    } catch {
      status.textContent = copy.screenError;
    } finally {
      save.disabled = false;
    }
  };
  target.onchange = draw;
  draw();
  back.focus();
  function draw() {
    const part = report.specimens[target.selectedIndex];
    toggle.disabled = !diagnosing && !part.bias;
    toggle.textContent = diagnosing ? "‹ " + copy.mountReview : copy.biasLabel;
    hint.textContent = source + " · " + (diagnosing ? copy.biasHint : copy.mountHint);
    if (diagnosing) return diagnosis(body, copy, part, report.shared_bias);
    const records = mounts.filter(m => m.sample.target_nm === part.target_nm);
    const summary = node("section"), state = node("div");
    summary.className = "process-optimum";
    const range = v => v.map(x => x.toFixed(3)).join(" … ");
    state.append(node("b", part.rows.length < 3 ? copy.needMounts :
      part.common_gpa ? copy.commonE : copy.checkMount));
    if (part.rows.length >= 3) state.dataset.assured = String(!!part.common_gpa);
    if (part.common_gpa) state.append(node("bdi", range(part.common_gpa) + " GPa"));
    summary.append(state);
    const s = part.dispersion;
    if (s) {
      const stats = node("div");
      stats.append(node("bdi", "E · n = " + s.count + "/" + part.rows.length),
        node("bdi", "Ē = " + s.mean_gpa.toFixed(3) + " GPa"));
      if (s.count > 1) stats.append(node("bdi", "s = " + s.sample_sd_gpa.toFixed(3) + " GPa"),
        node("bdi", "CV = " + s.cv_pct.toFixed(3) + "%"));
      summary.append(stats);
    }
    const list = node("div"), table = node("table");
    list.className = "process-list";
    table.dir = "ltr";
    table.setAttribute("aria-label", copy.mountReview);
    const head = table.createTHead().insertRow();
    for (const label of ["#", "E (GPa)", "u₃ (µm)", copy.crossCheck + " (µm)"]) {
      const th = node("th", label);
      th.scope = "col";
      head.append(th);
    }
    const rows = table.createTBody();
    for (const [k, row] of part.rows.entries()) {
      const m = records[k], tr = rows.insertRow(), th = node("th");
      const edit = button("mount-edit-" + row.id, "#" + row.id);
      edit.onclick = () => leave(m);
      th.scope = "row";
      th.append(edit);
      tr.append(th);
      tr.insertCell().textContent = row.effective_gpa?.toFixed(3) ?? copy.infeasible;
      const tip = tr.insertCell(), cross = tr.insertCell();
      tip.textContent = m.sample.tips_um[2];
      if (row.holdout_ok !== null) {
        tip.dataset.match = String(row.holdout_ok);
        tip.append(node("small", row.holdout_ok ? copy.holdoutOK : copy.holdoutMiss));
      }
      if (row.review) th.append(node("small", copy.checkMount));
      cross.textContent = "·";
      if (row.cross) {
        cross.dataset.match = String(row.cross.consistent);
        cross.textContent = range(row.cross.predicted_um);
        cross.append(node("small", row.cross.consistent ? copy.holdoutOK : copy.holdoutMiss));
      }
    }
    list.append(table);
    body.replaceChildren(summary, list);
  }
}

// Books stay local to this analysis and never mix observation settings or sources.
export function mountTools(root, observation, pair, drafts, copy, invoke, host) {
  const tools = node("div"), record = button("mount-record", ""), history = button("mount-history", "");
  tools.className = "process-tools mount-tools";
  tools.append(record, history);
  const prefix = "mounts:" + JSON.stringify(observation) + ":";
  function refresh(source, target, editId, current) {
    const key = prefix + source;
    const book = drafts.get(key);
    const mounts = book?.input.mounts ?? [];
    const group = mounts.filter(m => m.sample.target_nm === target);
    let id = editId ?? 1;
    if (!editId) while (group.some(m => m.id === id)) id++;
    const full = !editId && group.length >= 12;
    record.textContent = (editId ? copy.editMount : copy.recordMount) + (full ? " · 12/12" : " #" + id);
    history.textContent = book ? copy.mountReview + " · " + mounts.length : copy.openMounts;
    history.disabled = false;
    record.disabled = true;
    const show = data => {
      const controls = [...root.children];
      review(root, data, copy, invoke, target, m => {
        root.replaceChildren(...controls);
        if (m) host.edit(m);
        else {
          host.refresh();
          history.focus();
        }
      });
    };
    history.onclick = async () => {
      if (book) return show(book);
      history.disabled = true;
      try {
        const data = await invoke("open_study_repeats", {observation});
        if (!current() || !data) return;
        if (!checked(data, observation, pair, source)) throw new Error();
        drafts.set(key, data);
        show(data);
      } catch {
        if (current()) host.error();
      } finally {
        if (current()) history.disabled = false;
      }
    };
    return sample => {
      if (full) return;
      record.disabled = false;
      record.onclick = async () => {
        record.disabled = history.disabled = true;
        const next = {id, sample};
        const input = {observation, mounts: !editId ? [...mounts, next] :
          mounts.map(m => m.id === id && m.sample.target_nm === target ? next : m)};
        try {
          const data = await invoke("study_repeats", {input});
          if (!current()) return;
          if (!checked(data, observation, pair, source, input)) throw new Error();
          drafts.set(key, data);
          host.next();
          if (editId) show(data);
        } catch {
          if (current()) {
            host.error();
            history.disabled = false;
          }
        }
      };
    };
  }
  return {tools, refresh};
}
