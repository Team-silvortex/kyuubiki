import type {
  WorkflowGraphDefinition as Graph, WorkflowResultItem as Item, WorkflowResultPanel as Panel,
} from "@/lib/api/workflow-types";

import { hasSolidView, sourceChoices } from "./workflow-result-fields";
export { knownSource } from "./workflow-result-fields";

export const resultLimits = { items: 16, points: 12, views: 2, rows: 4096, scale: 1e12 };

// Decimal exponents relative to the base unit. Equal dimensions do not necessarily
// mean interchangeable quantities (e.g. energy density and stress).
const dimensions: Record<string, number>[] = [
  { "1": 0, "%": -2 }, { m: 0, cm: -2, mm: -3, "µm": -6, nm: -9 },
  { "m²": 0, "cm²": -4, "mm²": -6 }, { "m³": 0, "cm³": -6, "mm³": -9 },
  { N: 0, kN: 3, MN: 6, mN: -3 }, { "N·m": 0, "N·mm": -3, "kN·m": 3 },
  { Pa: 0, kPa: 3, MPa: 6, GPa: 9 }, { J: 0, kJ: 3, mJ: -3, "µJ": -6, nJ: -9 },
  { "J/m³": 0, "kJ/m³": 3, "MJ/m³": 6 }, { kg: 0, g: -3, mg: -6 },
  { s: 0, ms: -3, "µs": -6 }, { Hz: 0, kHz: 3, MHz: 6 },
  { "m/s": 0, "mm/s": -3 }, { "m/s²": 0, "mm/s²": -3 },
  { K: 0, "°C": 0 }, { "K/m": 0, "K/mm": 3 }, { rad: 0, mrad: -3 },
  { W: 0, kW: 3, mW: -3 }, { "W/m²": 0, "kW/m²": 3 },
  { V: 0, mV: -3, kV: 3 }, { A: 0, mA: -3, "µA": -6 }, { T: 0, mT: -3, "µT": -6 },
];
export const sourceUnits = dimensions.flatMap(units => Object.keys(units));
export function displayUnits(source: string) {
  return Object.keys(dimensions.find(units => Object.hasOwn(units, source)) ?? {});
}

export function convertQuantity(value: number, source: string, target: string): number | undefined {
  if (!Number.isFinite(value)) return;
  const units = dimensions.find(d => Object.hasOwn(d, source) && Object.hasOwn(d, target));
  if (!units) return;
  if (source === target) return value;
  if (source === "K") return value - 273.15;
  if (target === "K") return value + 273.15;
  const exponent = units[source] - units[target];
  const result = exponent > 0 ? value * 10 ** exponent : value / 10 ** -exponent;
  if (Number.isFinite(result) && (result !== 0 || value === 0)) return result;
}

