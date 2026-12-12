import type { readProjectAnalysis } from "./project-analysis-reader";

type Archive = ReturnType<typeof readProjectAnalysis>;
type Data = Record<string, unknown>;
type Reading = {
  jobId: string; actual: number; reference: number; passed: boolean;
};
type Pair = { force: number; thin: Reading; thick: Reading };
export type CantileverReview =
  | { state: "unavailable" }
  | { state: "checked"; pairs: Pair[]; passed: number; maxError: number; worker: string };

const study = "kyuubiki.cantilever-pilot/v1";
const span = 0.2, width = 0.02, modulus = 69e9;
const loads = [0.5, 1, 2];
const units = { x: "m", uy: "m", load_y: "N", youngs_modulus: "Pa", moment_of_inertia: "m^4" };
const mechanicsUnits = { max_stress: "Pa", max_moment: "N m", total_strain_energy: "J" };
const record = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const matches = (obj: unknown, values: Data) => record(obj) &&
  Object.keys(values).every(key => values[key] === obj[key]);
const near = (value: unknown, ref: number, absolute = 0) =>
  finite(value) && Math.abs(value - ref) <= absolute + 1e-9 * Math.abs(ref);

// The closed form only applies to this exact support, geometry and point load.
// Validate both the submitted model and the Agent echo, including the zero loads.
function nominalInput(data: unknown, t: number, force: number, jobId?: string): data is Data & { elements: Data[] } {
  if (!record(data) || !Array.isArray(data.nodes) || data.nodes.length !== 3 ||
      !Array.isArray(data.elements) || data.elements.length !== 2 ||
      Object.keys(data).length !== (jobId ? 3 : 2) || data.job_id !== jobId) return false;
  const ids = ["clamp", "mid", "tip"];
  return data.nodes.every((node, i) => record(node) && Object.keys(node).length === 6 &&
    matches(node, { id: ids[i], x: span * i / 2, load_y: i === 2 ? -force : 0, moment_z: 0,
      fix_y: i === 0, fix_rz: i === 0 })) &&
    data.elements.every((el, i) => record(el) && Object.keys(el).length === 7 &&
      matches(el, { id: "span-" + i, node_i: i, node_j: i + 1, distributed_load_y: 0, youngs_modulus: modulus }) &&
      section(el.moment_of_inertia, width * t * t * t / 12) && section(el.section_modulus, width * t * t / 6));
}

function section(value: unknown, expected: number) {
  return finite(value) && Math.abs(value - expected) <= 4 * Number.EPSILON * expected;
}

function checkCase(archive: Archive, run: string, worker: string, marked: boolean,
  thickness: number, index: number): Reading | null {
  const force = loads[index], t = thickness / 1000;
  const id = "T" + thickness + "-F" + (index + 1);
  const jobId = run + "-" + id;
  const job = archive.jobs.get(jobId), result = archive.results.get(jobId);
  if (!job || !matches(job, { simulation_case_id: id, status: "completed", has_result: true,
    thickness_mm: thickness, downward_force_n: force, worker_id: worker, run_id: run,
    study: marked ? study : undefined, method: marked ? "solve_beam_1d" : undefined }) ||
    !matches(job.units, units) || (marked && !matches(job.units, mechanicsUnits)) ||
    !nominalInput(job.input, t, force, jobId) || !record(result) || !nominalInput(result.input, t, force) ||
    !Array.isArray(result.nodes) || result.nodes.length !== 3) return null;
  const echo = result.input;
  if (!job.input.elements.every((element, i) => matches(echo.elements[i], element))) return null;
  const nodes: unknown[] = result.nodes;
  const [clamp, mid, tip] = ["clamp", "mid", "tip"].map((id, i) => {
    const node = nodes.find(v => matches(v, { id, x: span * i / 2 }));
    return record(node) ? node.uy : undefined;
  });
  if (!finite(tip) || !finite(mid) || !finite(clamp) || !finite(result.max_moment) ||
      !finite(result.max_stress) || !finite(result.total_strain_energy)) return null;
  // Recompute in SI, before any display rounding. Never trust a saved verdict.
  const reference = -4 * force * span ** 3 / (modulus * width * t ** 3);
  const passed = near(tip, reference, 1e-12) && near(mid, reference * 5 / 16, 1e-12) && near(clamp, 0, 1e-12) &&
    near(result.max_moment, force * span) && near(result.max_stress, 6 * force * span / (width * t ** 2)) &&
    near(result.total_strain_energy, -force * reference / 2);
  return { jobId, actual: tip, reference, passed };
}

export function readCantileverReview(archive: Archive): CantileverReview | null {
  const first = archive.jobs.values().next().value;
  if (!first) return null;
  // The original Linux archive predates the study tag. It uses the same pilot ID and SI inputs.
  const marked = first.study === study;
  if (!marked && !(typeof first.project_id === "string" && /^pilot-beam-\d+$/.test(first.project_id))) return null;
  const unavailable = { state: "unavailable" } as const;
  const run = first.run_id, worker = first.worker_id;
  if (archive.jobs.size !== 6 || archive.results.size !== 6 || typeof run !== "string" ||
      !/^beam-\d{1,39}$/.test(run) || first.project_id !== "pilot-" + run ||
      typeof worker !== "string" || !worker.trim() ||
      archive.resultRecords.some(row => row.status !== "completed" || row.worker_id !== worker)) return unavailable;
  const pairs: Pair[] = [];
  for (const [index, force] of loads.entries()) {
    const thin = checkCase(archive, run, worker, marked, 3, index);
    const thick = checkCase(archive, run, worker, marked, 4, index);
    if (!thin || !thick) return unavailable;
    pairs.push({ force, thin, thick });
  }
  const readings = pairs.flatMap(pair => [pair.thin, pair.thick]);
  return { state: "checked", pairs, worker, passed: readings.filter(row => row.passed).length,
    maxError: Math.max(...readings.map(row => Math.abs(row.actual - row.reference))) };
}
