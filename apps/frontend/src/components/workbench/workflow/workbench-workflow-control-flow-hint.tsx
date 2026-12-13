"use client";

import type { WorkflowGraphEdge, WorkflowGraphNode } from "@/lib/api";
import { resolveWorkflowConditionConfig } from "@/components/workbench/workflow/workbench-workflow-condition";

type WorkbenchWorkflowControlFlowHintProps = {
  node: WorkflowGraphNode;
  selectedEdges: WorkflowGraphEdge[];
};

function listOutgoingTargets(
  nodeId: string,
  portId: string,
  selectedEdges: WorkflowGraphEdge[],
) {
  return selectedEdges
    .filter((edge) => edge.from.node === nodeId && edge.from.port === portId)
    .map((edge) => `${edge.to.node}.${edge.to.port}`);
}


function formatTargets(targets: string[]) {
  return targets.length > 0 ? targets.join(", ") : "--";
}

function renderConditionHint(
  node: WorkflowGraphNode,
  selectedEdges: WorkflowGraphEdge[],
) {
  const predicate = resolveWorkflowConditionConfig(node.config ?? {}).predicate ?? {};
  const trueTargets = listOutgoingTargets(node.id, "if_true", selectedEdges);
  const falseTargets = listOutgoingTargets(node.id, "if_false", selectedEdges);
  return (
    <>
      <p className="card-copy">
        Predicate: <strong>{predicate.path ?? "--"}</strong> {predicate.operator ?? "gt"}{" "}
        {predicate.value === undefined ? "--" : JSON.stringify(predicate.value)}
      </p>
      <div className="card-copy" style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", alignItems: "center" }}>
        <span className="status-pill status-pill--good">true</span>
        <span>{formatTargets(trueTargets)}</span>
      </div>
      <div className="card-copy" style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", alignItems: "center" }}>
        <span className="status-pill status-pill--risk">false</span>
        <span>{formatTargets(falseTargets)}</span>
      </div>
    </>
  );
}


export function WorkbenchWorkflowControlFlowHint({
  node,
  selectedEdges,
}: WorkbenchWorkflowControlFlowHintProps) {
  if (node.kind === "condition") {
    return <section>{renderConditionHint(node, selectedEdges)}</section>;
  }
  if (node.operator_id === "transform.first_available") {
    return <p className="card-copy">Forward the first available input in edge order, not arrival order.</p>;
  }
  if (node.operator_id === "transform.pass_when") {
    return <p className="card-copy">Forward value only when the gate branch produces an artifact.</p>;
  }
  return null;
}
