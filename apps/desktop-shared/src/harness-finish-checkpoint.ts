import { changedGoal, type LimitChange } from "./harness-assessment.ts";
import {
  bookmark, dataProgram, handoffAt, inspectCheckpoint, type Bookmark, type Checkpoint, type Program, type FinishBudget,
} from "./harness-checkpoint.ts";
import { checkedOutcome, readTrial } from "./harness-decision.ts";
import { thermalLimits } from "./harness-thermal.ts";
import { harness, objectWith } from "./harness-tools.ts";

const prefixCount = handoffAt + 3;
const lastTrial = harness.maxSolves;
export const finishBaseRevision = 2 + lastTrial - handoffAt;
const programCount = prefixCount + 3 + 2 * (lastTrial - handoffAt);
const encoder = new TextEncoder();
const claimId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("harness:checkpoint_invalid");
}

// An accepted continuation needed at least its drivers and one proposal per
// additional solve. Missing transport receipts cannot be counted as free.
export function decisionBudget(raw: unknown, budget: FinishBudget, digest: string, firstCalls: number) {
  const {model, priorAttempts, ceiling, digest: recorded} = objectWith(raw,
    ["model", "priorAttempts", "ceiling", "digest"]);
  check(recorded === digest && /^[0-9a-f]{64}$/.test(digest) &&
    typeof model === "string" && !model.includes("://") && /^[\w][\w./:@+-]{0,127}$/.test(model) &&
    !/^(?:sk-|bearer|[a-f0-9]{32,}$)/i.test(model));
  if (priorAttempts !== budget.priorAttempts || ceiling !== budget.ceiling ||
      !Number.isSafeInteger(priorAttempts) || priorAttempts < firstCalls + 1 + lastTrial - handoffAt ||
      ceiling !== priorAttempts + 1 || ceiling > 12) throw Error("harness:decision_budget");
  return {digest, priorAttempts, ceiling, model};
}

// Copy only persisted fields, in digest order, before the first asynchronous read.
function snapshot(raw: unknown): Program[] {
  check(Array.isArray(raw) && raw.length === programCount);
  return Array.from({length: programCount}, (_, i) => {
    const {name, source} = objectWith(raw[i], ["name", "source"]);
    const limit = i === 0 ? 65536 : 8192;
    check(typeof name === "string" && typeof source === "string" && source.length <= limit &&
      source.trim() && !/[\0\uD800-\uDFFF]/u.test(source) && encoder.encode(source).length <= limit);
    return {name, source};
  });
}

// Only host-written data records have a literal format. Round-trip both JSON
// layers so a duplicate field or a second expression cannot be silently lost.
function literal({name, source}: Program) {
  const entry = "fn main() = ";
  check(source.startsWith(entry));
  const json: unknown = JSON.parse(source.slice(entry.length));
  check(typeof json === "string");
  const value: unknown = JSON.parse(json);
  check(value && typeof value === "object" && !Array.isArray(value) &&
    dataProgram(name, value).source === source);
  return value as Record<string, unknown>;
}

function readClaim(program: Program, ref: Bookmark, original: string) {
  const raw = literal(program);
  const amended = Object.hasOwn(raw, "change");
  const {claim, after, digest, change} = objectWith(raw,
    amended ? ["claim", "after", "digest", "change"] : ["claim", "after"]);
  check(typeof claim === "string" && claimId.test(claim) && after === handoffAt);
  if (!amended) return {goal: original};
  check(digest === ref.digest);
  return {goal: changedGoal(original, change), change: change as LimitChange};
}

// The bookmark covers the original visit only. The full digest identifies the
// unselected archive for separate readback; it does not authenticate a job.
export async function inspectFinishCheckpoint(
  raw: unknown, methods: string[], agents: string[], expected: Bookmark,
): Promise<{
  programs: Program[]; data: Checkpoint; ref: Bookmark; change?: LimitChange; goal: string; digest: string;
}> {
  try {
    const programs = snapshot(raw);
    const reference = bookmark(expected);
    check(Array.isArray(methods) && Array.isArray(agents));
    const tools = methods.slice(), workers = agents.slice();
    literal(programs[0]);
    const {data, ref} = await inspectCheckpoint(programs.slice(0, prefixCount), tools, workers, reference);
    let index = prefixCount;
    function take(name: string) {
      const program = programs[index++];
      check(program.name === "Study-" + name + ".lese");
      return program;
    }

    const amendment = readClaim(take("resumed"), ref, data.goal);
    take("next-activate");
    take("next-observe");
    const limits = thermalLimits(amendment.goal);
    for (let n = handoffAt + 1; n <= lastTrial; n++) {
      take("trial-" + n);
      const {trial, jobId, versionId, modelId, projectId, workerId, metrics, readings, inspected, ...recipe} =
        literal(take("receipt-" + n));
      const input = readTrial(recipe, tools, data.history, limits);
      const row = checkedOutcome({trial, jobId, versionId, modelId, projectId, workerId, metrics, readings},
        input, data.history, workers);
      check(JSON.stringify(input.inspect) === JSON.stringify(inspected));
      if (input.inspect) row.inspected = input.inspect.slice();
      data.history.push(row);
    }
    check(index === programs.length && data.history.length === lastTrial);
    const hash = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(programs)));
    const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
    return {programs, data, ref, ...amendment, digest};
  } catch {
    throw Error("harness:checkpoint_invalid");
  }
}
