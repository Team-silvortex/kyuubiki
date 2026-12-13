import type { WorkflowGraphDefinition, WorkflowGraphNode } from "@/lib/api";

const SWEEP_OPERATORS = new Set([
  "transform.expand_parameter_sweep",
  "transform.join_parameter_sweep_results",
  "transform.summarize_parameter_sweep",
  "transform.score_parameter_sweep",
]);
const RESERVED_FIELDS = new Set([
  "id", "case_id", "caseId", "model", "parameters", "metadata", "result_status", "result_error",
  "objective_score", "objective_feasible", "objective_breakdown",
]);

export function isSweepOperator(operatorId: string) {
  return SWEEP_OPERATORS.has(operatorId);
}

// The graph exchanges collections, not the single model consumed by each Agent.
// Syncing from the solver descriptor would erase the declared collection ports.
export function usesSweepPorts(node: WorkflowGraphNode) {
  if (node.config?.map_cases !== undefined) return true;
  if (node.kind === "transform" && isSweepOperator(node.operator_id ?? "")) return true;
  if (node.kind !== "condition" && node.operator_id !== "transform.first_available") return false;
  return [...(node.inputs ?? []), ...(node.outputs ?? [])].some(
    (port) => port.artifact_type.startsWith("artifact/sweep_"),
  );
}

export function hasValidCaseMaps(graph: WorkflowGraphDefinition) {
  const incoming = new Map<string, string[]>();
  for (const { to } of graph.edges ?? []) {
    const ports = incoming.get(to.node);
    if (ports) ports.push(to.port);
    else incoming.set(to.node, [to.port]);
  }

  let expanded = graph.nodes.length;
  for (const node of graph.nodes) {
    const ports = incoming.get(node.id) ?? [];
    if (node.kind === "transform" && node.operator_id === "transform.pass_when") {
      if (node.inputs?.length !== 2 || !node.inputs.some((p) => p.id === "gate")
        || !node.inputs.some((p) => p.id === "value") || ports.length !== 2
        || !ports.includes("value") || !ports.includes("gate")) return false;
    }
    if (node.kind === "transform" && node.operator_id === "transform.expand_parameter_sweep"
      && node.inputs?.length === 2 && node.inputs.some((p) => p.id === "gate")
      && node.inputs.some((p) => p.id === "plan")) {
      if (ports.length !== 2 || !ports.includes("plan") || !ports.includes("gate")) return false;
    }
    const settings = node.config?.map_cases;
    if (settings === undefined) continue;
    if (node.kind !== "solve" || ports.length !== 1 || !node.inputs?.some((p) => p.id === ports[0])) return false;
    if (!settings || typeof settings !== "object" || Array.isArray(settings) || Object.keys(settings).length !== 2) return false;
    const { max_cases: limit, fields } = settings as Record<string, unknown>;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 32) return false;
    if (!Array.isArray(fields) || fields.length < 1 || fields.length > 16 || new Set(fields).size !== fields.length) return false;
    const encoder = new TextEncoder();
    for (const field of fields) {
      if (typeof field !== "string" || !field || field.trim() !== field || RESERVED_FIELDS.has(field)
        || encoder.encode(field).length > 128) return false;
    }
    expanded += limit - 1;
  }
  return expanded <= 2048;
}
