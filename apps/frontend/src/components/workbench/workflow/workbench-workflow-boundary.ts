import type { WorkflowCatalogEntryArtifact, WorkflowGraphDefinition, WorkflowGraphNode } from "@/lib/api/workflow-types";

type Endpoint = "input" | "output";

// SDK terminal nodes expose the graph-facing socket, not an extra outside socket.
export function boundaryPorts(node: WorkflowGraphNode, kind: Endpoint) {
  const outside = kind === "input" ? node.inputs : node.outputs;
  if (outside?.length || node.kind !== kind) return outside ?? [];
  return (kind === "input" ? node.outputs : node.inputs) ?? [];
}

export function boundaryArtifacts(graph: WorkflowGraphDefinition, kind: Endpoint): WorkflowCatalogEntryArtifact[] {
  const declared = kind === "input" ? graph.entry_inputs : graph.output_artifacts;
  if (declared) return declared;
  const ids = kind === "input" ? graph.entry_nodes : graph.output_nodes;
  if (!ids?.length) return [];
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  return ids.flatMap((id) => {
    const node = nodes.get(id);
    if (!node) return [];
    return boundaryPorts(node, kind).map((port) => ({
      node_id: id, artifact_type: port.artifact_type, description: port.description || port.id,
    }));
  });
}
