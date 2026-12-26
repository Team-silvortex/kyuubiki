import type { WorkflowGraphDefinition as Graph, WorkflowGroupPort as Port } from "@/lib/api/workflow-types";
import { directions, parameterValue, parseParameterNumber, setParameter, type Direction, type Scalar } from "./model";

export type ParameterMode = "inherit" | "keep" | "convert" | "scale" | "useDefault" | "retire";
export type ParameterRule = { target: string; mode: ParameterMode; factor?: string };
export type MigrationRules = Record<Direction, Map<string, string>> & {
  parameters: Map<string, ParameterRule>;
};
export type MigrationPlan = Map<number, MigrationRules>;
export type MigrationValue = {
  source: string; target: string; mode: ParameterMode | "added"; before?: Scalar; after?: Scalar; override: boolean;
};

export function portType(graph: Graph, direction: Direction, binding: Port) {
  return graph.nodes.find((item) => item.id === binding.node)?.[direction]?.find((item) => item.id === binding.port);
}

export function portChoices(base: Graph, next: Graph, direction: Direction, port: Port) {
  const from = portType(base, direction, port);
  return next.editor_subgraphs![0][direction].filter((candidate) => {
    const to = portType(next, direction, candidate);
    return from && to && from.artifact_type === to.artifact_type && from.dataset_value === to.dataset_value;
  });
}

export function initialRules(base: Graph, next: Graph): MigrationRules {
  const source = base.editor_subgraphs![0], target = next.editor_subgraphs![0];
  const rules: MigrationRules = { inputs: new Map(), outputs: new Map(), parameters: new Map() };
  for (const direction of directions) {
    for (const port of source[direction]) {
      const same = portChoices(base, next, direction, port).some((item) => item.name === port.name);
      rules[direction].set(port.name, same ? port.name : "");
    }
  }
  for (const { name } of source.parameters) {
    rules.parameters.set(name, { target: target.parameters.some((item) => item.name === name) ? name : "", mode: "inherit" });
  }
  return rules;
}

export class MappingError extends Error {
  constructor(code: string, readonly field: string) { super(code); }
}

export function checkMapping(base: Graph, next: Graph, rules: MigrationRules) {
  if (base.schema_version !== next.schema_version) throw Error("schemaChanged");
  const source = base.editor_subgraphs![0], target = next.editor_subgraphs![0];
  for (const direction of directions) {
    const used = new Set<string>();
    for (const port of source[direction]) {
      const name = rules[direction].get(port.name);
      if (!name || !portChoices(base, next, direction, port).some((item) => item.name === name))
        throw new MappingError("mapPort", port.name);
      if (used.has(name)) throw new MappingError("mapDuplicate", name);
      used.add(name);
    }
    if (direction === "inputs") {
      const unused = target.inputs.find((item) => !used.has(item.name));
      if (unused) throw new MappingError("mapInput", unused.name);
    }
  }
  const assigned = new Set<string>();
  for (const field of source.parameters) {
    const rule = rules.parameters.get(field.name);
    if (rule?.mode === "retire" && !rule.target) continue;
    const dest = target.parameters.find((item) => item.name === rule?.target);
    if (!rule || !dest) throw new MappingError("mapParameter", field.name);
    if (assigned.has(dest.name)) throw new MappingError("mapDuplicate", dest.name);
    assigned.add(dest.name);
    const a = parameterValue(base, field), b = parameterValue(next, dest);
    if (!modes(a, b, field.numeric?.unit, dest.numeric?.unit).includes(rule.mode))
      throw new MappingError("mapType", field.name);
  }
}

export function modes(from: Scalar, to: Scalar, fromUnit?: string, toUnit?: string): ParameterMode[] {
  const options: ParameterMode[] = [];
  // Renaming a field is not unit conversion. Never guess a scale factor.
  if (fromUnit === toUnit) {
    if (typeof from === typeof to) options.push("inherit", "keep");
    else if (typeof from === "string" || typeof to === "string") options.push("convert");
  }
  if (typeof from === "number" && typeof to === "number") options.push("scale");
  return [...options, "useDefault"];
}

function decimal(text: string, field: string) {
  const value = parseParameterNumber(text);
  if (!Number.isFinite(value)) throw new MappingError("mapConversion", field);
  return value;
}

// Explicit transforms always consume the actual instance value, not the library default.
function transform(value: Scalar, dest: Scalar, rule: ParameterRule, field: string): Scalar {
  if (rule.mode === "scale" && typeof value === "number") {
    const factor = decimal(rule.factor ?? "", field);
    const result = value * factor;
    if (!factor || !Number.isFinite(result) || (result === 0 && value !== 0)) throw new MappingError("mapConversion", field);
    return result;
  }
  if (rule.mode !== "convert") return value;
  if (typeof dest === "string") return String(value);
  if (typeof value === "string") {
    if (typeof dest === "number") return decimal(value, field);
    if (value === "true" || value === "false") return value === "true";
  }
  throw new MappingError("mapConversion", field);
}

export function migrateValues(current: Graph, next: Graph, rules: MigrationRules, local: Set<string>) {
  let result = next;
  const overrides: string[] = [], values: MigrationValue[] = [];
  const target = next.editor_subgraphs![0];
  for (const field of current.editor_subgraphs![0].parameters) {
    const source = field.name;
    const rule = rules.parameters.get(source)!;
    const before = parameterValue(current, field);
    if (rule.mode === "retire") {
      values.push({ source, target: "", mode: rule.mode, before, override: false });
      continue;
    }
    const binding = target.parameters.find((item) => item.name === rule.target)!;
    const fallback = parameterValue(next, binding);
    const override = rule.mode !== "useDefault" && (rule.mode !== "inherit" || local.has(source));
    const after = override ? transform(before, fallback, rule, source) : fallback;
    if (override) {
      result = setParameter(result, target.id, binding.name, after);
      overrides.push(binding.name);
    }
    values.push({ source, target: binding.name, mode: rule.mode, before, after, override });
  }
  for (const field of target.parameters) {
    if (!values.some((value) => value.target === field.name))
      values.push({ source: "", target: field.name, mode: "added", after: parameterValue(next, field), override: false });
  }
  return { result, overrides, values };
}
