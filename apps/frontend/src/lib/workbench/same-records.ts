// Two representations of one immutable record, not two independent solves.
// Absent optional fields and undefined are equivalent on the JSON transport.
export function sameRecords(a: unknown, b: unknown): boolean {
  if (typeof a === "number") return Number.isFinite(a) && a === b;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameRecords(a[i], b[i])) return false;
    return true;
  }
  if (!a || typeof a !== "object") return a === b;
  if (!b || typeof b !== "object" || Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of Object.keys(left)) {
    if (left[key] === undefined) continue;
    if (!Object.hasOwn(right, key) || !sameRecords(left[key], right[key])) return false;
  }
  for (const key of Object.keys(right)) {
    if (right[key] !== undefined && (!Object.hasOwn(left, key) || left[key] === undefined)) return false;
  }
  return true;
}
