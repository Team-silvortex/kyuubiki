"use client";

import type {
  WorkflowDatasetContract,
  WorkflowGraphDefinition,
  WorkflowGraphNode,
  WorkflowGraphPort,
} from "@/lib/api";

export function buildNodeMap(graph: WorkflowGraphDefinition) {
  return new Map(graph.nodes.map((node) => [node.id, node] as const));
}

// A template is a starting point, not authority to rewire a complete graph.
// In particular a branch merge may have more inputs than its palette entry.
export function fullyWiredNodes(graph: WorkflowGraphDefinition) {
  const nodes = buildNodeMap(graph);
  const wired = new Set<WorkflowGraphPort>();
  const invalid = new Set<string>();
  for (const edge of graph.edges ?? []) {
    const from = findPort(nodes.get(edge.from.node), edge.from.port, "outputs");
    const to = findPort(nodes.get(edge.to.node), edge.to.port, "inputs");
    if (from?.artifact_type === edge.artifact_type && to?.artifact_type === edge.artifact_type) {
      wired.add(from);
      wired.add(to);
    } else {
      invalid.add(edge.from.node);
      invalid.add(edge.to.node);
    }
  }
  return new Set(graph.nodes.filter((node) =>
    !invalid.has(node.id) && node.inputs?.length && node.outputs?.length
    && node.inputs.every((port) => wired.has(port))
    && node.outputs.every((port) => wired.has(port)),
  ).map((node) => node.id));
}

export function findPort(
  node: WorkflowGraphNode | undefined,
  portId: string,
  direction: "inputs" | "outputs",
): WorkflowGraphPort | undefined {
  return node?.[direction]?.find((port) => port.id === portId);
}

export function hasDatasetValue(
  contract: WorkflowDatasetContract | undefined,
  valueId: string | undefined,
) {
  if (!contract || !valueId) return true;
  return contract.values.some((value) => value.id === valueId);
}
