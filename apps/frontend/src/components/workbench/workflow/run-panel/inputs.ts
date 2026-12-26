import type { WorkflowGraphDefinition as Graph } from "@/lib/api/workflow-types";
import { trialInputs, validInput } from "@/lib/workbench/workflow-regression";
import { parseWorkflowInputArtifactTexts } from "../workbench-workflow-input-artifacts";

// A graph imported from the SDK may not carry a redundant entry_inputs list.
// Never post old JSON for a removed entry or silently fall back to a demo on parse failure.
export function runInputs(graph: Graph, texts: Record<string, string>) {
  const keys = trialInputs(graph);
  const required = keys.map(node_id => ({ node_id, artifact_type: "", description: "" }));
  const { inputArtifacts, invalidKeys } = parseWorkflowInputArtifactTexts(texts, required);
  const missing = invalidKeys[0] ?? keys.find(id => !validInput(inputArtifacts[id]));
  return { inputArtifacts, missing };
}
