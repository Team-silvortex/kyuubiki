import type {
  WorkflowGraphDefinition as Graph, WorkflowGroupPort as Port, WorkflowSubgraph as Group,
} from "@/lib/api/workflow-types";
import { checkSubgraphs, indexGraph, interfaceOptions, paramKey, portKey, type Direction } from "./model";

export function allocate(used: Set<string>, base: string) {
  const prefix = base.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 110);
  let n = 1;
  while (used.has(prefix + "_" + n)) n++;
  const key = prefix + "_" + n;
  used.add(key);
  return key;
}

export function suggestName(name: string, existing: { name: string }[]) {
  const names = new Set(existing.map((item) => item.name));
  const base = name.slice(0, 72).trim() || "value";
  let next = base;
  for (let n = 2; names.has(next); n++) next = base + "_" + n;
  return next;
}

export function prepareGroup(graph: Graph, members: string[], name: string): Group {
  const index = indexGraph(graph);
  const id = allocate(new Set([...index.nodes.keys(), ...index.groups.keys()]), "group");
  const options = interfaceOptions(graph, index, members);
  function initial(direction: Direction) {
    const result: Port[] = [];
    for (const port of options[direction]) {
      if (options.required[direction].has(portKey(port))) {
        result.push({ ...port, name: suggestName(port.name, result) });
      }
    }
    return result;
  }
  // Forward existing parent exports even when their ports have no external wire yet.
  const parent = index.groups.get(index.parent.get(members[0]) ?? "");
  const parameters: Group["parameters"] = [];
  const publicFields = new Map(parent?.parameters.map(item => [paramKey(item), item]));
  for (const item of options.parameters) {
    const exposed = publicFields.get(paramKey(item));
    if (exposed) parameters.push({ ...item, ...(exposed.numeric && { numeric: { ...exposed.numeric } }),
      name: suggestName(item.name, parameters) });
  }
  for (const d of ["inputs", "outputs"] as const) {
    for (const item of parent?.[d] ?? []) options.required[d].add(portKey(item));
  }
  return { id, name, members, inputs: initial("inputs"), outputs: initial("outputs"), parameters };
}

export function saveGroup(graph: Graph, group: Group): Graph {
  const index = indexGraph(graph);
  const old = index.groups.get(group.id);
  const copy = structuredClone(group);
  copy.name = copy.name.trim();
  if (old) {
    if (JSON.stringify(old.members) !== JSON.stringify(copy.members)) throw Error("members");
    index.groups.set(group.id, copy);
  } else {
    const parent = index.parent.get(group.members[0]);
    if (group.members.some((id) => index.parent.get(id) !== parent)) throw Error("members");
    if (parent) {
      const container = index.groups.get(parent)!;
      const selected = new Set(group.members);
      index.groups.set(parent, { ...container, members: [...container.members.filter((id) => !selected.has(id)), group.id] });
    }
    index.groups.set(group.id, copy);
  }
  // Keep local names while relaying the leaf declaration through enclosing groups.
  const bindings = new Map(copy.parameters.map(p => [paramKey(p), p]));
  for (let id = index.parent.get(copy.members[0]); id; id = index.parent.get(id)) {
    if (id === copy.id) continue;
    const outer = index.groups.get(id)!;
    index.groups.set(id, { ...outer, parameters: outer.parameters.map(p => {
      const source = bindings.get(paramKey(p));
      return source ? { ...source, name: p.name } : p;
    }) });
  }
  return checkSubgraphs({ ...graph, editor_subgraphs: [...index.groups.values()] });
}

// Recovery must work even when the group index cannot be built.
export function clearGroups(graph: Graph): Graph {
  const { editor_subgraphs: _groups, ...rest } = graph;
  return rest;
}

export function ungroup(graph: Graph, id: string): Graph {
  const index = indexGraph(graph);
  const group = index.groups.get(id);
  if (!group) throw Error("members");
  index.groups.delete(id);
  const parent = index.groups.get(index.parent.get(id) ?? "");
  if (parent) index.groups.set(parent.id, {
    ...parent, members: parent.members.flatMap((m) => m === id ? group.members : [m]),
  });
  const next = { ...graph };
  if (index.groups.size) next.editor_subgraphs = [...index.groups.values()];
  else delete next.editor_subgraphs;
  return checkSubgraphs(next);
}

