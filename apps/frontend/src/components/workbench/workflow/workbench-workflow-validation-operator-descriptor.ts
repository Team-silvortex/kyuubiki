"use client";

import type {
  WorkflowCatalogEntry,
  WorkflowGraphDefinition,
  WorkflowGraphNode,
  WorkflowOperatorDescriptor,
} from "@/lib/api";
import type { WorkflowGraphValidationIssue } from "@/components/workbench/workflow/workbench-workflow-validation-types";
import { usesSweepPorts } from "./workbench-workflow-case-map";
import { fullyWiredNodes } from "./workbench-workflow-validation-graph";
import { catalogPorts } from "./workbench-workflow-catalog-ports";

// Orchestra advertises a generic JSON palette template for built-in transforms.
// For fully wired, typed SDK graphs the runtime contract is more specific than
// the template. Never substitute these shapes for external operators or explicit datasets.
function matchesRuntimePorts(node: WorkflowGraphNode, descriptor?: WorkflowOperatorDescriptor) {
  const inputs = node.inputs ?? [], outputs = node.outputs ?? [];
  if (!inputs.length || !outputs.length || [inputs, outputs].some(ports =>
    new Set(ports.map(p => p.id)).size !== ports.length ||
    ports.some(p => !p.id?.trim() || !p.artifact_type?.trim() || p.dataset_value != null))) return false;
  const type = outputs[0].artifact_type;
  if (node.kind === "condition" && node.operator_id === "condition.branch" && !descriptor) {
    return inputs.length === 1 && outputs.length === 2 && outputs.every(p => p.artifact_type === inputs[0].artifact_type)
      && outputs.some(p => ["true", "if_true"].includes(p.id)) && outputs.some(p => ["false", "if_false"].includes(p.id));
  }
  if (descriptor?.origin !== "built_in" || descriptor.outputs.length !== 1 ||
      descriptor.inputs.length !== 1 || outputs.length !== 1) return false;
  const [input] = descriptor.inputs, [output] = descriptor.outputs;
  if (node.operator_id === "bridge.solid_tetra_face_loads" && node.kind === "transform" &&
      descriptor.kind === "workflow_bridge") {
    return inputs.length === 1 && inputs[0].id === input.id && inputs[0].artifact_type === input.artifact_type &&
      outputs[0].id === output.id && type === output.artifact_type;
  }
  if (node.kind === "solve" && descriptor.kind === "solver") {
    const domain = descriptor.id.slice("solve.".length);
    return descriptor.id.startsWith("solve.") && inputs.length === 1 &&
      inputs[0].id === input.id && outputs[0].id === output.id &&
      input.artifact_type === "model/" + domain && output.artifact_type === "result/" + domain &&
      (inputs[0].artifact_type === "study_model/" + domain || inputs[0].artifact_type === input.artifact_type) &&
      type === output.artifact_type;
  }
  if (node.kind !== "transform" || descriptor.kind !== "transform" ||
      input.id !== "value" || output.id !== "result" ||
      input.artifact_type !== "artifact/json" || output.artifact_type !== "artifact/json") return false;
  switch (node.operator_id) {
    case "transform.normalize_summary_fields":
      return inputs.length === 1 && inputs[0].artifact_type === type;
    case "transform.merge_summary_pair":
      return inputs.length === 2 && inputs.every(p => p.id === "left" || p.id === "right")
        && (type === "artifact/pair" || type === "artifact/json");
    case "transform.pass_when":
      return inputs.length === 2 && inputs.some(p => p.id === "gate")
        && inputs.some(p => p.id === "value" && p.artifact_type === type);
    case "transform.first_available":
      return inputs.every(p => p.artifact_type === type);
    default:
      return false;
  }
}

