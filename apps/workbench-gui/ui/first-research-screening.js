// Only transient assumptions live in the view. Rust verifies each selected
// reading against its run and performs the constraint and mass comparisons.
export function bindStudyScreening(dialog, invoke, reading) {
  const find = name => dialog.querySelector("#study-" + name);
  const toggle = find("screen"), form = find("screen-panel"), span = find("screen-span");
  const tip = find("screen-tip"), stress = find("screen-stress"), rank = find("rank");
  const rows = find("screen-rows"), status = find("screen-status"), table = find("comparison");
  const densities = new Map();
  let runs = [], candidates = [], force, copy, revision = 0;

  function valid(el) {
    const blank = !el.required && !el.value && !el.validity.badInput;
    const ok = blank || (el.validity.valid && Number.isFinite(el.valueAsNumber) && el.valueAsNumber > 0);
    el.setAttribute("aria-invalid", String(!ok && Boolean(el.value || el.validity.badInput)));
    return ok;
  }

  function invalidate() {
    ++revision;
    status.textContent = "";
    for (const row of candidates) {
      row.mass.textContent = row.verdict.textContent = "·";
      delete row.root.dataset.result;
    }
    const ready = [tip, stress, ...candidates.map(c => c.density)].map(valid).every(Boolean);
    rank.disabled = !ready || !candidates.length;
    if (!ready) status.textContent = copy.positive;
  }

  function setVisible(open) {
    toggle.setAttribute("aria-pressed", String(open));
    form.hidden = !open;
    table.hidden = open;
    table.nextElementSibling.hidden = open;
  }

  function draw() {
    rows.replaceChildren();
    candidates = [];
    for (const [index, run] of runs.entries()) {
      const p = run.parameters;
      const at = p.loads_n.indexOf(force);
      if (at < 0 || p.span_mm !== Number(span.value)) continue;
      for (const [design, letter] of ["A", "B"].entries()) {
        const record = run.rows[design * 3 + at];
        const key = run.run_id + ":" + letter;
        const name = "#" + (index + 1) + " " + letter;
        const root = document.createElement("div");
        root.className = "study-candidate";
        root.dataset.job = record.job_id;
        const info = document.createElement("div");
        info.dir = "ltr";
        const title = document.createElement("strong");
        title.textContent = name;
        const params = document.createElement("span");
        params.textContent = p.width_mm + " × " + p.thickness_mm[design] + " mm · " + p.youngs_gpa[design] + " GPa";
        const values = document.createElement("small");
        const check = record.check;
        values.textContent = "uᵧ " + reading(check.tip_uy_m * 1000) + " mm · σ " +
          reading(check.mechanics.max_stress.value / 1e6) + " MPa";
        info.append(title, params, values);
        const density = document.createElement("input");
        density.type = "number";
        density.step = "any";
        density.min = "0";
        density.setAttribute("aria-label", name + " ρ (kg/m³)");
        density.value = densities.get(key) ?? "";
        density.placeholder = "kg/m³";
        density.addEventListener("input", () => densities.set(key, density.value));
        const result = document.createElement("div");
        const mass = document.createElement("bdi"), verdict = document.createElement("span");
        result.append(mass, verdict);
        root.append(info, density, result);
        rows.append(root);
        candidates.push({ run, record, density, root, mass, verdict, name });
      }
    }
    invalidate();
  }

  function update(next, load, language) {
    runs = next;
    force = load;
    copy = language;
    if (form.hidden) return;
    const spans = new Set(runs.filter(run => run.parameters.loads_n.includes(load))
      .map(run => run.parameters.span_mm));
    const previous = Number(span.value);
    span.replaceChildren(...Array.from(spans, n => new Option(String(n), String(n))));
    if (spans.has(previous)) span.value = String(previous);
    draw();
  }

  function render(verdicts) {
    if (!Array.isArray(verdicts) || verdicts.length !== candidates.length ||
        !verdicts.every((v, i) => v?.job_id === candidates[i].record.job_id &&
          [v.over_tip, v.over_stress, v.lightest].every(b => typeof b === "boolean") &&
          (candidates[i].density.value ? Number.isFinite(v.mass_g) && v.mass_g > 0 : v.mass_g === null) &&
          (!v.lightest || (!v.over_tip && !v.over_stress && v.mass_g !== null)))) {
      throw new Error("Unexpected screening reply");
    }
    const feasible = verdicts.filter(v => !v.over_tip && !v.over_stress);
    const missing = feasible.some(v => v.mass_g === null);
    const winners = feasible.filter(v => v.lightest);
    if (Boolean(winners.length) !== Boolean(feasible.length && !missing)) {
      throw new Error("Incomplete screening verdict");
    }
    verdicts.forEach((v, index) => {
      const row = candidates[index];
      row.mass.textContent = v.mass_g === null ? "·" : reading(v.mass_g) + " g";
      const reason = [v.over_tip && "|uᵧ| ↑", v.over_stress && "σ ↑"].filter(Boolean).join(" · ");
      row.verdict.textContent = reason || (v.mass_g === null ? copy.needDensity :
        v.lightest ? copy.lightest : copy.meets);
      row.root.dataset.result = reason ? "over" : v.lightest ? "best" : "other";
    });
    status.textContent = copy.meets + ": " + feasible.length + " / " + verdicts.length +
      (missing ? " · " + copy.needDensity : "");
    if (winners.length) {
      status.append(" · " + copy.lightest + " ");
      for (const [index, v] of verdicts.entries()) {
        if (!v.lightest) continue;
        const { root, name } = candidates[index];
        const go = document.createElement("button");
        go.type = "button";
        go.dir = "ltr";
        go.textContent = name;
        go.addEventListener("click", () => {
          root.tabIndex = -1;
          root.focus({ preventScroll: true });
          root.scrollIntoView({ block: "center" });
        });
        status.append(go);
      }
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (rank.disabled || form.hidden) return;
    const request = ++revision;
    rank.disabled = true;
    status.textContent = "…";
    const limits = { force_n: force, span_mm: Number(span.value), max_tip_mm: tip.valueAsNumber,
      max_stress_mpa: stress.valueAsNumber };
    const pairs = [];
    for (const { run, record, density } of candidates) {
      if (pairs.at(-1)?.run_id !== run.run_id) {
        pairs.push({ run_id: run.run_id, parameters: run.parameters, samples: [] });
      }
      pairs.at(-1).samples.push({ job_id: record.job_id, tip_m: record.check.tip_uy_m,
        max_stress_pa: record.check.mechanics.max_stress.value,
        density_kg_m3: density.value ? density.valueAsNumber : null });
    }
    try {
      const reply = await invoke("screen_studies", { limits, pairs });
      if (request === revision) render(reply);
    } catch {
      if (request === revision) {
        invalidate();
        status.textContent = copy.screenError;
      }
    } finally {
      if (request === revision) rank.disabled = false;
    }
  });
  form.addEventListener("input", invalidate);
  span.addEventListener("change", draw);
  toggle.addEventListener("click", () => {
    setVisible(form.hidden);
    if (form.hidden) ++revision;
    else update(runs, force, copy);
  });

  function reset() {
    ++revision;
    setVisible(false);
    densities.clear();
    runs = candidates = [];
    span.replaceChildren();
    rows.replaceChildren();
    form.reset();
  }

  return { update, reset, suspend() { ++revision; setVisible(false); } };
}
