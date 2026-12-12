import type { readProjectAnalysis } from "./project-analysis-reader";

type Archive = ReturnType<typeof readProjectAnalysis>;
type Data = Record<string, unknown>;
type Reading = {
  jobId: string; actual: number; reference: number; passed: boolean;
};
type Pair = { force: number; designs: [Reading, Reading] };
type Parameters = {
  span_mm: number; width_mm: number; thickness_mm: number[]; youngs_gpa: number[]; loads_n: number[];
};
export type CantileverReview =
  | { state: "unavailable" }
  | { state: "checked"; parameters: Parameters; custom: boolean; pairs: Pair[]; passed: number; maxError: number; worker: string };

const study = "kyuubiki.cantilever-pilot/v1";
const customStudy = "kyuubiki.cantilever-pilot/v2";
const nominal: Parameters = { span_mm: 200, width_mm: 20, thickness_mm: [3, 4], youngs_gpa: [69, 69], loads_n: [0.5, 1, 2] };
const units = { x: "m", uy: "m", load_y: "N", youngs_modulus: "Pa", moment_of_inertia: "m^4" };
const mechanicsUnits = { max_stress: "Pa", max_moment: "N m", total_strain_energy: "J" };
const record = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const matches = (obj: unknown, values: Data) => record(obj) &&
  Object.keys(values).every(key => values[key] === obj[key]);
const near = (value: unknown, ref: number, absolute = 0) =>
  finite(value) && Math.abs(value - ref) <= absolute + 1e-9 * Math.abs(ref);

function validParameters(p: unknown): p is Parameters {
  const between = (v: unknown, min: number, max: number) => finite(v) && v >= min && v <= max;
  const list = (v: unknown, length: number, min: number, max: number): v is number[] =>
    Array.isArray(v) && v.length === length && v.every(n => between(n, min, max));
  if (!record(p) || Object.keys(p).length !== 5 || !between(p.span_mm, 10, 5000) || !between(p.width_mm, 1, 1000) ||
      !list(p.thickness_mm, 2, 0.1, 100) || !list(p.youngs_gpa, 2, 0.1, 1000) ||
      !list(p.loads_n, 3, 0.001, 10000)) return false;
  const [a, b] = p.thickness_mm, [ea, eb] = p.youngs_gpa, [low, mid, high] = p.loads_n;
  const span = Number(p.span_mm) / 1000, width = Number(p.width_mm) / 1000;
  const inScope = (t: number, e: number) => Number(p.span_mm) >= 10 * t &&
    4 * high * span ** 3 / (e * 1e9 * width * (t / 1000) ** 3) <= 0.05 * span;
  return (a !== b || ea !== eb) && low < mid && mid < high && inScope(a, ea) && inScope(b, eb);
}

function sameStudy(p: Parameters, other: unknown) {
  return validParameters(other) && p.span_mm === other.span_mm && p.width_mm === other.width_mm &&
    p.thickness_mm.every((t, i) => t === other.thickness_mm[i]) &&
    p.youngs_gpa.every((e, i) => e === other.youngs_gpa[i]) &&
    p.loads_n.every((f, i) => f === other.loads_n[i]);
}

type Beam = { span: number; width: number; modulus: number; t: number; force: number };

// The closed form only applies to this exact support, geometry and point load.
// Validate both the submitted model and the Agent echo, including the zero loads.
function nominalInput(data: unknown, { span, width, modulus, t, force }: Beam, jobId?: string): data is Data & { elements: Data[] } {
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

function checkCase(archive: Archive, run: string, worker: string, tag: unknown, p: Parameters,
  design: number, index: number): Reading | null {
  const force = p.loads_n[index], thickness = p.thickness_mm[design], t = thickness / 1000;
  const span = p.span_mm / 1000, width = p.width_mm / 1000, modulus = p.youngs_gpa[design] * 1e9;
  const beam = { span, width, modulus, t, force };
  const id = (tag === customStudy ? ["A", "B"][design] : "T" + thickness) + "-F" + (index + 1);
  const jobId = run + "-" + id;
  const job = archive.jobs.get(jobId), result = archive.results.get(jobId);
  if (!job || !matches(job, { simulation_case_id: id, status: "completed", has_result: true,
    thickness_mm: thickness, downward_force_n: force, worker_id: worker, run_id: run,
    study: tag, method: tag ? "solve_beam_1d" : undefined }) ||
    (tag === customStudy ? !sameStudy(p, job.parameters) : job.parameters !== undefined) ||
    !matches(job.units, units) || (tag && !matches(job.units, mechanicsUnits)) ||
    !nominalInput(job.input, beam, jobId) || !record(result) || !nominalInput(result.input, beam) ||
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
  const custom = first.study === customStudy;
  const marked = first.study === study || custom;
  if (!marked && !(typeof first.project_id === "string" && /^pilot-beam-\d+$/.test(first.project_id))) return null;
  const unavailable = { state: "unavailable" } as const;
  if (!marked && first.study !== undefined) return unavailable;
  const parameters = custom ? first.parameters : nominal;
  if (!validParameters(parameters) || (custom && sameStudy(parameters, nominal))) return unavailable;
  const run = first.run_id, worker = first.worker_id;
  if (archive.jobs.size !== 6 || archive.results.size !== 6 || typeof run !== "string" ||
      !/^beam-\d{1,39}$/.test(run) || first.project_id !== "pilot-" + run ||
      typeof worker !== "string" || !worker.trim() ||
      archive.resultRecords.some(row => row.status !== "completed" || row.worker_id !== worker)) return unavailable;
  const pairs: Pair[] = [];
  for (const [index, force] of parameters.loads_n.entries()) {
    const a = checkCase(archive, run, worker, first.study, parameters, 0, index);
    const b = checkCase(archive, run, worker, first.study, parameters, 1, index);
    if (!a || !b) return unavailable;
    pairs.push({ force, designs: [a, b] });
  }
  const readings = pairs.flatMap(pair => pair.designs);
  return { state: "checked", parameters, custom, pairs, worker, passed: readings.filter(row => row.passed).length,
    maxError: Math.max(...readings.map(row => Math.abs(row.actual - row.reference))) };
}
