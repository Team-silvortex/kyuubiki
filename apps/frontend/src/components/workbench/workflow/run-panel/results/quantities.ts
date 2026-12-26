import type { WorkflowResultItem as Item } from "@/lib/api/workflow-types";
import { convertQuantity, readQuantity } from "@/lib/workbench/workflow-result-panel";

export type Reading = { output: string; label: string; path: string; source_unit: string; raw: number; value: number };

export function resultSources(item: Item) {
  const ports = new Set([item.output]);
  if (item.kind === "line" || item.kind === "bars")
    for (const point of item.points) if (point.output) ports.add(point.output);
  return [...ports];
}

// Missing points break comparisons. Never join across them or present partial data as a complete chart.
export function readPoints(item: Exclude<Item, { kind: "solid3d" | "xy" }>, payload: unknown,
  lookup?: (output: string) => unknown) {
  const points = item.kind === "metric" ? [{ label: item.title, path: item.path }] : item.points;
  const readings: Reading[] = [];
  for (const point of points) {
    const output = point.output ?? item.output;
    const source_unit = point.source_unit ?? item.source_unit;
    const raw = readQuantity(output === item.output ? payload : lookup?.(output), point.path);
    const value = raw !== undefined ? convertQuantity(raw, source_unit, item.unit) : undefined;
    if (raw === undefined || value === undefined)
      return output === item.output ? { missing: point.path } : { missing: point.path, output };
    readings.push({ ...point, output, source_unit, raw, value });
  }
  return { readings };
}

// The first mark owns the chart defaults. Preserve the remaining bindings
// when deleting it, even if the next mark uses a different unit and port.
export function removePoint(item: Extract<Item, { kind: "bars" | "line" }>, index: number) {
  const points = item.points.filter((_, i) => i !== index);
  const first = points[0];
  if (!first?.output) return { ...item, points };
  const output = first.output, source_unit = first.source_unit ?? "";
  return { ...item, output, source_unit, points: points.map(point => {
    const port = point.output ?? item.output, unit = point.source_unit ?? item.source_unit;
    return port === output && unit === source_unit ? { path: point.path, label: point.label }
      : { ...point, output: port, source_unit: unit };
  }) };
}

// Always include zero; scale before subtraction to keep finite, opposite-sign extremes finite.
export function chartAxis(points: Reading[]) {
  const magnitude = Math.max(...points.map(p => Math.abs(p.value))) || 1;
  const relative = points.map(p => p.value / magnitude);
  const low = Math.min(0, ...relative), high = Math.max(0, ...relative);
  const locate = (n: number) => low === high ? 0.5 : (n - low) / (high - low);
  return { zero: locate(0), positions: relative.map(locate) };
}

export function compact(value: number) {
  const rounded = Number(value.toPrecision(7));
  return Number.isFinite(rounded) ? String(rounded) : String(value);
}

// Bounded suggestions only. A manually typed pointer can still address a
// particular node or cell without enumerating any large result array.
export function suggestPaths(payload: unknown) {
  const paths: string[] = [];
  const queue = [{ value: payload, path: "", depth: 0 }];
  let budget = 192;
  for (const { value, path, depth } of queue) {
    if (typeof value === "number" && path && readQuantity(payload, path) !== undefined) paths.push(path);
    if (!value || typeof value !== "object" || depth >= 4 ||
        (Array.isArray(value) && value.length > 6)) continue;
    for (const key in value) {
      if (--budget < 0) break;
      if (!Object.hasOwn(value, key) || key.length > 128) continue;
      const pointer = path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
      queue.push({ value: (value as Record<string, unknown>)[key], path: pointer, depth: depth + 1 });
    }
  }
  return paths;
}
