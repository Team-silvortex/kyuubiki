const pairs = ["A", "B"];

export function sameParameters(p, q) {
  return p && q && p.span_mm === q.span_mm && p.width_mm === q.width_mm &&
    ["thickness_mm", "youngs_gpa", "loads_n"].every(key => Array.isArray(q[key]) &&
      p[key].length === q[key].length && p[key].every((v, i) => v === q[key][i]));
}

export function studyCases(parameters, nominal) {
  return pairs.flatMap((label, index) => parameters.loads_n.map((force, i) => {
    const t = parameters.thickness_mm[index];
    return { label, t, force, id: (nominal ? "T" + t : label) + "-F" + (i + 1) };
  }));
}

export function bindStudyDesigns(dialog, refresh) {
  const fieldset = dialog.querySelector("#study-parameters");
  const fields = Array.from(fieldset.querySelectorAll("input"));
  const [span, width, ta, ea, tb, eb, f1, f2, f3] = fields;
  const read = () => ({
    span_mm: span.valueAsNumber, width_mm: width.valueAsNumber,
    thickness_mm: [ta.valueAsNumber, tb.valueAsNumber],
    youngs_gpa: [ea.valueAsNumber, eb.valueAsNumber],
    loads_n: [f1.valueAsNumber, f2.valueAsNumber, f3.valueAsNumber],
  });
  const nominal = read();
  const issue = dialog.querySelector("#study-issue");
  fieldset.addEventListener("input", refresh);
  dialog.querySelector("#study-reset").addEventListener("click", () => {
    for (const field of fields) field.value = field.defaultValue;
    refresh();
    span.focus();
  });

  function valid(copy) {
    issue.textContent = "";
    for (const field of fields) field.removeAttribute("aria-invalid");
    function invalid(message, ...affected) {
      for (const field of affected) field.setAttribute("aria-invalid", "true");
      issue.textContent = message;
      return false;
    }
    const bad = fields.find(el => !el.validity.valid || !Number.isFinite(el.valueAsNumber));
    if (bad) return invalid(copy.range + ": " + bad.min + " … " + bad.max, bad);
    const p = read();
    const [low, mid, high] = p.loads_n;
    if (!(low < mid && mid < high)) return invalid("F₁ < F₂ < F₃", f1, f2, f3);
    if (ta.valueAsNumber === tb.valueAsNumber && ea.valueAsNumber === eb.valueAsNumber) {
      return invalid(copy.different, tb, eb);
    }
    for (const [i, t] of p.thickness_mm.entries()) {
      if (p.span_mm < 10 * t) return invalid(pairs[i] + ": L ≥ 10 t", span, i ? tb : ta);
      const length = p.span_mm / 1000;
      const tip = 4 * high * length ** 3 / (p.youngs_gpa[i] * 1e9 * (p.width_mm / 1000) * (t / 1000) ** 3);
      if (tip > length * 0.05) {
        return invalid(pairs[i] + ": " + copy.limit + " · |uᵧ| ≤ 5% L", i ? tb : ta, i ? eb : ea, f3);
      }
    }
    return true;
  }

  function display(p) {
    fieldset.hidden = Boolean(p);
    fieldset.disabled = Boolean(p);
    dialog.querySelector("table").hidden = !p;
    dialog.querySelector(".study-facts").textContent = p
      ? ["L = " + p.span_mm + " mm · b = " + p.width_mm + " mm",
        ...pairs.map((name, i) => name + " · t = " + p.thickness_mm[i] + " mm · E = " + p.youngs_gpa[i] + " GPa")].join("\n")
      : "";
  }

  function fill(p) {
    const values = [p.span_mm, p.width_mm, p.thickness_mm[0], p.youngs_gpa[0],
      p.thickness_mm[1], p.youngs_gpa[1], ...p.loads_n];
    fields.forEach((field, i) => { field.value = String(values[i]); });
  }

  return { read, valid, display, nominal, fill };
}
