import type { WorkflowGraphDefinition as Graph } from "@/lib/api/workflow-types";
import { asWorkflowGraphDefinition, asWorkflowGraphFragment } from "../workbench-workflow-builder-import";
import { readLocalWorkflowBatch, replaceLocalWorkflowGraphs, WORKBENCH_LOCAL_WORKFLOWS_KEY } from "../workbench-workflow-local-storage";
import { definitionOf, inspectUpgrade, latest, root, updateReferences, migrateReferences, type Asset, type Revision, type RevisionComparison, type MigrationPreview } from "./definition";
import { MappingError, type MigrationPlan } from "./migration-rules";
import { sameDefinition } from "./operations";
import { checkProgram, type GateProgram } from "@/lib/workbench/workflow-regression";
import { gatePassed } from "./gate-run";

export const ASSET_LIBRARY = "kyuubiki.workbench.subgraphLibrary.v1";
export type Library = { raw: string | null; assets: Asset[] };

function key() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
}

function validateAsset(asset: Asset) {
  if (asset?.gate !== undefined) checkProgram(asset.gate);
  if (!asset || !/^[a-f0-9]{32}$/.test(asset.id) || !Array.isArray(asset.versions)
    || !asset.versions.length || asset.versions.length > 128) throw Error("storage");
  const seen = new Set<string>();
  for (const version of asset.versions) {
    if (!version || !/^[a-f0-9]{32}$/.test(version.key) || seen.has(version.key)) throw Error("storage");
    seen.add(version.key);
    const graph = asWorkflowGraphFragment(version.graph);
    if (!graph?.editor_subgraphs?.length || graph.nodes.length > 2048 || (graph.edges?.length ?? 0) > 4096
      || !sameDefinition(graph, definitionOf(graph, root(graph).id))) throw Error("storage");
  }
}

export function readLibrary(): Library {
  try {
    const raw = window.localStorage.getItem(ASSET_LIBRARY);
    const assets = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(assets) || assets.length > 128 || new Set(assets.map((a) => a.id)).size !== assets.length)
      throw Error("storage");
    for (const asset of assets) validateAsset(asset);
    return { raw, assets };
  } catch { throw Error("storage"); }
}

function store(library: Library, assets: Asset[]) {
  if (assets.length > 128) throw Error("limit");
  const raw = JSON.stringify(assets);
  if (window.localStorage.getItem(ASSET_LIBRARY) !== library.raw) throw Error("outdated");
  try { window.localStorage.setItem(ASSET_LIBRARY, raw); } catch { throw Error("storage"); }
  return { raw, assets };
}

function publication(library: Library, graph: Graph, groupId: string, name: string, assetId?: string) {
  const existing = library.assets.find((item) => item.id === assetId);
  if (assetId && !existing) throw Error("outdated");
  const definition = definitionOf(graph, groupId);
  const title = name.trim();
  if (!title || title.length > 80 || /[\x00-\x1f]/.test(title)
    || library.assets.some((item) => item !== existing && root(latest(item).graph).name === title)) throw Error("name");
  root(definition).name = title;
  if (existing && sameDefinition(latest(existing).graph, definition)) throw Error("unchanged");
  const version: Revision = { key: key(), graph: definition };
  const asset: Asset = { id: existing?.id ?? key(), versions: [...(existing?.versions ?? []), version] };
  if (existing?.gate) asset.gate = existing.gate;
  if (asset.versions.length > 128) throw Error("limit");
  validateAsset(asset);
  return asset;
}

function storeAsset(library: Library, asset: Asset) {
  return { library: store(library, [asset, ...library.assets.filter((item) => item.id !== asset.id)]), asset };
}

export function saveGate(library: Library, id: string, program: GateProgram | null) {
  const selected = library.assets.find((asset) => asset.id === id);
  if (!selected) throw Error("outdated");
  const asset = { ...selected };
  if (program) asset.gate = structuredClone(checkProgram(program));
  else delete asset.gate;
  return storeAsset(library, asset).library;
}

export function publish(library: Library, graph: Graph, groupId: string, name: string, assetId?: string) {
  return storeAsset(library, publication(library, graph, groupId, name, assetId));
}

export function reviewPublication(library: Library, graph: Graph, groupId: string, asset: Asset) {
  if (window.localStorage.getItem(ASSET_LIBRARY) !== library.raw) throw Error("outdated");
  const current = library.assets.find((item) => item.id === asset.id);
  if (!current || latest(current).key !== latest(asset).key) throw Error("outdated");
  const before = latest(current).graph;
  const candidate = publication(library, graph, groupId, root(before).name, current.id);
  const pair: RevisionComparison = {
    label: root(before).name, from: current.versions.length, to: candidate.versions.length,
    before, after: latest(candidate).graph, retained: [],
  };
  const linked = (g: Graph) => g.editor_subgraphs?.some((group) => group.reference?.asset === current.id);
  // Use the non-migrating reader: preview must neither rewrite storage nor silently
  // omit an unreadable workflow and label the release safe.
  const { raw, entries } = readBatch();
  const canvas = linked(graph) ? inspectUpgrade(graph, candidate) : null;
  const workflows = entries.filter((entry) => linked(entry.graph)).map((entry) => ({
    id: entry.id, name: entry.name, ...inspectUpgrade(entry.graph, candidate),
  }));
  function commit() {
    if (window.localStorage.getItem(WORKBENCH_LOCAL_WORKFLOWS_KEY) !== raw) throw Error("outdated");
    return storeAsset(library, candidate);
  }
  return { ...pair, canvas, workflows, commit };
}

