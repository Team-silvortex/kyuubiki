import { checkTrussBrief } from "./shared/truss-study.js";
import { trussCopy } from "./shared/truss-study-copy.js";
import { studyPlan } from "./hub-study-plan.js";

export function readTrussBrief(byId, onError) {
  const value = id => byId("truss-" + id).value;
  try {
    const vector = line => line.split(/[,，]/).map(s =>
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s.trim()) ? Number(s) : NaN);
    const forcesN = value("forces").trim().split(/\r?\n/).map(vector);
    const point = value("point").trim(), modulus = value("modulus").trim();
    const [loadPointMm,...others] = point ? point.split(/\r?\n/).map(vector) : [];
    if (byId("truss-modulus").validity?.badInput) throw Error("stiffness");
    return checkTrussBrief({ spanMm:Number(value("span")),displacementMm:Number(value("move")),
      stressMPa:Number(value("stress")),calls:Number(value("calls")),forcesN,
      ...(loadPointMm && {loadPointMm}), ...(others.length && {otherJointsMm:others}),
      ...(modulus && {modulusGPa:Number(modulus)}) });
  } catch (error) { onError?.(error.message); return null; }
}

export function describeTruss(byId,language,common) {
  const t = trussCopy(language);
  let invalid = t.invalid;
  const b = readTrussBrief(byId, code => {
    invalid = code === "loadPoint" ? t.badPoint : code === "stiffness" ? t.badModulus : t.invalid;
  });
  byId("truss-origin").textContent = t.origin;
  for (const key of ["point","modulus"]) byId("truss-" + key).placeholder = t.auto;
  for (const key of ["title","intro"]) byId(key).textContent = t[key];
  byId("kicker").textContent = t.open;
  byId("goal-label").textContent = t.goal;
  byId("goal").placeholder = t.hint;
  for (const [key,unit] of [["span","mm"],["move","mm"],["stress","MPa"],["point","mm"],["modulus","GPa"]])
    byId("truss-" + key + "-label").textContent = t[key] + " · " + unit;
  byId("truss-calls-label").textContent = common["rounds-label"];
  byId("truss-forces-label").textContent = t.forces;
  byId("spec").textContent = t.caution;
  const plan = b && studyPlan("truss", {brief:b,boot:byId("start-local").checked});
  byId("scope").textContent = !plan ? invalid : t.calls + " ≤ " + plan.calls + " · " + t.jobs + " ≤ " +
    plan.jobs + " · " + t.scope + (plan.allowStart ? " · " + common["start-label"] : "");
}
