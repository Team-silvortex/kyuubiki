import { sameParameters, studyCases } from "./first-research-designs.js";
import { bindStudyScreening } from "./first-research-screening.js";

const limit = 12;
const units = { max_moment: "N m", max_stress: "Pa", total_strain_energy: "J" };
export function checkedMechanics(check) {
  return Object.entries(units).every(([key, unit]) => {
    const m = check.mechanics?.[key];
    return m?.passed === true && m.unit === unit && Number.isFinite(m.value) &&
      Number.isFinite(m.analytic) && m.analytic > 0 && Math.abs(m.value - m.analytic) <= 1e-9 * m.analytic;
  });
}

function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function reading(value) {
  return value && (Math.abs(value) < 1e-5 || Math.abs(value) >= 1e6)
    ? value.toExponential(4) : Number(value.toPrecision(7)).toString();
}

// Loads are physical values, not the F1/F2/F3 positions in a particular run.
function loads(runs) {
  const counts = new Map();
  for (const { parameters } of runs) {
    for (const n of parameters.loads_n) counts.set(n, (counts.get(n) || 0) + 1);
  }
  const ordered = [...counts.keys()].sort((a, b) => a - b);
  const best = ordered.reduce((best, n) => counts.get(n) >= counts.get(best) ? n : best);
  return { ordered, best, counts };
}

function historyTable(runs, force, copy, use) {
  const table = node("table");
  table.dir = "ltr";
  table.setAttribute("aria-label", copy.compare + " · " + force + " N");
  const head = table.createTHead().insertRow();
  for (const label of ["A/B", "t (mm)", "E (GPa)", "uᵧ (mm)", "σₘₐₓ (MPa)", "U (mJ)"]) {
    const th = node("th", label);
    th.scope = "col";
    head.append(th);
  }
  for (const [index, run] of runs.entries()) {
    const p = run.parameters;
    const group = table.createTBody();
    const header = node("th");
    header.colSpan = 6;
    header.scope = "rowgroup";
    const bar = node("div");
    const origin = node("details");
    origin.append(node("summary", "#" + (index + 1) + "  ·  L " + p.span_mm + " × b " + p.width_mm + " mm"),
      node("div", run.directory), node("div", run.rows[0].agent_id + " · " + run.run_id));
    const adjust = node("button", copy.edit);
    adjust.type = "button";
    adjust.addEventListener("click", () => use(p));
    bar.append(origin, adjust);
    header.append(bar);
    group.insertRow().append(header);
    const position = p.loads_n.indexOf(force);
    if (position < 0) {
      const cell = group.insertRow().insertCell();
      cell.colSpan = 6;
      cell.className = "study-absent";
      cell.textContent = copy.missing + " · " + p.loads_n.join(" / ") + " N";
      continue;
    }
    for (const [i, name] of ["A", "B"].entries()) {
      const row = group.insertRow();
      const check = run.rows[i * 3 + position].check;
      const label = node("th", name);
      label.scope = "row";
      row.append(label);
      row.insertCell().textContent = p.thickness_mm[i];
      row.insertCell().textContent = p.youngs_gpa[i];
      row.insertCell().textContent = reading(check.tip_uy_m * 1000);
      row.insertCell().textContent = reading(check.mechanics.max_stress.value / 1e6);
      row.insertCell().textContent = reading(check.mechanics.total_strain_energy.value * 1000);
    }
  }
  return table;
}

