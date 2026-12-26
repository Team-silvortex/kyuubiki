import type { WorkflowGraphDefinition as Graph, WorkflowGraphJobResult as Result } from "@/lib/api/workflow-types";
import { executionGraph } from "./workflow-executable";

export type GraphPair = { before: Graph; after: Graph };
export function trialInputs(graph: Graph) {
  return graph.nodes.filter((node) => node.kind === "input").map((node) => node.id).sort();
}

// JSON.parse accepts 1e999 as Infinity; the HTTP encoder would silently turn it into null.
export function validInput(value: unknown, depth = 0): boolean {
  if (depth > 128 || value === undefined) return false;
  if (value === null) return depth > 0;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "object") return Object.values(value).every((v) => validInput(v, depth + 1));
  return typeof value === "boolean" || typeof value === "string";
}

export function inputContract(graph: Graph) {
  return JSON.stringify(graph.nodes.filter((n) => n.kind === "input").map((n) =>
    [n.id, (n.outputs ?? []).map((p) => [p.id, p.artifact_type, p.dataset_value])])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
}

export function gatePreflight(items: GraphPair[], program: GateProgram) {
  checkProgram(program);
  if (!items.length || items.length * program.cases.length > 128) throw Error("gateSize");
  const contract = inputContract(items[0].before);
  const keys = JSON.stringify(trialInputs(items[0].before));
  if (program.cases.some((c) => JSON.stringify(Object.keys(c.inputs).sort()) !== keys)) throw Error("gateInputs");
  for (const item of items) {
    if (!item.before.id?.trim() || item.before.id !== item.after.id) throw Error("gateInputs");
    if (inputContract(item.before) !== contract || inputContract(item.after) !== contract) throw Error("gateInputs");
    const conditions = new Set<string>();
    for (const graph of [item.before, item.after]) {
      const channels = new Set<string>();
      for (const node of graph.nodes) {
        if (node.kind === "condition") conditions.add(node.id);
        const ports = node.kind === "solve" ? node.outputs : node.kind === "output" ? node.inputs : [];
        for (const port of ports ?? []) channels.add(node.id + "." + port.id);
      }
      if (program.metrics.some((m) => !channels.has(m.artifact))) throw Error("gateChannel");
    }
    if (program.allowBranchChanges.some((id) => !conditions.has(id))) throw Error("gateBranch");
  }
}

export function regressionSuite(items: GraphPair[], program: GateProgram) {
  gatePreflight(items, program);
  return {
    schema_version: "kyuubiki.workflow-regression-suite/v1",
    program,
    workflows: items.map(({ before, after }) => ({ before: executionGraph(before), after: executionGraph(after) })),
  };
}

export type Limit = { artifact: string; path: string; absolute: number; relativePercent: number };
export type GateProgram = {
  version: 1;
  metrics: Limit[];
  allowBranchChanges: string[];
  cases: { name: string; inputs: Record<string, unknown> }[];
};

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const fields = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  object(v) && Object.keys(v).length === keys.length && keys.every((key) => Object.hasOwn(v, key));
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v === v.trim() && v.length <= 512 && [...v].length <= 256;
const tolerance = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

export function checkProgram(value: unknown): GateProgram {
  if (!fields(value, ["version", "metrics", "allowBranchChanges", "cases"]) || value.version !== 1) throw Error("version");
  const { metrics, allowBranchChanges, cases } = value;
  if (!Array.isArray(metrics) || !metrics.length || metrics.length > 32) throw Error("metrics");
  const seen = new Set<string>();
  for (const [i, rule] of metrics.entries()) {
    if (!fields(rule, ["artifact", "path", "absolute", "relativePercent"]) || !text(rule.artifact)
      || !text(rule.path) || !/^\/(?:[^~/]|~[01]|\/)+$/.test(rule.path) || rule.path.split("/").length > 33
      || !tolerance(rule.absolute) || !tolerance(rule.relativePercent)
      || seen.has(JSON.stringify([rule.artifact, rule.path]))) throw Error("metrics[" + i + "]");
    seen.add(JSON.stringify([rule.artifact, rule.path]));
  }
  if (!Array.isArray(allowBranchChanges) || allowBranchChanges.length > 128 ||
    allowBranchChanges.some((v) => !text(v) || v === "*") || new Set(allowBranchChanges).size !== allowBranchChanges.length)
    throw Error("allowBranchChanges");
  if (!Array.isArray(cases) || !cases.length || cases.length > 32) throw Error("cases");
  const names = new Set<string>();
  for (const [i, c] of cases.entries()) {
    if (!fields(c, ["name", "inputs"]) || !text(c.name) || names.has(c.name) || !object(c.inputs)
      || !Object.values(c.inputs).every((v) => validInput(v))) throw Error("cases[" + i + "]");
    names.add(c.name);
  }
  if (new TextEncoder().encode(JSON.stringify(value)).length > 262144) throw Error("size");
  return value as GateProgram;
}

export type Check = {
  kind: "metric" | "missing" | "branch" | "decision" | "contract";
  field: string; pass: boolean; count?: number; path?: string; before?: number | string; after?: number | string;
  difference?: number; allowed?: number;
};

// Evaluate raw paired values before the inspector reduces arrays to a single row.
// The largest absolute delta need not be the worst tolerance violation.
function measure(rule: Limit, a: unknown, b: unknown): Check {
  const encoded = rule.path.slice(1).split("/");
  const tokens = encoded.map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));
  const field = rule.artifact + rule.path;
  let count = 0, worst = -Infinity, visited = 0;
  let sample: Partial<Check> = {};
  function walk(x: unknown, y: unknown, depth: number, path: string): boolean {
    if (++visited > 2_000_000) return false;
    if (depth === tokens.length) {
      if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return false;
      const difference = Math.abs(y - x);
      const allowed = rule.absolute + Math.abs(x) * (rule.relativePercent / 100);
      if (!Number.isFinite(difference) || !Number.isFinite(allowed)) return false;
      count++;
      if (difference - allowed > worst) {
        worst = difference - allowed;
        sample = { path, before: x, after: y, difference, allowed };
      }
      return true;
    }
    const token = tokens[depth];
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length || !x.length) return false;
      if (token === "*") {
        for (let i = 0; i < x.length; i++) if (!walk(x[i], y[i], depth + 1, path + "/" + i)) return false;
        return true;
      }
      if (!/^(0|[1-9]\d*)$/.test(token) || Number(token) >= x.length) return false;
      return walk(x[Number(token)], y[Number(token)], depth + 1, path + "/" + token);
    }
    return object(x) && object(y) && Object.hasOwn(x, token) && Object.hasOwn(y, token)
      && walk(x[token], y[token], depth + 1, path + "/" + encoded[depth]);
  }
  if (!walk(a, b, 0, "") || !count) return { kind: "missing", field, pass: false };
  return { kind: "metric", field, count, pass: worst <= 0, ...sample };
}

