export type ObjectKind = "node" | "member";
export type HierarchyRow = { id: string; index: number };
export type HierarchyRange = { kind: ObjectKind; indices: number[]; selected: ReadonlySet<number> };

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