export function nativeUnit(item: Item) {
  return item.kind !== "solid3d" ? item.source_unit : item.field === "displacement" ? "m" : "Pa";
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
function exact(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
function name(text: unknown, max = 80): text is string {
  return typeof text === "string" && text.length > 0 && text.length <= max &&
    text === text.trim() && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text);
}

// Same pointer convention as regression gates, but one value per mark: no
// wildcards, expressions, prototype traversal or implicit numeric coercion.
function tokens(path: unknown) {
  if (!name(path, 256) || !path.startsWith("/") || /~(?![01])/.test(path)) return;
  const parts = path.slice(1).split("/");
  if (parts.length > 16 || parts.some(key => !key || ["*", "__proto__", "constructor", "prototype"].includes(key))) return;
  return parts.map(s => s.replaceAll("~1", "/").replaceAll("~0", "~"));
}
function readField(payload: unknown, path: string): unknown {
  const keys = tokens(path);
  if (!keys) return;
  let value = payload;
  for (const key of keys) {
    if (Array.isArray(value)) {
      if (!/^(0|[1-9]\d*)$/.test(key) || +key >= value.length || !Object.hasOwn(value, key)) return;
      value = value[+key];
    } else if (record(value) && Object.hasOwn(value, key)) {
      value = value[key];
    } else return;
  }
  return value;
}

export function readQuantity(payload: unknown, path: string) {
  const value = readField(payload, path);
  if (typeof value === "number" && Number.isFinite(value)) return value;
}

export function readRows(payload: unknown, path: string): unknown[] | undefined {
  const value = readField(payload, path);
  if (Array.isArray(value) && value.length >= 2 && value.length <= resultLimits.rows) return value;
}

export function resultPorts(graph: Graph) {
  const ports = new Map<string, string>();
  for (const node of graph.nodes) {
    if (node.kind !== "output") continue;
    for (const port of node.inputs ?? []) {
      const id = node.id + "." + port.id;
      ports.set(id, ports.has(id) ? "" : port.artifact_type);
    }
  }
  for (const [id, type] of ports) if (!type || !name(id, 256)) ports.delete(id);
  return ports;
}



// A curve's /rows + /x binds the same readings as /rows/0/x, /rows/1/x,
// etc. Compare declarations without having to load a receipt or expand rows.
type Binding = { output: string; keys: (string | null)[]; unit: string };
const rowIndex = (key: string | null) => key === null || /^(0|[1-9]\d*)$/.test(key) && +key < resultLimits.rows;
function overlaps(a: Binding["keys"], b: Binding["keys"]) {
  return a.length === b.length && a.every((key, i) =>
    key === b[i] || (key === null && rowIndex(b[i])) || (b[i] === null && rowIndex(key)));
}

export function validResultPanel(graph: Graph, value: unknown): value is Panel | undefined {
  if (value === undefined) return true;
  if (!record(value) || !exact(value, ["version", "items"]) || value.version !== 1 ||
      !Array.isArray(value.items) || !value.items.length || value.items.length > resultLimits.items) return false;
  return invalidResultIndex(resultPorts(graph), value.items) < 0;
}

export function invalidResultIndex(ports: ReadonlyMap<string, string>, items: readonly unknown[]) {
  const titles = new Set<string>(), sources: Binding[] = [];
  const scales = new Map<string, string>();
  let views = 0;
  for (const [index, item] of items.entries()) {
    if (!record(item) || !name(item.title) || !name(item.output, 256) || !name(item.unit, 12)) return index;
    const artifact = ports.get(item.output);
    const title = JSON.stringify([item.output, item.title]);
    if (!artifact || titles.has(title)) return index;
    titles.add(title);
    const common = ["kind", "output", "title", "unit"];
    if (item.kind === "solid3d") {
      if (!exact(item, [...common, "field", "deformation_scale"]) || ++views > resultLimits.views ||
          !hasSolidView(artifact) || !(item.field === "displacement" || item.field === "von_mises_stress") ||
          !displayUnits(item.field === "displacement" ? "m" : "Pa").includes(item.unit) ||
          typeof item.deformation_scale !== "number" || !Number.isFinite(item.deformation_scale) ||
          item.deformation_scale < 0 || item.deformation_scale > resultLimits.scale) return index;
      continue;
    }
    const source = item.source_unit, primary = item.output;
    if (!name(source, 12) || !displayUnits(source).includes(item.unit)) return index;
    const validPath = (path: unknown, unit = source, rows = "", output = primary) => {
      const fields = tokens(path);
      if (typeof path !== "string" || !fields) return false;
      const choices = sourceChoices(ports.get(output), path, rows);
      if (choices && !choices.includes(unit)) return false;
      if (choices && choices.length > 1) {
        // Quantities sharing one native scale (e.g. all absolute temperatures
        // on a single heat output) must agree, even across separate widgets.
        const scale = JSON.stringify([output, choices]);
        if (scales.has(scale) && scales.get(scale) !== unit) return false;
        scales.set(scale, unit);
      }
      const prefix = rows ? tokens(rows) : [];
      if (!prefix) return false;
      const keys = rows ? [...prefix, null, ...fields] : fields;
      if (sources.some(s => s.output === output && s.unit !== unit && overlaps(keys, s.keys))) return false;
      sources.push({ output, keys, unit });
      return true;
    };
    if (item.kind === "metric") {
      if (!exact(item, [...common, "source_unit", "path"]) || !validPath(item.path)) return index;
    } else if (item.kind === "xy") {
      if (!exact(item, [...common, "path", "x_title", "x_path", "x_source_unit", "x_unit", "y_path", "source_unit"]) ||
          !name(item.path, 256) || !tokens(item.path) || !name(item.x_title) ||
          !name(item.x_source_unit, 12) || !name(item.x_unit, 12) || !displayUnits(item.x_source_unit).includes(item.x_unit) ||
          !validPath(item.x_path, item.x_source_unit, item.path) || !validPath(item.y_path, source, item.path)) return index;
    } else if (item.kind === "bars" || item.kind === "line") {
      if (!exact(item, [...common, "source_unit", "points"]) || !Array.isArray(item.points) ||
          item.points.length < 2 || item.points.length > resultLimits.points) return index;
      const labels = new Set<string>(), paths = new Set<string>();
      for (const [i, point] of item.points.entries()) {
        if (!record(point) || !name(point.label, 48) || labels.has(point.label) || !name(point.path, 256)) return index;
        let output = primary, unit = source;
        if (!exact(point, ["label", "path"])) {
          if (i === 0 || !exact(point, ["label", "path", "output", "source_unit"]) ||
              !name(point.output, 256) || !ports.has(point.output) ||
              !name(point.source_unit, 12) || !displayUnits(point.source_unit).includes(item.unit)) return index;
          output = point.output;
          unit = point.source_unit;
        }
        const address = JSON.stringify([output, point.path]);
        if (!validPath(point.path, unit, "", output) || paths.has(address)) return index;
        labels.add(point.label);
        paths.add(address);
      }
    } else return index;
  }
  return -1;
}

export function withResultPanel(graph: Graph, panel?: Panel): Graph {
  const { editor_results: _, ...rest } = graph;
  return panel ? { ...rest, editor_results: panel } : rest;
}