export type PublicationReview = ReturnType<typeof reviewPublication>;

function readBatch() {
  try { return readLocalWorkflowBatch(); } catch { throw Error("storage"); }
}

export function removeAsset(library: Library, id: string) {
  return store(library, library.assets.filter((item) => item.id !== id));
}

export function previewGraph(graph: Graph, asset: Asset) {
  const revisions = (graph.editor_subgraphs ?? []).flatMap((group) =>
    group.reference?.asset === asset.id ? [group.reference.revision] : []);
  if (!revisions.length) return null;
  const info = { count: revisions.length, versions: [...new Set(revisions)] };
  try {
    const result = updateReferences(graph, asset);
    return { ...info, kept: result.kept, error: "", pending: graph !== result.graph };
  } catch (reason) {
    return { ...info, kept: 0, error: reason instanceof Error ? reason.message : "invalid", pending: false };
  }
}

export function previewBatch(asset: Asset) {
  const { raw, entries } = readBatch();
  const rows = entries.flatMap(({ id, name, graph }) => {
    const result = previewGraph(graph, asset);
    return result ? [{ ...result, id, name }] : [];
  });
  return { raw, rows };
}

function selectedBatch(library: Library, assetId: string, expected: string | null, workflowIds: string[]) {
  const asset = library.assets.find((item) => item.id === assetId);
  if (!asset || window.localStorage.getItem(ASSET_LIBRARY) !== library.raw) throw Error("outdated");
  const batch = readBatch();
  if (batch.raw !== expected || !workflowIds.length || new Set(workflowIds).size !== workflowIds.length) throw Error("outdated");
  const entries = workflowIds.map((id) => {
    const entry = batch.entries.find((item) => item.id === id);
    if (!entry) throw Error("outdated");
    return entry;
  });
  return { asset, entries };
}

function planBatch(library: Library, assetId: string, expected: string | null, workflowIds: string[],
  comparisons?: RevisionComparison[]) {
  const { asset, entries } = selectedBatch(library, assetId, expected, workflowIds);
  const updates = new Map<string, Graph>();
  for (const entry of entries) {
    const id = entry.id;
    const parts: RevisionComparison[] = [];
    const { graph } = updateReferences(entry.graph, asset, comparisons ? parts : undefined);
    for (const part of parts) comparisons?.push({ ...part, label: entry.name + " · " + id + " / " + part.label });
    if (entry.graph === graph) throw Error("outdated");
    updates.set(id, graph);
  }
  if (window.localStorage.getItem(ASSET_LIBRARY) !== library.raw) throw Error("outdated");
  return updates;
}

export function reviewBatch(library: Library, assetId: string, expected: string | null, workflowIds: string[]) {
  const comparisons: RevisionComparison[] = [];
  planBatch(library, assetId, expected, workflowIds, comparisons);
  return comparisons;
}

export function applyBatch(library: Library, assetId: string, expected: string | null, workflowIds: string[]) {
  if (library.assets.find((asset) => asset.id === assetId)?.gate) throw Error("gateRequired");
  replaceLocalWorkflowGraphs(expected, planBatch(library, assetId, expected, workflowIds));
}

export function previewMigration(graph: Graph, asset: Asset, plan: MigrationPlan, label = ""): MigrationPreview {
  try {
    const { graph: after, instances } = migrateReferences(graph, asset, plan);
    if (!asWorkflowGraphDefinition(after)) throw Error("invalid");
    return { label, before: graph, after, instances, to: asset.versions.length };
  } catch (error) {
    const source = label || graph.name || graph.id;
    const field = error instanceof MappingError ? source + " / " + error.field : source;
    throw new MappingError(error instanceof Error ? error.message : "invalid", field);
  }
}

export type { MigrationPreview };

export function reviewMigrationBatch(library: Library, assetId: string, expected: string | null,
  workflowIds: string[], plan: MigrationPlan) {
  const { asset, entries } = selectedBatch(library, assetId, expected, workflowIds);
  const items = entries.map((entry) => previewMigration(entry.graph, asset, plan, entry.name + " · " + entry.id));
  // Commit the exact reviewed graphs, independent of subsequent form edits.
  const updates = new Map(items.map((item) => [item.before.id, structuredClone(item.after)]));
  const gate = asset.gate && structuredClone(asset.gate);
  function commit() {
    if (window.localStorage.getItem(ASSET_LIBRARY) !== library.raw) throw Error("outdated");
    if (gate) {
      const current = readBatch();
      if (current.raw !== expected) throw Error("outdated");
      const originals = new Map(current.entries.map(({ id, graph }) => [id, graph]));
      if (!gatePassed(items, gate) || items.length !== updates.size ||
        new Set(items.map((item) => item.before.id)).size !== updates.size ||
        items.some(({ before, after }) => !sameDefinition(originals.get(before.id), before)
          || !sameDefinition(updates.get(before.id), after))) throw Error("gateRequired");
    }
    replaceLocalWorkflowGraphs(expected, updates);
  }
  return { items, commit };
}
