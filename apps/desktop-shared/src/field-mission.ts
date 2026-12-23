// Two pre-approved boundary goals, not a general-purpose study dispatcher.
export type FieldGoal = "free_potential" | "prescribed_potentials";
export const fieldMission = {
  path: "/research/field?newProject=blank&study=field-script",
  protocol: "kyuubiki.field-lese/v1",
  programs: ["inspect", "read", "entry", "project", "save", "solve", "electric_transfer", "heat_transfer"],
  modelLimit: 11,
  reuse: ["read", "save", "solve"],
} as const;

export type FieldReading = { metric: string; peak: number };
export type FieldRow = {
  projectId: string; modelId: string; versionId: string; jobId: string;
  kind: string; workerId: string; reading: FieldReading;
};

const sequence = ["entry", "project", "save", "solve", "electric_transfer",
  "save", "solve", "heat_transfer", "save", "solve"] as const;
export type FieldStage = typeof sequence[number];
const button = {project:"create_project", save:"save_model", solve:"run_solver"} as const;
export const fieldMetrics = ["max_electric_field", "max_temperature", "max_stress"] as const;

export function fieldPlan(goal: unknown) {
  if (goal !== "free_potential" && goal !== "prescribed_potentials") throw Error("field:goal");
  const free = goal === "free_potential";
  const shape = free ? "triangle" : "quad";
  const stages = free ? sequence.slice() : sequence.slice(0,8);
  const kinds = ["electrostatic", "heat", "thermal"].map(prefix => prefix + "_plane_" + shape + "_2d");
  const maxJobs = free ? 3 : 2;
  return {goal, shape, kinds, stages, maxJobs} as const;
}
type Plan = ReturnType<typeof fieldPlan>;

function ensure(value: unknown): asserts value {
  if (!value) throw Error("field:unconfirmed");
}
const identity = /^[a-zA-Z0-9_-]{1,160}$/;
export function verifyFieldRow(row:FieldRow, plan:Plan, prior:readonly FieldRow[], agents:readonly string[], read:FieldReading) {
  const index = prior.length;
  ensure(index < plan.maxJobs && row?.kind === plan.kinds[index] &&
    [row.projectId,row.modelId,row.versionId,row.jobId].every(v => typeof v === "string" && identity.test(v)) &&
    prior.every(p => p.projectId === row.projectId && p.modelId !== row.modelId &&
      p.versionId !== row.versionId && p.jobId !== row.jobId) &&
    agents.some(id => row.workerId === "rust-agent-rpc@" + id) &&
    read?.metric === fieldMetrics[index] && Number.isFinite(read.peak) &&
    (index === 1 || read.peak >= 0) && row.reading?.metric === read.metric && row.reading.peak === read.peak);
  return {projectId: row.projectId, modelId: row.modelId, versionId: row.versionId, kind: row.kind,
    jobId: row.jobId, workerId: row.workerId, reading: {metric: read.metric, peak: read.peak}};
}

type Phase = "before" | "action" | "after";
type Evidence = {
  phase:string; nonce:string; selected?:string; choices?:{shape:string;free:number;fixed:number}[];
  from?:string; to?:string; objective?:string; boundary?:{free:number;fixed:number};
  step?:string; studyKind?:string; reading?:FieldReading;
};

// Build model input from validated scalar observations only. Never forward
// identifiers, opaque receipts, nonces or arbitrary Workbench strings.
export function fieldEvidence(plan:Plan, index:number, phase:Phase, proof:Evidence) {
  const stage = plan.stages[index];
  const offset = index < 5 ? 0 : index < 8 ? 1 : 2;
  const kind = plan.kinds[offset];
  const ready = phase === "before";
  const after = phase === "after";
  ensure(stage && typeof proof?.nonce === "string" && /^[0-9a-f-]{36}$/.test(proof.nonce));
  if (stage === "entry") {
    const choices = proof.choices;
    ensure(Array.isArray(choices) && choices.length === 2 && ["triangle","quad"].every((shape,i) =>
      choices[i]?.shape === shape && choices[i].fixed === (i ? 4 : 2) && choices[i].free === (i ? 0 : 1)));
    ensure(proof.phase === (ready ? "options" : after ? "selected" : "prepared") &&
      proof.selected === (ready ? undefined : plan.shape));
    return {buttons:["choose_triangle","choose_quad"],choices: choices.map(({shape,fixed,free}) => ({shape,fixed,free}))};
  }
  if (stage === "electric_transfer" || stage === "heat_transfer") {
    const heat = stage === "heat_transfer";
    const hold = heat && plan.maxJobs === 2;
    ensure(proof.from === kind && proof.to === plan.kinds[offset+1] &&
      proof.phase === (ready ? "ready" : after ? (hold ? "held" : "draft") : (hold ? "hold_requested" : "prepared")));
    if (heat) {
      ensure(proof.objective === "free_temperature_response" &&
        proof.boundary?.free === (hold ? 0 : 1) && proof.boundary.fixed === (hold ? 4 : 2));
      return {kind, boundary:{free:proof.boundary.free,fixed:proof.boundary.fixed},
        buttons:hold ? ["hold_projection"] : ["prepare_projection","hold_projection"]};
    }
    ensure(proof.objective === undefined && proof.boundary === undefined);
    return {kind, buttons:["prepare_projection"]};
  }
  ensure(proof.step === stage && proof.studyKind === kind &&
    proof.phase === (ready ? "ready" : after ? "confirmed" : "prepared"));
  ensure((stage === "solve" && after) === (proof.reading !== undefined));
  return {kind, buttons:[button[stage]]};
}

export function fieldStepTitle(stage:FieldStage, zh:boolean) {
  const names = {
    entry:["Choose boundary","选取边界条件"], project:["Create project","新建项目"],
    save:["Save input","保存输入"], solve:["Solve and verify","求解并核对"],
    electric_transfer:["Transfer to heat","传递至热场"], heat_transfer:["Check free temperatures","检查温度自由度"],
  };
  return names[stage][Number(zh)];
}

export function fieldValue(reading:FieldReading) {
  const i = fieldMetrics.indexOf(reading.metric as typeof fieldMetrics[number]);
  ensure(i >= 0 && Number.isFinite(reading.peak));
  const value = i === 2 ? reading.peak / 1e6 : reading.peak;
  return ["|E|","T","σ"][i] + " = " + Number(value.toPrecision(7)) + [" V/m"," K"," MPa"][i];
}
