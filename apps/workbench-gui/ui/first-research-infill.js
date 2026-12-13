import { scenarioKey } from "./first-research-variation.js";

export const noVariation = {youngs_pct: [0, 0], density_pct: [0, 0], load_pct: 0};
const um = mm => Math.round(mm * 1000);
const ordered = points => Array.isArray(points) &&
  points.every((n, i) => Number.isInteger(n) && (!i || n > points[i - 1]));

export function identical(a, b) {
  if (!a || typeof a !== "object") return a === b;
  return Boolean(b && typeof b === "object" && Array.isArray(a) === Array.isArray(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.hasOwn(b, k) && identical(a[k], b[k])));
}

export function checkedProposal(reply, input) {
  if (!identical(input, reply?.input)) return false;
  const {sampled_um: sampled, plan: p, max_mass_g: cap} = input;
  const points = reply.points_um;
  const lo = um(p.min_mm), hi = um(p.max_mm), step = um(p.step_mm);
  if ((cap !== null && !(Number.isFinite(cap) && cap > 0)) || step < 1 ||
      !ordered(sampled) || sampled.length > 30 || sampled[0] !== lo || sampled.at(-1) !== hi ||
      !ordered(points) || points.length > 4 ||
      points.some(t => t <= lo || t >= hi || sampled.includes(t))) return false;
  for (let t = lo; t <= hi; t += step) if (!sampled.includes(t)) return false;
  const runs = new Set(points.flatMap(t => [t, scenarioKey(t - um(input.tolerance_mm), input.variation)]));
  return reply.solves === 6 * runs.size;
}

// A preview is local arithmetic. Only the explicit button hands the checked
// plan to the existing study lease, directory chooser and cancellation path.
export async function proposeInfill(result, s, limits, copy, invoke, current, run) {
  const [mass, max_tip_mm, max_stress_mpa] = limits;
  const input = {
    plan: {...s.plan, max_tip_mm, max_stress_mpa},
    variation: s.variation ?? noVariation,
    tolerance_mm: s.tolerance_mm ?? 0,
    max_mass_g: Number.isFinite(mass) ? mass : null,
    sampled_um: s.candidates.filter(c => c.material === "A").map(c => um(c.thickness_mm)).sort((a, b) => a - b),
  };
  const preview = document.createElement("div");
  preview.className = "infill-preview";
  preview.textContent = "…";
  result.append(preview);
  try {
    const proposal = await invoke("study_infill_plan", {input});
    if (!current()) return;
    if (!checkedProposal(proposal, input)) throw new Error(copy.screenError);
    if (!proposal.solves) {
      preview.textContent = copy.noInfill;
      return;
    }
    const info = document.createElement("bdi");
    info.dir = "ltr";
    info.textContent = "t · " + proposal.points_um.map(t => t / 1000).join(" / ") + " mm · " +
      copy.solves + ": " + proposal.solves;
    const action = document.createElement("button");
    action.id = "infill-run";
    action.type = "button";
    action.textContent = copy.runInfill;
    action.disabled = !run;
    action.onclick = () => { if (current() && action.isConnected && run) run(proposal); };
    preview.replaceChildren(info, action);
    if (!run) preview.append(copy.unavailable);
  } catch {
    if (current()) preview.textContent = copy.screenError;
  }
}
