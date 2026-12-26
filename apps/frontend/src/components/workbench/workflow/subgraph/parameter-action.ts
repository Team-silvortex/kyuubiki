import type { WorkflowGraphDefinition as Graph, WorkflowSubgraph as Group } from "@/lib/api/workflow-types";
import { parameterValue, parseParameterNumber, setParameter, validRange, type Scalar } from "./model";

export type ParameterChange = {
  kind: "set";
  owner: Graph;
  group: string;
  name: string;
  value: Scalar;
};

export function applyParameterChange(graph: Graph, change: ParameterChange) {
  // Reimporting an identical file is still a new edit target.
  if (graph !== change.owner) throw Error("parameter:stale");
  return setParameter(graph, change.group, change.name, change.value);
}

// No DOM or VM dependency. Commands carry an opaque draft reference inside
// the host; neither that reference nor internal paths cross the script port.
export function parameterActions(graph: Graph, group: Group) {
  if (!graph.editor_subgraphs?.includes(group)) throw Error("parameter:stale");
  const bindings = new Map(group.parameters.map(field => [field.name, field]));
  if (bindings.size !== group.parameters.length) throw Error("parameter:ambiguous");
  function field(name: string) {
    const binding = bindings.get(name);
    if (!binding) throw Error("parameter:private");
    return binding;
  }
  const read = (name: string) => parameterValue(graph, field(name));
  function parse(name: string, text: string) {
    const value = read(name);
    if (typeof value === "string") return { value: text };
    if (typeof value === "boolean") return text === "true" || text === "false"
      ? { value: text === "true" } : { reason: "invalid_boolean" as const };
    const number = parseParameterNumber(text);
    if (!Number.isFinite(number)) return { reason: "invalid_number" as const };
    return validRange(field(name).numeric, number) ? { value: number } : { reason: "outside_range" as const };
  }
  function change(name: string, value: Scalar): ParameterChange {
    if (typeof value !== typeof read(name) || (typeof value === "number" && !Number.isFinite(value))
      || !validRange(field(name).numeric, value)) throw Error("parameter:invalid");
    return { kind: "set", owner: graph, group: group.id, name, value };
  }
  return { read, parse, change };
}
export type ParameterActions = ReturnType<typeof parameterActions>;
