import type {
  WorkflowGraphDefinition as Graph, WorkflowGraphNode, WorkflowGroupParameter as Parameter,
  WorkflowGroupPort as Port, WorkflowSubgraph as Group, WorkflowParameterRange,
} from "@/lib/api/workflow-types";

export type Direction = "inputs" | "outputs";
export type Scalar = string | boolean | number;
export const directions = ["inputs", "outputs"] as const;
const banned = new Set(["constructor", "prototype", "__proto__"]);
const nameOK = (s: unknown): s is string =>
  typeof s === "string" && s.length > 0 && s.length <= 80 && s.trim() === s && !/[\x00-\x1f]/.test(s);
export const portKey = (p: Pick<Port, "node" | "port">) => JSON.stringify([p.node, p.port]);
export const paramKey = (p: Parameter) => JSON.stringify([p.node, p.path]);
const scalar = (x: unknown): x is Scalar =>
  typeof x === "string" || typeof x === "boolean" || (typeof x === "number" && Number.isFinite(x));

// Editor fields and migration rules must agree even when a browser accepts
// a nonzero decimal as zero. NaN keeps an invalid entry distinct from a blank bound.
export function parseParameterNumber(raw: string): number {
  const text = raw.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return NaN;
  const value = Number(text);
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(text.split(/[eE]/)[0]))) return NaN;
  return value;
}

export function validRange(range: WorkflowParameterRange | undefined, value: Scalar) {
  if (range === undefined) return true;
  if (typeof value !== "number" || !Number.isFinite(value) || !range || typeof range !== "object"
      || Array.isArray(range) || !Object.keys(range).length
      || Object.keys(range).some(key => !["unit", "min", "max"].includes(key))) return false;
  const { unit, min, max } = range;
  if (unit === undefined && min === undefined && max === undefined) return false;
  return (unit === undefined || (typeof unit === "string" && unit === unit.trim()
      && /^[\p{L}\p{N} °%‰×·⋅/^()⁻+\-]{1,32}$/u.test(unit)))
    && (min === undefined || (Number.isFinite(min) && value >= min))
    && (max === undefined || (Number.isFinite(max) && value <= max));
}

function child(obj: unknown, key: string): unknown {
  if (obj === null || typeof obj !== "object" || banned.has(key) || !Object.hasOwn(obj, key)
      || (Array.isArray(obj) && !/^(0|[1-9]\d*)$/.test(key))) throw Error("parameter");
  return (obj as Record<string, unknown>)[key];
}

export function parameterValue(graph: Graph, binding: Parameter): Scalar {
  if (!Array.isArray(binding.path) || !binding.path.length || binding.path.length > 16
    || !binding.path.every(nameOK)) throw Error("parameter");
  let value: unknown = graph.nodes.find((n) => n.id === binding.node)?.config;
  for (const part of binding.path) value = child(value, part);
  if (!scalar(value) || !validRange(binding.numeric, value)) throw Error("parameter");
  return value;
}

export function setParameter(graph: Graph, groupId: string, name: string, value: Scalar): Graph {
  const binding = graph.editor_subgraphs?.find((g) => g.id === groupId)?.parameters.find((p) => p.name === name);
  if (!binding || !scalar(value) || typeof value !== typeof parameterValue(graph, binding)
      || !validRange(binding.numeric, value)) throw Error("parameter");
  const nodes = graph.nodes.map((node) => {
    if (node.id !== binding.node) return node;
    const copy = structuredClone(node);
    let cursor: unknown = copy.config;
    for (const part of binding.path.slice(0, -1)) cursor = child(cursor, part);
    (cursor as Record<string, Scalar>)[binding.path.at(-1)!] = value;
    return copy;
  });
  // An enclosing group's public parameter can also target a linked child.
  const groups = graph.editor_subgraphs?.map((group) => {
    if (!group.reference) return group;
    const field = group.parameters.find((item) => paramKey(item) === paramKey(binding));
    if (!field) return group;
    const overrides = [...new Set([...(group.reference.overrides ?? []), field.name])];
    return { ...group, reference: { ...group.reference, overrides } };
  });
  return { ...graph, nodes, editor_subgraphs: groups };
}

