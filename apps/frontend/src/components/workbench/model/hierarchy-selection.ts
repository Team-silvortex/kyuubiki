export type ObjectKind = "node" | "member";
export type HierarchyRow = { id: string; index: number };
export type ViewTarget = { kind: ObjectKind; indices: number[] };
export type HierarchyRange = ViewTarget & { selected: ReadonlySet<number> };

export function filterObjects<T extends HierarchyRow>(rows: T[], query: string): T[] {
  const text = query.trim().toLowerCase();
  if (!text) return rows;
  if (/^#\d+$/.test(text)) {
    const index = Number(text.slice(1));
    return rows.filter(row => row.index === index);
  }
  return rows.filter(row => row.id.toLowerCase().includes(text));
}

// Endpoints are identities, not display offsets. Only walk the current group in its visible order.
export function extendSelection(rows: readonly HierarchyRow[], anchor: number | null, index: number,
  current: readonly number[], shift: boolean, additive: boolean) {
  if (!shift) {
    if (!additive) return [index];
    return current.includes(index) ? current.filter(value => value !== index) : [...current, index];
  }
  const start = anchor === null ? -1 : rows.findIndex(row => row.index === anchor);
  const end = rows.findIndex(row => row.index === index);
  const segment = start < 0 || end < 0 ? [index] :
    rows.slice(Math.min(start, end), Math.max(start, end) + 1).map(row => row.index);
  // The last item is the keyboard/scroll endpoint, including when extending upwards.
  if (start > end) segment.reverse();
  return additive ? [...new Set([...current, ...segment])] : segment;
}

type Mesh = {
  nodes: readonly { id: string }[];
  elements: readonly { id: string; node_i: number; node_j: number; node_k?: number; node_l?: number }[];
};

// Property edits only replace one side of the mesh. Never carry a range
// onto a new mesh or reindexed objects, even when the counts match.
export function rangeAfterMeshEdit(range: HierarchyRange | null, before: Mesh | null, after: Mesh | null) {
  if (!range || !before || !after) return null;
  if (range.kind === "node") {
    if (before.elements !== after.elements || before.nodes.length !== after.nodes.length) return null;
    for (const i of range.indices) {
      if (!before.nodes[i] || before.nodes[i].id !== after.nodes[i]?.id) return null;
    }
    return { ...range };
  }
  if (before.nodes !== after.nodes || before.elements.length !== after.elements.length) return null;
  for (const index of range.indices) {
    const a = before.elements[index], b = after.elements[index];
    if (!a || !b || a.id !== b.id || a.node_i !== b.node_i || a.node_j !== b.node_j ||
        a.node_k !== b.node_k || a.node_l !== b.node_l) return null;
  }
  // Fresh identity invalidates a pending assignment without copying large index sets.
  return { ...range };
}