export function connect(graph: Graph, from: Port | null, to: Port): Graph {
  const edges = [...(graph.edges ?? [])];
  const at = edges.findIndex((e) => portKey(e.to) === portKey(to));
  if (!from) {
    if (at >= 0) edges.splice(at, 1);
  } else {
    const { nodes } = indexGraph(graph);
    const a = nodes.get(from.node)?.outputs?.find((p) => p.id === from.port);
    const b = nodes.get(to.node)?.inputs?.find((p) => p.id === to.port);
    if (!a || !b || a.artifact_type !== b.artifact_type || a.dataset_value !== b.dataset_value) throw Error("type");
    const edge = {
      id: edges[at]?.id ?? allocate(new Set(edges.map((e) => e.id)), "wire"),
      from: { node: from.node, port: from.port }, to: { node: to.node, port: to.port },
      artifact_type: a.artifact_type, ...(a.dataset_value && { dataset_value: a.dataset_value }),
    };
    if (at < 0) edges.push(edge);
    else edges[at] = edge; // Preserve the selection priority of first_available.
  }
  if (edges.length > 4096) throw Error("limit");
  return checkSubgraphs({ ...graph, edges });
}

export function sameDefinition(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(
    ([key, value]) => Object.hasOwn(b, key) && sameDefinition(value, (b as Record<string, unknown>)[key]),
  );
}

// Instances are snapshots. Only internal wires and (within the same graph)
// existing incoming connections are duplicated. Never steal a downstream input.
export function instantiate(graph: Graph, source: Graph, id: string) {
  const origin = indexGraph(checkSubgraphs(source));
  const target = indexGraph(graph);
  const root = origin.groups.get(id);
  if (!root) throw Error("members");
  const used = new Set([...target.groups.keys(), ...target.nodes.keys()]);
  const ids = new Map<string, string>();
  for (const key of [...origin.groups.keys(), ...origin.nodes.keys()]) {
    if (key === id || origin.ancestors(key).includes(id)) ids.set(key, allocate(used, key));
  }
  const rebind = <T extends { node: string }>(binding: T) => ({ ...binding, node: ids.get(binding.node)! });
  const nodes = source.nodes.filter((n) => ids.has(n.id)).map((node) =>
    ({ ...structuredClone(node), id: ids.get(node.id)! }));
  const groups = [...origin.groups.values()].filter((g) => ids.has(g.id)).map((g) => ({
    id: ids.get(g.id)!, name: g.id === id ? suggestName(g.name, [...target.groups.values()]) : g.name,
    members: g.members.map((m) => ids.get(m)!), inputs: g.inputs.map(rebind),
    outputs: g.outputs.map(rebind), parameters: structuredClone(g.parameters).map(rebind),
  }));
  const edgeIds = new Set(graph.edges?.map((edge) => edge.id));
  const edges = (source.edges ?? []).filter((edge) =>
    ids.has(edge.to.node) && (ids.has(edge.from.node) || (source === graph && !origin.parent.has(id))),
  ).map((edge) => ({
    ...structuredClone(edge), id: allocate(edgeIds, edge.id),
    from: ids.has(edge.from.node) ? rebind(edge.from) : { ...edge.from }, to: rebind(edge.to),
  }));
  const next: Graph = {
    ...graph, nodes: [...graph.nodes, ...nodes], edges: [...(graph.edges ?? []), ...edges],
    editor_subgraphs: [...target.groups.values(), ...groups],
  };
  if (next.nodes.length > 2048 || next.edges!.length > 4096) throw Error("limit");
  const fetches = source.operator_fetch_plan?.filter((item) => typeof item.node_id === "string" && ids.has(item.node_id))
    .map((item) => ({ ...structuredClone(item), node_id: ids.get(item.node_id as string)! }));
  if (fetches?.length) next.operator_fetch_plan = [...(graph.operator_fetch_plan ?? []), ...fetches];

  if (source !== graph) next.dataset_contract = mergeDefinitions(graph, source, nodes);
  if (!next.dataset_contract) delete next.dataset_contract;
  return { graph: checkSubgraphs(next), id: ids.get(id)! };
}

export function mergeDefinitions(graph: Graph, source: Graph, nodes: Graph["nodes"]) {
    const needed = new Set(nodes.flatMap((n) => [...(n.inputs ?? []), ...(n.outputs ?? [])])
      .flatMap((port) => port.dataset_value ? [port.dataset_value] : []));
    const additions = [];
    for (const key of needed) {
      const value = source.dataset_contract?.values.find((v) => v.id === key);
      const current = graph.dataset_contract?.values.find((v) => v.id === key);
      if (!value || (current && !sameDefinition(current, value))) throw Error("dataset");
      if (!current) additions.push(structuredClone(value));
    }
    if (additions.length) return {
      ...(graph.dataset_contract ?? source.dataset_contract!),
      values: [...(graph.dataset_contract?.values ?? []), ...additions],
    };
    return graph.dataset_contract;
}