function configFields(node: WorkflowGraphNode): Parameter[] {
  const fields: Parameter[] = [];
  function visit(value: unknown, path: string[]) {
    if (path.length > 16 || fields.length >= 512) return;
    if (scalar(value) && path.length) fields.push({ node: node.id, path, name: path.join(".") });
    else if (value && typeof value === "object") {
      for (const [key, part] of Object.entries(value)) {
        if (!banned.has(key) && nameOK(key)) visit(part, [...path, key]);
      }
    }
  }
  visit(node.config, []);
  return fields;
}

export function indexGraph(graph: Graph) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const groups = new Map((graph.editor_subgraphs ?? []).map((g) => [g.id, g]));
  const parent = new Map<string, string>();
  if (nodes.size !== graph.nodes.length || groups.size !== (graph.editor_subgraphs?.length ?? 0)
      || groups.size > 512) throw Error("invalid");
  for (const g of groups.values()) {
    if (!nameOK(g.id) || nodes.has(g.id) || !nameOK(g.name) || !Array.isArray(g.members)
        || !g.members.length || g.members.length > 2048) throw Error("invalid");
    for (const id of g.members) {
      const leaf = nodes.get(id);
      if (parent.has(id) || (!leaf && !groups.has(id)) || leaf?.kind === "input" || leaf?.kind === "output")
        throw Error("members");
      parent.set(id, g.id);
    }
  }
  const chains = new Map<string, string[]>();
  const ancestors = (id: string) => {
    const cached = chains.get(id);
    if (cached) return cached;
    const result: string[] = [];
    let key = parent.get(id);
    while (key !== undefined) {
      if (result.length >= 16 || result.includes(key)) throw Error("depth");
      result.push(key);
      key = parent.get(key);
    }
    chains.set(id, result);
    return result;
  };
  for (const id of parent.keys()) ancestors(id);
  for (const group of groups.values()) {
    const ref = group.reference;
    if (ref === undefined) continue;
    if (!ref || !nameOK(ref.asset) || !nameOK(ref.key) || !Number.isSafeInteger(ref.revision) || ref.revision < 1
      || ancestors(group.id).some((id) => groups.get(id)?.reference)) throw Error("invalid");
  }
  function visible(id: string, scope?: string): string | undefined {
    const chain = [id, ...ancestors(id)];
    return scope === undefined ? chain.at(-1) : chain[chain.indexOf(scope) - 1];
  }
  function ports(id: string, direction: Direction): Port[] {
    const group = groups.get(id);
    if (group) return group[direction];
    return (nodes.get(id)?.[direction] ?? []).map((p) => ({ name: p.id, node: id, port: p.id }));
  }
  function parameters(id: string) {
    return groups.get(id)?.parameters ?? configFields(nodes.get(id)!);
  }
  function members(scope?: string) {
    return scope ? groups.get(scope)!.members : [...nodes.keys(), ...groups.keys()].filter((id) => !parent.has(id));
  }
  return { nodes, groups, parent, ancestors, visible, ports, parameters, members };
}

export type Index = ReturnType<typeof indexGraph>;

export function interfaceOptions(graph: Graph, index: Index, members: string[]) {
  const selected = new Set(members);
  const inside = (id: string) => selected.has(id) || index.ancestors(id).some((key) => selected.has(key));
  const required = { inputs: new Set<string>(), outputs: new Set<string>() };
  const internal = new Set<string>();
  for (const { from, to } of graph.edges ?? []) {
    const left = inside(from.node), right = inside(to.node);
    if (left && right) internal.add(portKey(to));
    else if (left) required.outputs.add(portKey(from));
    else if (right) required.inputs.add(portKey(to));
  }
  return {
    inputs: members.flatMap((id) => index.ports(id, "inputs")).filter((p) => !internal.has(portKey(p))),
    outputs: members.flatMap((id) => index.ports(id, "outputs")),
    parameters: members.flatMap(index.parameters),
    required,
  };
}