// Mirrors WorkflowCondition.select_output, including graphs with positional ports.
function chosen(ports: { id: string }[], predicate: boolean) {
  return (ports.find((p) => p.id === String(predicate) || p.id === "if_" + predicate)
    ?? ports[predicate ? 0 : 1] ?? ports[0])?.id;
}

export function inspectWorkflowResult(graph: Graph, result: Result) {
  const completed = new Set(result.completed_nodes), skipped = new Set(result.skipped_nodes);
  const branches = new Map<string, string>();
  const artifacts = new Map<string, string>();
  const decisions = new Map<string, NonNullable<Result["branch_decisions"]>[number]>();
  const errors: Check[] = [];
  if (completed.size !== result.completed_nodes.length || skipped.size !== (result.skipped_nodes ?? []).length ||
    [...completed].some((id) => skipped.has(id)))
    errors.push({ kind: "contract", field: "node_status", pass: false });
  function invalid(id: string) { errors.push({ kind: "decision", field: id, pass: false }); }
  for (const decision of result.branch_decisions ?? []) {
    if (decisions.has(decision.node_id)) invalid(decision.node_id);
    decisions.set(decision.node_id, decision);
  }
  for (const node of graph.nodes) {
    if (node.kind === "condition") {
      const d = decisions.get(node.id);
      if (completed.has(node.id) && !skipped.has(node.id) && d && typeof d.predicate_result === "boolean"
        && typeof d.chosen_output === "string" && chosen(node.outputs ?? [], d.predicate_result) === d.chosen_output) {
        branches.set(node.id, d.chosen_output + " (" + d.predicate_result + ")");
      } else if (skipped.has(node.id) && !completed.has(node.id) && !d) {
        branches.set(node.id, "—");
      } else invalid(node.id);
      decisions.delete(node.id);
    }
    if (node.kind !== "solve" && node.kind !== "output") continue;
    for (const port of (node.kind === "solve" ? node.outputs : node.inputs) ?? []) {
      const key = node.id + "." + port.id;
      const contract = JSON.stringify([node.id, node.kind, node.operator_id, port.id, port.artifact_type, port.dataset_value]);
      artifacts.set(key, completed.has(node.id) && !skipped.has(node.id) && !artifacts.has(key) ? contract : "");
    }
  }
  for (const key of decisions.keys()) invalid(key);
  return { branches, artifacts, errors };
}

export function evaluateGate(program: GateProgram, before: Graph, after: Graph, a: Result, b: Result): Check[] {
  if (a.workflow_id !== before.id || b.workflow_id !== after.id)
    return [{ kind: "contract", field: "workflow_id", pass: false }];
  for (const result of [a, b]) {
    for (const list of [result.completed_nodes, result.skipped_nodes ?? []]) {
      if (!Array.isArray(list) || !list.every((id) => typeof id === "string" && id))
        return [{ kind: "contract", field: "node_status", pass: false }];
    }
    const decisions = result.branch_decisions ?? [];
    if (!Array.isArray(decisions) || decisions.some((d) => !d || typeof d.node_id !== "string" || !d.node_id))
      return [{ kind: "contract", field: "branch_decisions", pass: false }];
  }
  const left = inspectWorkflowResult(before, a), right = inspectWorkflowResult(after, b);
  const checks = [...left.errors, ...right.errors];
  for (const rule of program.metrics) {
    const key = rule.artifact;
    if (!left.artifacts.get(key) || left.artifacts.get(key) !== right.artifacts.get(key)) {
      checks.push({ kind: "contract", field: key, pass: false });
    } else {
      checks.push(measure(rule, a.artifacts?.[key], b.artifacts?.[key]));
    }
  }
  const allowed = new Set(program.allowBranchChanges);
  for (const id of new Set([...left.branches.keys(), ...right.branches.keys()])) {
    const from = left.branches.get(id), to = right.branches.get(id);
    if (from !== to) checks.push({ kind: "branch", field: id, before: from, after: to, pass: allowed.has(id) });
  }
  return checks;
}
