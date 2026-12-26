import type { WorkflowResultItem as Item } from "@/lib/api/workflow-types";
import { convertQuantity, readQuantity, readRows } from "@/lib/workbench/workflow-result-panel";
import { suggestPaths } from "./quantities";

export type ProfileItem = Extract<Item, { kind: "xy" }>;
type Point = { x: number; y: number; rawX: number; rawY: number };
export type Series = { points: Point[]; min: number; max: number; left: number; right: number };

export function rowOptions(payload: unknown) {
  const rows = new Map<string, string[]>();
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return rows;
  let budget = 64;
  for (const key in payload) {
    if (budget-- <= 0 || rows.size >= 12) break;
    const path = "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
    const cells = readRows(payload, path);
    if (cells && Object.hasOwn(cells, 0)) {
      const options = suggestPaths(cells[0]);
      if (options.length) rows.set(path, options);
    }
  }
  return rows;
}

export function readSeries(item: ProfileItem, payload: unknown): { series: Series } | { missing: string } {
  const rows = readRows(payload, item.path);
  if (!rows) return { missing: item.path };
  const points: Point[] = [];
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < rows.length; i++) {
    if (!Object.hasOwn(rows, i)) return { missing: item.path + "/" + i };
    const rawX = readQuantity(rows[i], item.x_path), rawY = readQuantity(rows[i], item.y_path);
    const x = rawX !== undefined ? convertQuantity(rawX, item.x_source_unit, item.x_unit) : undefined;
    const y = rawY !== undefined ? convertQuantity(rawY, item.source_unit, item.unit) : undefined;
    // No sort, smoothing or decimation: never reorder a path or mask a missing station.
    if (x === undefined || rawX === undefined || (i && x <= points[i - 1].x))
      return { missing: item.path + "/" + i + item.x_path };
    if (y === undefined || rawY === undefined)
      return { missing: item.path + "/" + i + item.y_path };
    min = Math.min(min, y);
    max = Math.max(max, y);
    points.push({ x, y, rawX, rawY });
  }
  return { series: { points, min, max, left: points[0].x, right: points[points.length - 1].x } };
}

export function fraction(value: number, low: number, high: number) {
  if (high === low) return .5;
  if (Number.isFinite(high - low)) return (value - low) / (high - low);
  return (value / 2 - low / 2) / (high / 2 - low / 2);
}

export function nearest(points: Point[], x: number) {
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x <= x) lo = mid;
    else hi = mid;
  }
  return x - points[lo].x <= points[hi].x - x ? lo : hi;
}
