import type {
  WorkflowGraphDefinition as Graph, WorkflowSubgraph as Group, WorkflowSubgraphReference as Reference,
  WorkflowGraphEdge as Edge, WorkflowGroupPort as Port, WorkflowGroupParameter as Parameter,
} from "@/lib/api/workflow-types";
import { hasValidCaseMaps } from "../workbench-workflow-case-map";
import { checkSubgraphs, indexGraph, paramKey, parameterValue, portKey, setParameter } from "./model";
import { allocate, instantiate, mergeDefinitions, sameDefinition } from "./operations";
import { checkUpgradeContract, instanceIssues, type InstanceImpact } from "./upgrade-contract";
import { checkMapping, migrateValues, type MigrationPlan, type MigrationRules, type MigrationValue } from "./migration-rules";

export type Revision = { key: string; graph: Graph };
export type Asset = { id: string; versions: Revision[]; gate?: import("@/lib/workbench/workflow-regression").GateProgram };
export type RevisionComparison = {
  label: string; from: number; to: number; before: Graph; after: Graph; retained: string[];
};
export const latest = (asset: Asset) => asset.versions.at(-1)!;
export const root = (graph: Graph) => graph.editor_subgraphs![0];
export function reference(asset: Asset): Reference {
  return { asset: asset.id, revision: asset.versions.length, key: latest(asset).key };
}

function rename(group: Group, id: (key: string) => string): Group {
  const bind = <T extends Port | Parameter>(item: T) => ({ ...item, node: id(item.node) });
  return {
    id: id(group.id), name: group.name, members: group.members.map(id),
    inputs: group.inputs.map(bind), outputs: group.outputs.map(bind), parameters: group.parameters.map(bind),
  };
}

function wire(edge: Edge, id: string, translate: (key: string) => string): Edge {
  return { ...edge, id, from: { ...edge.from, node: translate(edge.from.node) },
    to: { ...edge.to, node: translate(edge.to.node) } };
}

// Stable definition-local addresses let independently allocated copies be compared
// without storing the enclosing workflow, its input data or its other references.
function capture(graph: Graph, groupId: string) {
  const index = indexGraph(graph);
  const ids = new Map<string, string>();
  const groups: Group[] = [];
  function visit(key: string) {
    const group = index.groups.get(key);
    if (group) {
      ids.set(key, "group" + groups.length);
      groups.push(group);
      group.members.forEach(visit);
    }
  }
  if (!index.groups.has(groupId)) throw Error("members");
  visit(groupId);
  // Wrapping leaves changes tree order but not their original execution order.
  const nodes = graph.nodes.filter((node) => index.ancestors(node.id).includes(groupId));
  nodes.forEach((node, i) => ids.set(node.id, "node" + i));
  const local = (key: string) => ids.get(key)!;
  const edges = (graph.edges ?? []).filter((edge) => ids.has(edge.from.node) && ids.has(edge.to.node));
  const snapshot: Graph = {
    id: "subgraph", schema_version: graph.schema_version,
    nodes: nodes.map((node) => ({ ...node, id: local(node.id) })),
    edges: edges.map((edge, i) => wire(edge, "edge" + i, local)),
    editor_subgraphs: groups.map((group) => rename(group, local)),
  };
  const plan = graph.operator_fetch_plan?.filter((entry) => typeof entry.node_id === "string" && ids.has(entry.node_id));
  if (plan?.length) snapshot.operator_fetch_plan = plan.map((item) => ({ ...item, node_id: local(item.node_id as string) }));
  const contract = mergeDefinitions(snapshot, graph, nodes);
  if (contract) snapshot.dataset_contract = { id: "subgraph", schema_version: contract.schema_version,
    version: "1", values: contract.values };
  return { snapshot: structuredClone(snapshot), ids, edges };
}

export function definitionOf(graph: Graph, groupId: string) {
  return checkSubgraphs(capture(checkSubgraphs(graph), groupId).snapshot);
}

export function detach(graph: Graph, groupId: string): Graph {
  return { ...graph, editor_subgraphs: graph.editor_subgraphs!.map((group) => {
    if (group.id !== groupId) return group;
    const { reference: _ref, ...copy } = group;
    return copy;
  }) };
}

function pin(graph: Graph, groupId: string, asset: Asset): Graph {
  return checkSubgraphs({ ...graph, editor_subgraphs: graph.editor_subgraphs!.map((group) =>
    group.id === groupId ? { ...group, reference: reference(asset) } : group) });
}

export function insertAsset(graph: Graph, asset: Asset, mode: "copy" | "reference") {
  const source = latest(asset).graph;
  const instance = instantiate(graph, source, root(source).id);
  return mode === "copy" ? instance : { ...instance, graph: pin(instance.graph, instance.id, asset) };
}

