import type { WorkflowGraphDefinition, WorkflowGraphResponseOptions } from "./workflow-types";

const LARGE_WORKFLOW_COMPACT_THRESHOLD = 1024;

export function compactWorkflowResponseOptions(): WorkflowGraphResponseOptions {
  return {
    include_artifact_lineage: false,
    include_artifacts: false,
    include_branch_decisions: false,
    include_dataset_lineage: false,
    include_node_runs: false,
  };
}

export function defaultWorkflowGraphResponseOptions(graph?: WorkflowGraphDefinition) {
  return graph && graph.nodes.length >= LARGE_WORKFLOW_COMPACT_THRESHOLD
    ? compactWorkflowResponseOptions()
    : undefined;
}
