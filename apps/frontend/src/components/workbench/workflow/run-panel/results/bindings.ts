import type { WorkflowResultItem as Item } from "@/lib/api/workflow-types";
import { resultHints, sourceChoices } from "@/lib/workbench/workflow-result-fields";
import { nativeUnit } from "@/lib/workbench/workflow-result-panel";

export type Options = { ports: Map<string, string>; paths: Map<string, string[]> };

export function newItem(kind: Item["kind"], output: string, { ports, paths }: Options, title: string): Item {
  const hints = resultHints(ports.get(output));
  const common = { title, output, source_unit: "", unit: "" };
  if (kind === "solid3d") return { kind, output, title, field: "displacement", unit: "m", deformation_scale: 1 };
  if (kind === "xy") return { kind, ...common, path: hints?.profile ? "/nodes" : "", x_title: "X",
    x_path: hints?.profile ? "/x" : "", y_path: hints?.profile ?? "", x_source_unit: "", x_unit: "" };
  if (kind === "metric") return { kind, ...common, path: paths.get(output)?.[0] ?? "" };
  const vector = hints?.vector;
  const [first, second] = paths.get(output) ?? [];
  const points = vector ? ["X", "Y", "Z"].map((label, i) => ({ path: vector + "/" + i, label })) :
    [first, second].map((path, i) => ({ path: path ?? "", label: path?.split("/").at(-1)?.slice(0, 48) || String(i + 1) }));
  return { kind, ...common, points };
}

type Choices = { x?: readonly string[]; y?: readonly string[] };

export function choicesFor(item: Item, type?: string): Choices {
  if (item.kind === "metric") return { y: sourceChoices(type, item.path) };
  if (item.kind === "xy") return {
    x: sourceChoices(type, item.x_path, item.path), y: sourceChoices(type, item.y_path, item.path),
  };
  if (item.kind === "solid3d") return { y: [nativeUnit(item)] };
  // An explicit secondary port declares its own unit, never the primary's.
  let y: readonly string[] | undefined;
  for (const point of item.points) {
    if (point.output) continue;
    const options = sourceChoices(type, point.path);
    if (options) y = y ? y.filter(unit => options.includes(unit)) : options;
  }
  return { y };
}

function resolve(choices: readonly string[] | undefined, old: string, changed: boolean) {
  if (choices?.length === 1) return choices[0];
  // A new unknown field cannot inherit a previous field's physical meaning.
  return changed || (choices && !choices.includes(old)) ? "" : old;
}

function rebound(item: Item, previous?: Item) {
  if (!previous) return false;
  if ("points" in previous && "points" in item) {
    // Removing the first point promotes a secondary port with its own unit.
    if (item.points.length < previous.points.length) return false;
    if (item.points.some((point, i) => !point.output &&
      (previous.points[i]?.output || point.path !== previous.points[i]?.path))) return true;
  }
  return previous.output !== item.output;
}

export function bindSource(item: Item, type?: string, previous?: Item): Item {
  if (item.kind === "solid3d") return item;
  const { x, y } = choicesFor(item, type);
  const changed = rebound(item, previous);
  const rows = item.kind === "xy" && previous?.kind === "xy" && previous.path !== item.path;
  if (item.kind === "xy") {
    const unit = resolve(x, item.x_source_unit, changed || rows ||
      (previous?.kind === "xy" && item.x_path !== previous.x_path));
    if (unit !== item.x_source_unit) item = { ...item, x_source_unit: unit, x_unit: unit };
  }
  const unit = resolve(y, item.source_unit, changed || rows ||
    (item.kind === "xy" && previous?.kind === "xy" && item.y_path !== previous.y_path) ||
    (item.kind === "metric" && previous?.kind === "metric" && item.path !== previous.path));
  return unit !== item.source_unit ? { ...item, source_unit: unit, unit } : item;
}
