import type { WorkflowGraphDefinition } from "@/lib/api/workflow-types";

// Editor groups are projections of the graph. They never change the job or its digest.
export function executionGraph(graph: WorkflowGraphDefinition) {
  if (!graph.editor_subgraphs) return graph;
  const { editor_subgraphs: _groups, ...executable } = graph;
  return executable;
}
