import type {
  WorkflowCatalogEntry, WorkflowGraphDefinition, WorkflowGraphNode, WorkflowOperatorDescriptor,
} from "@/lib/api";
import { sameRecords } from "../../../lib/workbench/same-records";

// The palette describes a generic operator. Only the connected catalog (not
// the imported document) can attest to a more specific dataset signature.
export function catalogPorts(graph: WorkflowGraphDefinition, catalog?: readonly WorkflowCatalogEntry[]) {
  if (!graph.dataset_contract || !catalog?.length) return undefined;
  const source = catalog.find(entry => !entry.local && entry.graph?.id === graph.id &&
    entry.graph.version === graph.version && entry.graph.schema_version === graph.schema_version &&
    sameRecords(entry.graph.edges, graph.edges) &&
    sameRecords(entry.graph.dataset_contract, graph.dataset_contract))?.graph;
  if (!source) return undefined;
  const originals = new Map(source.nodes.map(node => [node.id, node]));
  const values = new Map(graph.dataset_contract.values.map(value => [value.id, value.semantic_type]));
  return (node: WorkflowGraphNode, descriptor?: WorkflowOperatorDescriptor) => {
    if (descriptor?.origin !== "built_in" || descriptor.id !== node.operator_id) return false;
    const expected = originals.get(node.id);
    if (!expected || expected.kind !== node.kind || expected.operator_id !== node.operator_id) return false;
    for (const direction of ["inputs", "outputs"] as const) {
      const ports = node[direction];
      if (!ports?.length || !sameRecords(expected[direction], ports)) return false;
      if (ports.some(p => !p.dataset_value || values.get(p.dataset_value) !== p.artifact_type)) return false;
      for (const port of descriptor[direction]) {
        // A palette slot named after itself ("model", "result", etc.) is
        // generic. Never replace an explicit operator-specific binding.
        if (port.dataset_value && port.dataset_value !== port.id &&
          !ports.some(p => p.id === port.id && p.dataset_value === port.dataset_value)) {
          return false;
        }
      }
    }
    return true;
  };
}