function checkBindings<T extends { name: string }>(bindings: T[], options: T[], key: (b: T) => string, required = new Set<string>()) {
  if (!Array.isArray(bindings) || bindings.length > 128) throw Error("invalid");
  const available = new Set(options.map(key));
  const names = new Set<string>();
  const exposed = new Set<string>();
  for (const item of bindings) {
    if (!nameOK(item.name) || names.has(item.name) || exposed.has(key(item))) throw Error("name");
    if (!available.has(key(item))) throw Error("private");
    names.add(item.name);
    exposed.add(key(item));
  }
  for (const id of required) if (!exposed.has(id)) throw Error("boundary");
}

// Every edge belongs to the lowest common scope of its endpoints. Check each
// collapsed DAG as well as the leaves: A -> B -> C cannot hide A and C together.
export function checkSubgraphs(graph: Graph): Graph {
  const index = indexGraph(graph);
  const ranges = new Map<string, WorkflowParameterRange | undefined>();
  for (const g of index.groups.values()) {
    const options = interfaceOptions(graph, index, g.members);
    for (const d of directions) checkBindings(g[d], options[d], portKey, options.required[d]);
    checkBindings(g.parameters, options.parameters, paramKey);
    const overrides = g.reference?.overrides;
    if (overrides !== undefined && (!Array.isArray(overrides) || overrides.length > g.parameters.length
      || new Set(overrides).size !== overrides.length
      || overrides.some((name) => !g.parameters.some((field) => field.name === name)))) throw Error("parameter");
    for (const binding of g.parameters) {
      parameterValue(graph, binding);
      // A public alias is the same physical value, not another chance to
      // relabel units or to bypass the inner group's limits.
      const key = paramKey(binding), range = binding.numeric;
      const previous = ranges.get(key);
      if (ranges.has(key) && (previous?.unit !== range?.unit || previous?.min !== range?.min
          || previous?.max !== range?.max)) throw Error("parameter");
      ranges.set(key, range);
    }
  }
  const next = new Map<string, string[]>();
  const degrees = new Map<string, number>();
  const targets = new Set<string>();
  for (const { from, to } of graph.edges ?? []) {
    if (!index.nodes.get(from.node)?.outputs?.some((p) => p.id === from.port)
      || !index.nodes.get(to.node)?.inputs?.some((p) => p.id === to.port)
      || targets.has(portKey(to))) throw Error("connection");
    targets.add(portKey(to));
    const left = [from.node, ...index.ancestors(from.node)];
    const right = [to.node, ...index.ancestors(to.node)];
    while (left.length > 1 && right.length > 1 && left.at(-1) === right.at(-1)) { left.pop(); right.pop(); }
    const a = left.at(-1)!, b = right.at(-1)!;
    if (!next.has(a)) next.set(a, []);
    next.get(a)!.push(b);
    if (!degrees.has(a)) degrees.set(a, 0);
    degrees.set(b, (degrees.get(b) ?? 0) + 1);
  }
  const ready = [...degrees.keys()].filter((key) => !degrees.get(key));
  for (const key of ready) {
    for (const dest of next.get(key) ?? []) {
      const degree = degrees.get(dest)! - 1;
      degrees.set(dest, degree);
      if (degree === 0) ready.push(dest);
    }
  }
  if (ready.length !== degrees.size) throw Error("cycle");
  return graph;
}

export function validSubgraphs(graph: Graph) {
  if (graph.editor_subgraphs === undefined) return true;
  if (!Array.isArray(graph.editor_subgraphs)) return false;
  try { checkSubgraphs(graph); return true; } catch { return false; }
}
