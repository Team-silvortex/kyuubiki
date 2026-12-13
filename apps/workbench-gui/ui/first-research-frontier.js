// The native frontier covers all sampled pairs, including originally failed
// ones. Upper bounds on these same objectives can only remove frontier points.
export const rankedMass = row => row.envelope?.max_mass_g ?? row.mass_g;
const metrics = [rankedMass, row => row.peak_tip_mm, row => row.peak_stress_mpa];

export function checkedFrontier(rows, indices) {
  if (!Array.isArray(indices) || !indices.length || indices.length > rows.length) return false;
  const front = new Set(indices);
  if (front.size !== indices.length || !indices.every(i => Number.isInteger(i) && i >= 0 && i < rows.length)) {
    return false;
  }
  // Check coverage as well as mutual non-dominance. A missing row is only
  // justified by a strictly better member, never by an exact objective tie.
  return rows.every((row, i) => front.has(i) !== indices.some(j =>
    metrics.every(metric => metric(rows[j]) <= metric(row)) &&
    metrics.some(metric => metric(rows[j]) < metric(row))));
}

function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

export function drawFrontier(result, rows, indices, limits, copy, inspect) {
  const eligible = row => metrics.every((metric, i) => metric(row) <= limits[i]);
  const points = indices.filter(i => eligible(rows[i])).sort((a, b) => {
    for (const metric of metrics) {
      const diff = metric(rows[a]) - metric(rows[b]);
      if (diff) return diff;
    }
    return a - b;
  });
  const count = node("div");
  count.className = "pareto-count";
  count.append(node("span", copy.meets + ": " + rows.filter(eligible).length + " / " + rows.length),
    node("span", "Pareto: " + points.length));
  result.replaceChildren(count);
  if (!points.length) {
    const empty = node("p", copy.noPoints);
    empty.className = "sweep-over";
    result.append(empty);
    return false;
  }
  const table = node("table");
  table.dir = "ltr";
  table.setAttribute("aria-label", copy.frontier);
  const head = table.createTHead().insertRow();
  for (const label of ["A/B · t (mm)", "mₘₐₓ (g)", "|uᵧ|ₘₐₓ (mm)", "σₘₐₓ (MPa)"]) {
    const th = node("th", label);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  const minima = metrics.map(metric => Math.min(...points.map(i => metric(rows[i]))));
  for (const i of points) {
    const row = rows[i], tr = body.insertRow();
    const title = node("th");
    title.scope = "row";
    const label = row.material + " · " + row.thickness_mm;
    const pick = node("button", label + " ›");
    pick.type = "button";
    pick.setAttribute("aria-label", label + " mm · " + copy.budget);
    pick.addEventListener("click", () => inspect(i));
    title.append(pick);
    tr.append(title);
    metrics.forEach((metric, j) => {
      const value = metric(row), cell = tr.insertCell();
      cell.title = String(value);
      cell.textContent = Number(value.toPrecision(7));
      if (value === minima[j]) cell.className = "pareto-min";
    });
  }
  const list = node("div");
  list.className = "pareto-list";
  list.append(table);
  result.append(list);
  return true;
}
