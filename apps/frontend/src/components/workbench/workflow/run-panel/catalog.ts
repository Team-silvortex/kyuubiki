import type { WorkflowCatalogEntry, WorkflowGraphDefinition } from "@/lib/api/workflow-types";
import { builtInWorkflowSampleInputArtifacts } from "../workbench-workflow-sample-inputs";
import { buildWorkflowInputArtifactTexts } from "../workbench-workflow-input-artifacts";
import type { RunSource } from "./model";

export function catalogRunSource(workflow: WorkflowCatalogEntry, graph: WorkflowGraphDefinition): RunSource {
  const saved = workflow.local?.input_artifact_texts;
  const fields = graph.nodes.filter(n => n.kind === "input").map(n => ({
    node_id: n.id, artifact_type: n.outputs?.[0]?.artifact_type ?? "", description: n.id,
  }));
  const texts = saved ?? buildWorkflowInputArtifactTexts(fields,
    builtInWorkflowSampleInputArtifacts(workflow.local?.source_workflow_id ?? workflow.id));
  return { workflow, graph, texts, origin: "catalog", sample: !saved && Object.values(texts).some(Boolean) };
}
