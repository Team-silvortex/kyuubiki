import type {
  WorkflowGraphDefinition as Graph, WorkflowGraphNode as Node,
} from "@/lib/api/workflow-types";
import { indexGraph, directions, type Index } from "./model";
import { root } from "./definition";

export type Change = "added" | "removed" | "changed";
export type Field = { path: string; before: unknown; after: unknown; alias?: string };
export type Difference = {
  kind: "node" | "wire"; status: Change; title: string;
  before?: string; after?: string; fields: Field[];
};

function fieldsOf(before: unknown, after: unknown, aliases = new Map<string, string>()) {
  const fields: Field[] = [];
  function visit(a: unknown, b: unknown, path: string[]) {
    if (a === b) return;
    // Keep newly introduced and removed subtrees inspectable by field, including
    // scalar parameters inside arrays of rules, instead of one large JSON blob.
    if (a === undefined && b && typeof b === "object" && Object.keys(b).length) a = Array.isArray(b) ? [] : {};
    if (b === undefined && a && typeof a === "object" && Object.keys(a).length) b = Array.isArray(a) ? [] : {};
    if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        visit(Object.hasOwn(a, key) ? (a as Record<string, unknown>)[key] : undefined,
          Object.hasOwn(b, key) ? (b as Record<string, unknown>)[key] : undefined, [...path, key]);
      }
    } else {
      fields.push({ path: path.join("."), before: a, after: b, alias: aliases.get(JSON.stringify(path)) });
    }
  }
  visit(before, after, []);
  return fields;
}

function bucket<T>(values: T[], key: (value: T) => string) {
  const buckets = new Map<string, T[]>();
  for (const value of values) {
    const k = key(value);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(value);
  }
  return buckets;
}

function publicNames(graph: Graph) {
  const names = new Map<string, string[]>();
  for (const section of ["inputs", "outputs", "parameters"] as const) {
    for (const { node, name } of root(graph)[section]) {
      if (!names.has(node)) names.set(node, []);
      names.get(node)!.push(JSON.stringify([section, name]));
    }
  }
  return names;
}

// Definition IDs are positional, not permanent identities. Align unique roles
// first; for indistinguishable repeats keep their execution order.
function align(before: Graph, after: Graph) {
  const paired = new Map<string, string>();
  const used = new Set<string>();
  const op = (n: Node) => JSON.stringify([n.kind, n.operator_id]);
  const oldNames = publicNames(before), newNames = publicNames(after);
  const match = (a: Node, b: Node) => { paired.set(a.id, b.id); used.add(b.id); };
  function pass(left: (n: Node) => string, right = left, unique = true) {
    const old = bucket(before.nodes.filter((n) => !paired.has(n.id)), left);
    const next = bucket(after.nodes.filter((n) => !used.has(n.id)), right);
    for (const [key, group] of old) {
      const candidates = next.get(key);
      if (!candidates || (unique && (group.length > 1 || candidates.length > 1))) continue;
      group.slice(0, candidates.length).forEach((item, i) => match(item, candidates[i]));
    }
  }
  pass(op);
  pass((n) => op(n) + oldNames.get(n.id)?.sort().join(""),
    (n) => op(n) + newNames.get(n.id)?.sort().join(""));
  pass((n) => op(n) + JSON.stringify(n.config));
  pass(op, op, false);
  // A different operator taking over the same slot is a replacement.
  pass((n) => n.id);
  return paired;
}

function nodeDetails(graph: Graph, index: Index) {
  const plans = bucket(graph.operator_fetch_plan ?? [], (entry) => String(entry.node_id));
  const values = new Map(graph.dataset_contract?.values.map((v) => [v.id, v]));
  return (node: Node) => {
    const { id, ...definition } = node;
    const aliases = new Map<string, string>();
    const groups = [...index.ancestors(id)].reverse().map((key) => {
      const group = index.groups.get(key)!;
      const local = <T extends { node: string }>(items: T[]) => items.filter((item) => item.node === id)
        .map(({ node: _node, ...item }) => item);
      const parameters = local(group.parameters);
      for (const field of parameters) {
        const path = JSON.stringify(["config", ...field.path]);
        if (!aliases.has(path)) aliases.set(path, field.name);
      }
      return { name: group.name, parameters, inputs: local(group.inputs), outputs: local(group.outputs),
        revision: group.reference?.revision };
    });
    const datasets = [...new Set([...(node.inputs ?? []), ...(node.outputs ?? [])]
      .flatMap((p) => p.dataset_value ? [p.dataset_value] : []))].map((id) => values.get(id));
    const fetch = plans.get(id)?.map(({ node_id: _id, ...entry }) => entry);
    return { aliases, data: { ...definition, groups, datasets, fetch } };
  };
}