export function bindStudyHistory(dialog, invoke, nominal, checkedRows, edit) {
  const find = id => dialog.querySelector("#study-" + id);
  const toggle = find("compare"), view = find("history"), recent = find("recent"), folder = find("folder");
  const status = find("history-status"), error = find("history-error");
  const force = find("force"), results = find("comparison");
  const screening = bindStudyScreening(dialog, invoke, reading);
  const session = [];
  let copy, source = null, generation = 0, pending = false, failed = false;

  // Cross-check the native snapshot structure before any rows enter the comparison.
  function validate(snapshot) {
    const { total, skipped, runs } = snapshot;
    if (snapshot.sweep && (total < 2 || total > 30 || skipped !== 0)) return false;
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(skipped) || skipped < 0 ||
        !Array.isArray(runs) || skipped + runs.length !== (snapshot.sweep ? total : Math.min(total, limit))) return false;
    const ids = new Set();
    for (const run of runs) {
      const p = run.parameters;
      const agent = run.rows?.[0]?.agent_id;
      const valid = (values, length) => Array.isArray(values) && values.length === length &&
        values.every(x => Number.isFinite(x) && x > 0);
      if (!valid([p.span_mm, p.width_mm], 2) || !valid(p.thickness_mm, 2) ||
          !valid(p.youngs_gpa, 2) || !valid(p.loads_n, 3) ||
          !(p.loads_n[0] < p.loads_n[1] && p.loads_n[1] < p.loads_n[2]) ||
          typeof agent !== "string" || !agent.trim() || ids.has(run.run_id) ||
          !checkedRows({ ...run, state: "complete" }, agent, p, studyCases(p, sameParameters(p, nominal))) ||
          run.rows[0].job_id !== run.run_id + "-" + run.rows[0].case) return false;
      ids.add(run.run_id);
    }
    return true;
  }

  function showLoad() {
    const runs = source?.runs ?? session;
    const n = Number(force.value);
    if (!runs.length || pending || failed) return;
    view.querySelector("output").textContent = loads(runs).counts.get(n) + " / " + runs.length;
    const labels = source?.tolerance_mm || source?.variation ? { ...copy, lightest: copy.lightest + " (" + copy.nominal + ")" } : copy;
    screening.update(runs, n, labels);
    results.replaceChildren(historyTable(runs, n, copy, p => {
      if (pending) return;
      setOpen(false);
      edit(p);
    }));
  }

  function render(reset = false) {
    toggle.textContent = view.hidden ? copy.compare : "‹ " + copy.back;
    if (view.hidden) return;
    const runs = source?.runs ?? session;
    recent.setAttribute("aria-pressed", String(!source && !failed));
    folder.setAttribute("aria-pressed", String(Boolean(source)));
    recent.disabled = folder.disabled = pending;
    error.hidden = !failed;
    error.textContent = failed ? copy.readError : "";
    if (pending || failed) status.textContent = pending ? "…" : "";
    else if (source?.total) {
      status.textContent = copy.verified + ": " + runs.length + " / " + (source.sweep ? source.total : Math.min(source.total, limit)) +
        " · " + copy.skipped + ": " + source.skipped +
        (!source.sweep && source.total > limit ? " · " + copy.latest + " / " + source.total : "") +
        (source.tolerance_mm || source.variation ? " · " + copy.nominal : "") +
        (source.tolerance_mm ? " · " + copy.tolerance + " ±" + source.tolerance_mm + " mm" : "") +
        (source.variation ? " · " + copy.variation : "");
    } else {
      status.textContent = runs.length ? copy.verified + ": " + runs.length + " · " + copy.latest : copy.empty;
    }
    force.parentElement.hidden = pending || failed || !runs.length;
    if (force.parentElement.hidden) {
      screening.suspend();
      results.replaceChildren();
      return;
    }
    const { ordered, best } = loads(runs);
    const current = Number(force.value);
    force.replaceChildren(...ordered.map(n => new Option(String(n), String(n))));
    force.value = String(!reset && ordered.includes(current) ? current : best);
    showLoad();
  }

  function setOpen(open) {
    ++generation;
    pending = failed = false;
    source = null;
    screening.reset();
    view.hidden = !open;
    dialog.toggleAttribute("data-comparing", open);
    dialog.setAttribute("aria-labelledby", open ? "study-history-label" : "study-title");
    dialog.setAttribute("aria-describedby", open ? "study-history-status" : "study-description");
    toggle.setAttribute("aria-expanded", String(open));
    if (!open) results.replaceChildren();
    render(true);
    dialog.scrollTop = 0;
  }

  toggle.addEventListener("click", () => setOpen(view.hidden));
  dialog.addEventListener("close", () => setOpen(false));
  force.addEventListener("change", showLoad);
  recent.addEventListener("click", () => {
    if (!source && !failed) return;
    screening.reset();
    source = null;
    failed = false;
    render(true);
  });
  folder.addEventListener("click", async () => {
    const attempt = ++generation;
    pending = true;
    failed = false;
    render();
    let reset = false;
    try {
      const snapshot = await invoke("study_history");
      if (attempt !== generation) return;
      if (snapshot !== null) {
        if (!validate(snapshot)) throw new Error();
        screening.reset();
        source = snapshot;
        reset = true;
      }
    } catch {
      if (attempt !== generation) return;
      screening.reset();
      failed = true;
      source = null;
    }
    pending = false;
    render(reset);
  });

  return {
    toggle,
    translate(next) { copy = next; render(); },
    remember(report) {
      const run_id = report.rows[0].job_id.split("-").slice(0, 2).join("-");
      if (session.some(run => run.run_id === run_id)) return;
      session.unshift({ ...report, run_id });
      if (session.length > limit) session.pop();
    },
  };
}
