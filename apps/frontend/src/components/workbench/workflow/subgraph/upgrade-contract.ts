import type { WorkflowGraphDefinition as Graph, WorkflowGroupPort as Port, WorkflowSubgraph as Group } from "@/lib/api/workflow-types";
import { directions, indexGraph, parameterValue, portKey, type Direction } from "./model";

type PortConflict = {
  kind: "port"; direction: Direction; name: string; reason: "added" | "removed" | "artifact" | "dataset";
  before?: string; after?: string; external?: string[];
};
export type UpgradeIssue = PortConflict
  | { kind: "parameter"; name: string; before: string; after?: string }
  | { kind: "blocked"; code: string };

export type InstanceImpact = {
  id: string; name: string; from: number;
  issues: UpgradeIssue[]; retained: string[]; defaults: string[];
};

export class UpgradeConflict extends Error {
  constructor(readonly issues: UpgradeIssue[]) {
    super("incompatible");
  }
}

// Resolve endpoints in the instance, not in the canonical definition whose
// node IDs no longer correspond to the surrounding workflow.
export function instanceIssues(error: unknown, graph: Graph, group: Group): UpgradeIssue[] {
  if (!(error instanceof UpgradeConflict)) {
    return [{ kind: "blocked", code: error instanceof Error ? error.message : "invalid" }];
  }
  if (!error.issues.some((i) => i.kind === "port" && i.reason !== "added")) return error.issues;
  const index = indexGraph(graph);
  const links = { inputs: new Map<string, string[]>(), outputs: new Map<string, string[]>() };
  for (const { from, to } of graph.edges ?? []) {
    const source = index.ancestors(from.node).includes(group.id);
    if (source === index.ancestors(to.node).includes(group.id)) continue;
    const [direction, inside, outside] = source ? [links.outputs, from, to] : [links.inputs, to, from];
    const key = portKey(inside);
    if (!direction.has(key)) direction.set(key, []);
    direction.get(key)!.push(outside.node + "." + outside.port);
  }
  return error.issues.map((issue) => {
    if (issue.kind !== "port" || issue.reason === "added") return issue;
    const binding = group[issue.direction].find((port) => port.name === issue.name);
    const external = binding && links[issue.direction].get(portKey(binding));
    return external ? { ...issue, external } : issue;
  });
}

// Only public names bind across revisions. Matching by leaf position could
// silently reconnect a wire to a different operator after an insertion.
export function checkUpgradeContract(old: Graph, next: Graph) {
  const issues: UpgradeIssue[] = [];
  if (old.schema_version !== next.schema_version) issues.push({ kind: "blocked", code: "schemaChanged" });
  const base = old.editor_subgraphs![0], candidate = next.editor_subgraphs![0];
  for (const direction of directions) {
    const port = (graph: Graph, binding: Port) =>
      graph.nodes.find((n) => n.id === binding.node)?.[direction]?.find((p) => p.id === binding.port);
    const previous = new Map(base[direction].map((p) => [p.name, p]));
    const proposed = new Map(candidate[direction].map((p) => [p.name, p]));
    for (const [name, binding] of previous) {
      const replacement = proposed.get(name);
      const a = port(old, binding), b = replacement && port(next, replacement);
      if (!a || !b) {
        issues.push({ kind: "port", direction, name, reason: "removed", before: a?.artifact_type });
        continue;
      }
      if (a.artifact_type !== b.artifact_type) issues.push({
        kind: "port", direction, name, reason: "artifact", before: a.artifact_type, after: b.artifact_type,
      });
      if (a.dataset_value !== b.dataset_value) issues.push({
        kind: "port", direction, name, reason: "dataset", before: a.dataset_value, after: b.dataset_value,
      });
    }
    for (const [name, binding] of proposed) {
      if (!previous.has(name)) issues.push({
        kind: "port", direction, name, reason: "added", after: port(next, binding)?.artifact_type,
      });
    }
  }
  const defaults: string[] = [];
  for (const field of base.parameters) {
    const replacement = candidate.parameters.find((item) => item.name === field.name);
    const a = parameterValue(old, field), b = replacement && parameterValue(next, replacement);
    if (!replacement || typeof a !== typeof b || field.numeric?.unit !== replacement.numeric?.unit) {
      const before = field.numeric?.unit ?? typeof a;
      const after = replacement && (replacement.numeric?.unit ?? typeof b);
      issues.push({ kind: "parameter", name: field.name, before, after });
    } else if (a !== b) defaults.push(field.name);
  }
  if (issues.length) throw new UpgradeConflict(issues);
  return defaults;
}