function connections(graph: Graph, index: Index, address: (node: string) => string, workflow: boolean) {
  const wires = new Map<string, { id: string; title: string; data: unknown }>();
  const priorities = new Map<string, number>();
  for (const { id, from, to, ...contract } of graph.edges ?? []) {
    const key = JSON.stringify([address(from.node), from.port, address(to.node), to.port]);
    const title = from.node + "." + from.port + " → " + to.node + "." + to.port;
    let priority: number | undefined;
    if (index.nodes.get(to.node)?.operator_id === "transform.first_available") {
      priority = (priorities.get(to.node) ?? 0) + 1;
      priorities.set(to.node, priority);
    }
    wires.set(key, { id, title, data: { ...contract, priority } });
  }
  if (workflow) return wires;
  for (const direction of directions) {
    for (const port of root(graph)[direction]) {
      const id = JSON.stringify([direction, port.name]);
      const key = JSON.stringify([direction, port.name, address(port.node), port.port]);
      const ends = [port.name, port.node + "." + port.port];
      wires.set(key, { id, title: (direction === "inputs" ? ends : ends.reverse()).join(" → "), data: null });
    }
  }
  return wires;
}

// Expand nested groups only for display; the definition and the draft stay intact.
function projection(graph: Graph, workflow: boolean) {
  if (workflow) {
    const expanded = { ...graph, editor_subgraphs: undefined };
    return { graph: expanded, index: indexGraph(expanded), scope: undefined };
  }
  const group = root(graph);
  const expanded = { ...graph, editor_subgraphs: [{ ...group, members: graph.nodes.map((n) => n.id) }] };
  return { graph: expanded, index: indexGraph(expanded), scope: group.id };
}

export function diffRevisions(before: Graph, after: Graph, workflow = false) {
  const a = indexGraph(before), b = indexGraph(after);
  const left = nodeDetails(before, a), right = nodeDetails(after, b);
  // Full workflows keep their actual node addresses. A role match could pair
  // an inserted operator with a similar one outside the migrated group.
  const paired = workflow
    ? new Map(before.nodes.filter((n) => b.nodes.has(n.id)).map((n) => [n.id, n.id]))
    : align(before, after);
  const used = new Set(paired.values());
  const changes: Difference[] = [];
  const label = (node: Node) => node.id + " · " + (node.operator_id ?? node.kind);
  for (const node of before.nodes) {
    const other = b.nodes.get(paired.get(node.id) ?? "");
    if (!other) {
      changes.push({ kind: "node", status: "removed", title: label(node), before: node.id,
        fields: fieldsOf({ config: node.config }, {}, left(node).aliases) });
      continue;
    }
    const prev = left(node), next = right(other);
    const fields = fieldsOf(prev.data, next.data, new Map([...prev.aliases, ...next.aliases]));
    if (fields.length) changes.push({
      kind: "node", status: "changed", title: label(other), before: node.id, after: other.id, fields,
    });
  }
  for (const node of after.nodes) {
    if (!used.has(node.id)) changes.push({ kind: "node", status: "added", title: label(node), after: node.id,
      fields: fieldsOf({}, { config: node.config }, right(node).aliases) });
  }
  const old = connections(before, a, (id) => paired.has(id) ? "n:" + paired.get(id) : "old:" + id, workflow);
  const next = connections(after, b, (id) => "n:" + id, workflow);
  for (const [key, wire] of old) {
    const other = next.get(key);
    if (!other) changes.push({ kind: "wire", status: "removed", title: wire.title, before: wire.id, fields: [] });
    else {
      const fields = fieldsOf(wire.data, other.data);
      if (fields.length) changes.push({ kind: "wire", status: "changed", title: other.title,
        before: wire.id, after: other.id, fields });
    }
  }
  for (const [key, wire] of next) {
    if (!old.has(key)) changes.push({ kind: "wire", status: "added", title: wire.title, after: wire.id, fields: [] });
  }
  return { changes, before: projection(before, workflow), after: projection(after, workflow) };
}
