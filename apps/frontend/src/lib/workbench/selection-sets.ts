export type SetKind = "node" | "member";
export type SetMesh = { nodes: readonly { id: string }[]; elements: readonly { id: string }[] };
export type SetTarget = { kind: SetKind; indices: readonly number[] };
export type SelectionSet = { name: string; kind: SetKind; ids: readonly string[]; missing: number };
export type SetEdit =
  | { op: "create" | "replace"; name: string; target: SetTarget }
  | { op: "rename"; name: string; nextName: string }
  | { op: "delete"; name: string };

// Like section definitions, sets travel with immutable editor snapshots, not solver JSON.
const sets = Symbol("selection_sets");
const empty: readonly SelectionSet[] = [];
export function selectionSets(mesh: SetMesh): readonly SelectionSet[] {
  return (mesh as SetMesh & { [sets]?: readonly SelectionSet[] })[sets] ?? empty;
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error("selection_set:" + reason);
}

function normalized(name: string) {
  check(typeof name === "string", "invalid_name");
  const text = name.trim().normalize("NFC");
  check(text.length && text.length <= 80 && !/[\x00-\x1f\x7f]/.test(text), "invalid_name");
  return text;
}

function rows(mesh: SetMesh, kind: SetKind) {
  check(kind === "node" || kind === "member", "invalid_kind");
  return kind === "node" ? mesh.nodes : mesh.elements;
}

function positions(mesh: SetMesh, kind: SetKind) {
  const index = new Map<string, number>();
  for (const [i, item] of rows(mesh, kind).entries()) {
    check(typeof item.id === "string" && !!item.id && !index.has(item.id), "ambiguous_id");
    index.set(item.id, i);
  }
  return index;
}

export function findSet(mesh: SetMesh, name: string) {
  const key = normalized(name).toLowerCase();
  const set = selectionSets(mesh).find(entry => entry.name.toLowerCase() === key);
  check(set, "not_found");
  return set;
}

function indicesFor(ids: readonly string[], index: Map<string, number>) {
  check(Array.isArray(ids) && ids.length <= index.size && new Set(ids).size === ids.length, "invalid_ids");
  return ids.map(id => {
    const i = index.get(id);
    check(i !== undefined, "unknown_id");
    return i;
  });
}

export function targetByIds(mesh: SetMesh, kind: SetKind, ids: readonly string[]) {
  return { kind, indices: indicesFor(ids, positions(mesh, kind)) };
}

export function resolveSelectionSet(mesh: SetMesh, name: string) {
  const set = findSet(mesh, name);
  check(!set.missing, "incomplete");
  return targetByIds(mesh, set.kind, set.ids);
}

export function editSelectionSets<T extends SetMesh>(mesh: T, edit: SetEdit): T {
  const all = selectionSets(mesh);
  const name = normalized(edit.name);
  const prev = all.find(item => item.name.toLowerCase() === name.toLowerCase());
  check(edit.op === "create" ? !prev : prev, edit.op === "create" ? "duplicate_name" : "not_found");
  let next: SelectionSet;
  if (edit.op === "delete") return { ...mesh, [sets]: all.filter(item => item !== prev) };
  if (edit.op === "rename") {
    const nextName = normalized(edit.nextName);
    if (prev!.name === nextName) return mesh;
    check(!all.some(item => item !== prev && item.name.toLowerCase() === nextName.toLowerCase()), "duplicate_name");
    next = { ...prev!, name: nextName };
  } else {
    const { kind, indices } = edit.target;
    check(!prev || kind === prev.kind, "kind_mismatch");
    const items = rows(mesh, kind);
    check(indices.length && indices.length <= items.length, "empty");
    const ids = indices.map(i => {
      check(Number.isSafeInteger(i) && items[i], "invalid_index");
      return items[i].id;
    });
    check(new Set(ids).size === ids.length, "invalid_ids");
    // Validate the full domain, not only selected rows, before creating ambiguous references.
    positions(mesh, kind);
    if (prev && !prev.missing && ids.length === prev.ids.length && ids.every((id, i) => id === prev.ids[i])) return mesh;
    next = { name: prev?.name ?? name, kind, ids, missing: 0 };
  }
  return { ...mesh, [sets]: prev ? all.map(item => item === prev ? next : item) : [...all, next] };
}

export function savedSelectionSets(mesh: SetMesh) {
  const entries = selectionSets(mesh);
  return entries.length ? { selection_sets: { schema_version: 1, entries } } : {};
}

export function restoreSelectionSets(mesh: SetMesh, value: unknown) {
  const data = value as { schema_version: unknown; entries: unknown };
  check(data?.schema_version === 1 && Array.isArray(data.entries), "invalid_format");
  const maps: Partial<Record<SetKind, Map<string, number>>> = {};
  const names = new Set<string>();
  const entries: SelectionSet[] = [];
  for (const item of data.entries) {
    check(item && (item.kind === "member" || item.kind === "node"), "invalid_kind");
    const kind: SetKind = item.kind;
    const name = normalized(item.name);
    check(!names.has(name.toLowerCase()), "duplicate_name");
    names.add(name.toLowerCase());
    const index = maps[kind] ??= positions(mesh, kind);
    indicesFor(item.ids, index);
    const missing = item.missing;
    check(Number.isSafeInteger(missing) && missing >= 0 && (item.ids.length || missing), "invalid_count");
    entries.push({ name, kind, ids: [...item.ids], missing });
  }
  if (entries.length) Object.assign(mesh, { [sets]: entries });
}

export function reconcileSelectionSets<T extends SetMesh>(before: T, after: T): T {
  const all = selectionSets(after);
  if (!all.length || all !== selectionSets(before) || before === after) return after;
  const maps: Partial<Record<SetKind, Set<string> | null>> = {};
  let changed = false;
  const entries = all.map(item => {
    const kind = item.kind;
    if (!(kind in maps)) {
      const a = rows(before, kind), b = rows(after, kind);
      // Do not build an ID index on every drag or material edit.
      maps[kind] = a === b || (a.length === b.length && a.every((row, i) => row.id === b[i].id))
        ? null : new Set(b.map(row => row.id));
    }
    const present = maps[kind];
    if (!present) return item;
    const ids = item.ids.filter(id => present.has(id));
    if (ids.length === item.ids.length) return item;
    changed = true;
    // Retire lost IDs now. Reuse of an old ID must never resurrect a load target.
    return { ...item, ids, missing: item.missing + (item.ids.length - ids.length) };
  });
  return changed ? { ...after, [sets]: entries } : after;
}
