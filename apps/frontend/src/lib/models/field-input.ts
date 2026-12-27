import { sameRecords } from "../workbench/same-records.ts";

// Compare physical rows, not presentation metadata nor project routing.
// Rust omits empty contact lists. A malformed value is not an absent list.
type FieldMesh = { nodes?: unknown[]; elements?: unknown[]; materials?: unknown[]; contact_interfaces?: unknown[] };

export function sameFieldInput(expected: unknown, actual: unknown) {
  const a = expected as FieldMesh, b = actual as FieldMesh;
  if (!Array.isArray(a?.nodes) || !a.nodes.length || !Array.isArray(a.elements) || !a.elements.length || !b) return false;
  const { contact_interfaces: left = [] } = a;
  const { contact_interfaces: right = [] } = b;
  return Array.isArray(left) && sameRecords(left, right) && sameRecords(a.nodes, b.nodes) &&
    sameRecords(a.elements, b.elements) && sameRecords(a.materials, b.materials);
}