export function linkMatchingGroup(graph: Graph, groupId: string, asset: Asset) {
  const snapshot = definitionOf(graph, groupId);
  root(snapshot).name = root(latest(asset).graph).name;
  if (!sameDefinition(snapshot, latest(asset).graph)) throw Error("modified");
  const index = indexGraph(graph);
  if (index.ancestors(groupId).some((key) => index.groups.get(key)?.reference)
    || graph.editor_subgraphs?.some((g) => g.reference && index.ancestors(g.id).includes(groupId))) throw Error("overlap");
  return pin(graph, groupId, asset);
}

export function resetDefaults(graph: Graph, groupId: string, asset?: Asset) {
  const group = indexGraph(graph).groups.get(groupId);
  const ref = group?.reference;
  const version = ref && asset?.versions[ref.revision - 1];
  if (!group || !ref || ref.asset !== asset?.id || !version || version.key !== ref.key) throw Error("missingVersion");
  let updated = graph;
  for (const name of ref.overrides ?? []) {
    const field = root(version.graph).parameters.find((item) => item.name === name);
    if (!field) throw Error("incompatible");
    updated = setParameter(updated, groupId, name, parameterValue(version.graph, field));
  }
  const { overrides: _overrides, ...rest } = ref;
  return checkSubgraphs({ ...updated, editor_subgraphs: updated.editor_subgraphs!.map((item) =>
    item.id === groupId ? { ...item, reference: rest } : item) });
}

function prepareReplacement(current: Graph, base: Graph, next: Graph, ref: Reference, rules?: MigrationRules) {
  let expected = base, result = next;
  const overrides: string[] = [];
  for (const field of root(base).parameters) {
    const binding = root(current).parameters.find((item) => item.name === field.name);
    if (!binding) throw Error("modified");
    const value = parameterValue(current, binding);
    if (ref.overrides?.includes(field.name) || value !== parameterValue(base, field)) {
      expected = setParameter(expected, root(expected).id, field.name, value);
      if (!rules) result = setParameter(result, root(result).id, field.name, value);
      overrides.push(field.name);
    }
  }
  root(current).name = root(base).name; // Instance titles are local.
  if (!sameDefinition(current, expected)) throw Error("modified");
  if (rules) return migrateValues(current, next, rules, new Set(overrides));
  return { result, overrides, values: [] };
}

export type MigratedInstance = {
  id: string; name: string; from: number; values: MigrationValue[]; rules: MigrationRules;
};
export type MigrationPreview = {
  label: string; before: Graph; after: Graph; instances: MigratedInstance[]; to: number;
};

type Migration = { plan: MigrationPlan; instances: MigratedInstance[] };

