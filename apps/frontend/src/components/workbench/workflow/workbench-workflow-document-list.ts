// Only a missing key is an empty list. A failed read must never become the
// starting point for a save, even when storage still accepts writes.
export function workflowDocumentList<T extends { inputArtifactTexts?: Record<string, string> }>(
  key: string,
  normalize: (values: unknown[]) => T[],
) {
  function read() {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(key);
      const values: unknown = raw === null ? [] : JSON.parse(raw);
      if (!Array.isArray(values)) return null;
      const entries = normalize(values);
      if (values.length && !entries.length) return null;
      return { raw, entries };
    } catch {
      return null;
    }
  }

  function write(expected: string | null, entries: T[], migration = false) {
    try {
      const encoded = JSON.stringify(entries.map(({ inputArtifactTexts: _legacy, ...entry }) => entry));
      if (migration && encoded === expected) return true;
      // Best-effort stale-write check, not an atomic cross-window lock.
      if (window.localStorage.getItem(key) !== expected) return false;
      window.localStorage.setItem(key, encoded);
      return true;
    } catch {
      return false;
    }
  }

  return {
    list(): T[] {
      const current = read();
      if (!current) return [];
      // A failed migration must not hide otherwise readable records.
      if (current.raw !== null) write(current.raw, current.entries, true);
      return current.entries;
    },
    edit() {
      const current = read();
      if (!current) return null;
      return {
        entries: current.entries,
        save: (next: T[]) => write(current.raw, next),
      };
    },
  };
}