export function validateOperatorDescriptorContracts(
  graph: WorkflowGraphDefinition,
  operatorDescriptors: WorkflowOperatorDescriptor[],
  catalog?: readonly WorkflowCatalogEntry[],
): WorkflowGraphValidationIssue[] {
  const issues: WorkflowGraphValidationIssue[] = [];
  if (operatorDescriptors.length === 0) return issues;
  const descriptorMap = new Map(
    operatorDescriptors.map((descriptor) => [descriptor.id, descriptor] as const),
  );
  const wired = fullyWiredNodes(graph);
  const matchesCatalog = catalogPorts(graph, catalog);

  for (const node of graph.nodes) {
    const operatorId = node.operator_id?.trim();
    if (!operatorId) continue;
    const descriptor = descriptorMap.get(operatorId);
    if (wired.has(node.id) && matchesCatalog?.(node, descriptor)) continue;
    if (!graph.dataset_contract && wired.has(node.id) && matchesRuntimePorts(node, descriptor)) continue;
    if (!descriptor) {
      issues.push({
        id: `operator:missing:${node.id}:${operatorId}`,
        level: "warning",
        message: `Node "${node.id}" references unknown operator "${operatorId}".`,
        locate: { kind: "node", nodeId: node.id },
      });
      continue;
    }

    if (usesSweepPorts(node)) continue;
    for (const direction of ["inputs", "outputs"] as const) {
      const descriptorPorts = descriptor[direction];
      const nodePorts = node[direction] ?? [];

      for (const descriptorPort of descriptorPorts) {
        const nodePort = nodePorts.find((port) => port.id === descriptorPort.id);
        if (!nodePort) {
          issues.push({
            id: `operator:missing-port:${node.id}:${direction}:${descriptorPort.id}`,
            level: "warning",
            message: `Node "${node.id}" is missing ${direction === "inputs" ? "input" : "output"} port "${descriptorPort.id}" required by operator "${operatorId}".`,
            locate: { kind: "node", nodeId: node.id },
            fix: {
              kind: "sync_node_template_from_operator",
              nodeId: node.id,
              operatorId,
              templateKind: node.kind,
            },
          });
          continue;
        }
        if (nodePort.artifact_type !== descriptorPort.artifact_type) {
          issues.push({
            id: `operator:artifact:${node.id}:${direction}:${descriptorPort.id}`,
            level: "warning",
            message: `Node "${node.id}" port "${descriptorPort.id}" uses artifact type "${nodePort.artifact_type}" but operator "${operatorId}" requires "${descriptorPort.artifact_type}".`,
            locate: { kind: "node", nodeId: node.id },
            fix: {
              kind: "set_node_port_artifact_type_from_operator",
              nodeId: node.id,
              portId: descriptorPort.id,
              direction,
              artifactType: descriptorPort.artifact_type,
            },
          });
        }
        if ((nodePort.dataset_value ?? "") !== (descriptorPort.dataset_value ?? "")) {
          issues.push({
            id: `operator:dataset:${node.id}:${direction}:${descriptorPort.id}`,
            level: "warning",
            message: descriptorPort.dataset_value
              ? `Node "${node.id}" port "${descriptorPort.id}" should bind dataset value "${descriptorPort.dataset_value}" from operator "${operatorId}".`
              : `Node "${node.id}" port "${descriptorPort.id}" should not bind a dataset value for operator "${operatorId}".`,
            locate: { kind: "node", nodeId: node.id },
            fix: {
              kind: "set_node_port_dataset_value_from_operator",
              nodeId: node.id,
              portId: descriptorPort.id,
              direction,
              datasetValue: descriptorPort.dataset_value ?? undefined,
            },
          });
        }
      }

      for (const nodePort of nodePorts) {
        if (!descriptorPorts.some((port) => port.id === nodePort.id)) {
          issues.push({
            id: `operator:extra-port:${node.id}:${direction}:${nodePort.id}`,
            level: "warning",
            message: `Node "${node.id}" exposes ${direction === "inputs" ? "input" : "output"} port "${nodePort.id}" that is not declared by operator "${operatorId}".`,
            locate: { kind: "node", nodeId: node.id },
            fix: {
              kind: "sync_node_template_from_operator",
              nodeId: node.id,
              operatorId,
              templateKind: node.kind,
            },
          });
        }
      }
    }
  }

  for (const issue of issues) {
    if (issue.locate?.kind === "node" && wired.has(issue.locate.nodeId)) delete issue.fix;
  }
  return issues;
}