function replaceInstance(graph: Graph, group: Group, asset: Asset, comparisons?: RevisionComparison[], migration?: Migration) {
  const ref = group.reference!;
  const base = asset.versions[ref.revision - 1];
  if (!base || base.key !== ref.key) throw Error("missingVersion");
  if (ref.revision === asset.versions.length) return { graph, overrides: [], defaults: [] };
  const next = latest(asset).graph;
  const rules = migration?.plan.get(ref.revision);
  if (migration && !rules) throw Error("mapMissing");
  if (rules) checkMapping(base.graph, next, rules);
  const defaults = rules ? [] : checkUpgradeContract(base.graph, next);
  const { snapshot, ids, edges } = capture(graph, group.id);
  const { result, overrides, values } = prepareReplacement(snapshot, base.graph, next, ref, rules);
  if (rules) migration!.instances.push({ id: group.id, name: group.name, from: ref.revision, values, rules });
  comparisons?.push({
    label: group.name + " · " + group.id, from: ref.revision, to: asset.versions.length,
    before: snapshot, after: result, retained: overrides,
  });
  const used = new Set([...graph.nodes, ...graph.editor_subgraphs!].map((item) => item.id));
  const original = new Map([...ids].map(([id, local]) => [local, id]));
  for (const item of [...result.nodes, ...result.editor_subgraphs!]) {
    if (!original.has(item.id)) original.set(item.id, allocate(used, group.id + "_" + item.id));
  }
  const restore = (key: string) => original.get(key)!;
  const groups = result.editor_subgraphs!.map((item) => rename(item, restore));
  groups[0] = { ...groups[0], name: group.name,
    reference: { ...reference(asset), ...(overrides.length && { overrides }) } };
  const nodes = result.nodes.map((node) => ({ ...structuredClone(node), id: restore(node.id) }));
  const links = (direction: "inputs" | "outputs") => new Map(group[direction].map((port) => {
    const name = rules ? rules[direction].get(port.name) : port.name;
    return [portKey(port), groups[0][direction].find((item) => item.name === name)!];
  }));
  const inputs = links("inputs"), outputs = links("outputs");
  const fields = new Map(group.parameters.map((param) => {
    const name = rules ? rules.parameters.get(param.name)?.target : param.name;
    return [paramKey(param), groups[0].parameters.find((item) => item.name === name)];
  }));
  const endpoint = (port: Edge["from"], from: Map<string, Port>) => {
    if (!ids.has(port.node)) return port;
    const item = from.get(portKey(port));
    if (!item) throw Error("boundary");
    return { node: item.node, port: item.port };
  };
  // Keep the parent's aliases and the incoming edge order of priority merges.
  const parents = graph.editor_subgraphs!.filter((item) => !ids.has(item.id)).map((item) => ({
    ...item,
    inputs: item.inputs.map((p) => ({ ...p, ...endpoint(p, inputs) })),
    outputs: item.outputs.map((p) => ({ ...p, ...endpoint(p, outputs) })),
    parameters: item.parameters.map((p) => {
      if (!ids.has(p.node)) return p;
      const binding = fields.get(paramKey(p));
      if (!binding) throw Error(rules ? "mapParent" : "private");
      return { ...binding, name: p.name };
    }),
  }));
  const usedEdges = new Set(graph.edges?.map((edge) => edge.id));
  const internal = result.edges!.map((edge, i) => wire(edge, edges[i]?.id ?? allocate(usedEdges, "wire"), restore));
  let cursor = 0;
  const updatedEdges: Edge[] = [];
  for (const edge of graph.edges ?? []) {
    if (ids.has(edge.from.node) && ids.has(edge.to.node)) {
      if (cursor < internal.length) updatedEdges.push(internal[cursor++]);
    } else updatedEdges.push({ ...edge, from: endpoint(edge.from, outputs), to: endpoint(edge.to, inputs) });
  }
  let offset = 0;
  const ordered = graph.nodes.flatMap((node) => !ids.has(node.id) ? [node] : offset < nodes.length ? [nodes[offset++]] : []);
  const updated: Graph = {
    ...graph, nodes: [...ordered, ...nodes.slice(offset)],
    edges: [...updatedEdges, ...internal.slice(cursor)], editor_subgraphs: [...parents, ...groups],
  };
  const contract = mergeDefinitions(graph, result, nodes);
  if (contract) updated.dataset_contract = contract;
  if (graph.operator_fetch_plan || result.operator_fetch_plan) {
    updated.operator_fetch_plan = [
      ...(graph.operator_fetch_plan ?? []).filter((item) => !ids.has(item.node_id as string)),
      ...(result.operator_fetch_plan ?? []).map((item) => ({ ...item, node_id: restore(item.node_id as string) })),
    ];
  }
  if (updated.nodes.length > 2048 || updated.edges!.length > 4096) throw Error("limit");
  return { graph: checkSubgraphs(updated), overrides, defaults };
}

function planReferences(graph: Graph, asset: Asset, comparisons?: RevisionComparison[], impacts?: InstanceImpact[], migration?: Migration) {
  const refs = graph.editor_subgraphs?.filter((item) => item.reference?.asset === asset.id) ?? [];
  let current = graph, kept = 0;
  for (const group of refs) {
    const identity = { name: group.name, id: group.id, from: group.reference!.revision };
    try {
      const updated = replaceInstance(current, group, asset, comparisons, migration);
      current = updated.graph;
      kept += updated.overrides.length;
      impacts?.push({ ...identity, issues: [], retained: updated.overrides,
        defaults: updated.defaults.filter((name) => !updated.overrides.includes(name)) });
    } catch (error) {
      if (!impacts) throw error;
      impacts.push({ ...identity, retained: [], defaults: [],
        issues: instanceIssues(error, graph, group) });
    }
  }
  // A diagnostic pass may inspect later instances, but never return a partial graph.
  if (impacts?.some((item) => item.issues.length)) throw Error("incompatible");
  if (!hasValidCaseMaps(current)) throw Error("connection");
  return { graph: current, kept };
}

export function updateReferences(graph: Graph, asset: Asset, comparisons?: RevisionComparison[]) {
  return planReferences(graph, asset, comparisons);
}

export function migrateReferences(graph: Graph, asset: Asset, plan: MigrationPlan) {
  const instances: MigratedInstance[] = [];
  const result = planReferences(graph, asset, undefined, undefined, { plan, instances });
  if (!instances.length) throw Error("outdated");
  return { graph: result.graph, instances };
}

export function inspectUpgrade(graph: Graph, asset: Asset) {
  const instances: InstanceImpact[] = [];
  try {
    planReferences(graph, asset, undefined, instances);
  } catch (error) {
    if (!instances.some((item) => item.issues.length)) {
      return { instances, compatible: false, error: error instanceof Error ? error.message : "invalid" };
    }
    return { instances, compatible: false, error: "" };
  }
  return { instances, compatible: true, error: "" };
}
