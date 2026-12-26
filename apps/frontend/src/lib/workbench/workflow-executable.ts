import type { WorkflowGraphDefinition } from "@/lib/api/workflow-types";

// Neither authoring metadata nor result views may affect a job or its digest.
export function executionGraph(graph: WorkflowGraphDefinition) {
  if (!("editor_subgraphs" in graph || "editor_results" in graph)) return graph;
  const { editor_subgraphs: _groups, editor_results: _results, ...executable } = graph;
  return executable;
}
