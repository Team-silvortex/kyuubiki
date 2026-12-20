import assert from "node:assert/strict";

export type CopyRow = {
  language: string;
  labels: unknown;
  // Sparse layers for which the resolver would otherwise conceal the fallback.
  supplied?: unknown;
  fallback?: "en" | "zh";
};
type Reason = "english" | "inherits-en" | "inherits-zh";
type Gap = { reason: Reason; language: string; key: string };
export type Debt = { reason: Reason; languages: string[]; keys: string[] };
export type Baseline = Record<string, Debt[]>;

function normalized(text: string) {
  return text.normalize("NFKC").replace(/[\p{Cf}\s]/gu, "");
}

function slots(text: string) {
  return (text.match(/\{[A-Za-z_][\w.]*\}|%[sd]/g) ?? []).sort();
}

function leaves(tree: unknown, path = "", result = new Map<string, string>()) {
  if (typeof tree === "string") {
    assert(!result.has(path), "ambiguous key: " + path);
    result.set(path || "$", tree);
  } else if (typeof tree === "function") {
    // Exercise the few count/diagnostic formatters with recognizable substitutions.
    leaves(tree("{value}", "{active}", "{stale}"), path, result);
  } else if (tree && typeof tree === "object") {
    for (const [key, value] of Object.entries(tree)) {
      leaves(value, path ? path + "." + key : key, result);
    }
  }
  return result;
}

function grouped(gaps: Gap[]): Debt[] {
  const keys = new Map<string, Debt>();
  for (const { key, language, reason } of gaps) {
    const id = reason + ":" + key;
    if (!keys.has(id)) keys.set(id, { reason, languages: [], keys: [key] });
    keys.get(id)!.languages.push(language);
  }
  const groups = new Map<string, Debt>();
  for (const { keys: [key], languages, reason } of keys.values()) {
    const id = reason + ":" + languages.sort().join(",");
    if (!groups.has(id)) groups.set(id, { reason, languages, keys: [] });
    groups.get(id)!.keys.push(key);
  }
  return [...groups.keys()].sort().map(id => {
    const group = groups.get(id)!;
    group.keys.sort();
    return group;
  });
}

export function auditCopyModule(id: string, rows: CopyRow[]) {
  const source = leaves(rows.find(row => row.language === "en")?.labels);
  assert(source.size, id + ": no English labels");
  const gaps: Gap[] = [];
  const byLanguage: Record<string, number> = {};
  for (const { language, labels, supplied, fallback } of rows) {
    if (language === "en") continue;
    const resolved = leaves(labels);
    const raw = fallback ? leaves(supplied) : null;
    const start = gaps.length;
    for (const [key, original] of source) {
      const location = id + "/" + language + "/" + key;
      const text = resolved.get(key);
      assert(normalized(original), location + ": empty source");
      assert(text !== undefined && normalized(text), location + ": empty or missing translation");
      assert.deepEqual(slots(text), slots(original), location + ": changed substitutions");
      if (raw && !raw.has(key)) {
        gaps.push({ reason: fallback === "zh" ? "inherits-zh" : "inherits-en", language, key });
      } else if (normalized(text) === normalized(original)) {
        gaps.push({ reason: "english", language, key });
      }
    }
    byLanguage[language] = gaps.length - start;
  }
  return { keys: source.size, review: gaps.length, byLanguage, debt: grouped(gaps) };
}

function coordinates(baseline: Baseline) {
  const entries = new Set<string>();
  for (const [id, groups] of Object.entries(baseline)) {
    for (const { reason, languages, keys } of groups) {
      for (const language of languages) for (const key of keys) {
        const entry = id + "/" + language + "/" + key + " (" + reason + ")";
        assert(!entries.has(entry), "Duplicate copy review entry: " + entry);
        entries.add(entry);
      }
    }
  }
  return entries;
}

// A fixed key must come off the list, or a later regression could look like old debt.
export function compareCopyDebt(known: Baseline, actual: Baseline) {
  const before = coordinates(known);
  const after = coordinates(actual);
  return {
    regressions: [...after].filter(x => !before.has(x)),
    resolved: [...before].filter(x => !after.has(x)),
  };
}

export function renderReview(schema: string, modules: Baseline) {
  const lines = [`{\n  "schema_version": "${schema}",\n  "modules": {`];
  const entries = Object.entries(modules).map(([id, groups]) => {
    const rows = groups.map(group => {
      const text = JSON.stringify(group);
      if (text.length <= 200) return "      " + text;
      const keys: string[] = [];
      let line = "";
      for (const key of group.keys) {
        const token = JSON.stringify(key);
        if (line && line.length + token.length > 184) {
          keys.push(line);
          line = "";
        }
        line += (line ? ", " : "") + token;
      }
      if (line) keys.push(line);
      return `      {"reason":"${group.reason}", "languages":${JSON.stringify(group.languages)}, "keys":[\n        ${keys.join(",\n        ")}\n      ]}`;
    });
    return "    " + JSON.stringify(id) + ": " + (rows.length ? "[\n" + rows.join(",\n") + "\n    ]" : "[]");
  });
  return [...lines, entries.join(",\n"), "  }\n}"].join("\n") + "\n";
}
