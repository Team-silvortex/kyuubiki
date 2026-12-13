"use client";

import type { WorkflowCatalogEntry, WorkflowGraphDefinition } from "@/lib/api";
import { asWorkflowGraphDefinition } from "@/components/workbench/workflow/workbench-workflow-builder-import";
import { summarizeWorkflowInputArtifactContractHealth } from "@/components/workbench/workflow/workbench-workflow-fem-validation";
import { buildWorkflowPackageSearchIndex } from "@/components/workbench/workflow/workbench-workflow-package";
import { KYUUBIKI_PRODUCT_VERSION_LABEL } from "@/lib/product-version";

export const WORKBENCH_LOCAL_WORKFLOWS_KEY = "kyuubiki.workbench.workflowLibrary.v1";
export const WORKBENCH_LOCAL_WORKFLOW_LIMIT = 40;

export type StoredLocalWorkflow = {
  id: string;
  sourceWorkflowId: string;
  sourceWorkflowName?: string;
  name: string;
  summary: string;
  notes?: string;
  version: string;
  promotedAt: string;
  variantOfWorkflowId?: string;
  variantOfWorkflowName?: string;
  graph: WorkflowGraphDefinition;
  inputArtifactTexts?: Record<string, string>;
  tags?: string[];
  importedFromPackageId?: string;
  importedFromPackageVersion?: string;
};

let localWorkflowIdSequence = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeTimestamp(value: unknown): string | null {
  if (!isNonEmptyString(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function stripLegacyLocalWorkflowInputs(records: StoredLocalWorkflow[]) {
  const sanitized = records.map(({ inputArtifactTexts: _inputArtifactTexts, ...entry }) => entry);
  return sanitized as StoredLocalWorkflow[];
}

function asStoredLocalWorkflow(value: unknown): StoredLocalWorkflow | null {
  if (!isRecord(value)) return null;
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.sourceWorkflowId) ||
    !isNonEmptyString(value.name) ||
    typeof value.summary !== "string" ||
    !isNonEmptyString(value.version)
  ) {
    return null;
  }
  const promotedAt = normalizeTimestamp(value.promotedAt);
  const graph = asWorkflowGraphDefinition(value.graph);
  if (!promotedAt || !graph || graph.id !== value.id) return null;
  return {
    id: value.id,
    sourceWorkflowId: value.sourceWorkflowId,
    sourceWorkflowName:
      typeof value.sourceWorkflowName === "string" ? value.sourceWorkflowName : undefined,
    name: value.name,
    summary: value.summary,
    notes: typeof value.notes === "string" ? value.notes : undefined,
    version: value.version,
    promotedAt,
    variantOfWorkflowId:
      typeof value.variantOfWorkflowId === "string" ? value.variantOfWorkflowId : undefined,
    variantOfWorkflowName:
      typeof value.variantOfWorkflowName === "string" ? value.variantOfWorkflowName : undefined,
    graph,
    tags:
      Array.isArray(value.tags) && value.tags.every((entry) => typeof entry === "string")
        ? (value.tags as string[])
        : undefined,
    importedFromPackageId:
      typeof value.importedFromPackageId === "string" ? value.importedFromPackageId : undefined,
    importedFromPackageVersion:
      typeof value.importedFromPackageVersion === "string"
        ? value.importedFromPackageVersion
        : undefined,
  };
}

function normalizeStoredLocalWorkflows(values: unknown[]): StoredLocalWorkflow[] {
  const candidates = values
    .map(asStoredLocalWorkflow)
    .filter((entry): entry is StoredLocalWorkflow => entry !== null)
    .sort((left, right) => right.promotedAt.localeCompare(left.promotedAt));
  const seenIds = new Set<string>();
  const records: StoredLocalWorkflow[] = [];
  for (const entry of candidates) {
    if (seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    records.push(entry);
    if (records.length === WORKBENCH_LOCAL_WORKFLOW_LIMIT) break;
  }
  return records;
}

function readStoredLocalWorkflows(): StoredLocalWorkflow[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(WORKBENCH_LOCAL_WORKFLOWS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const records = normalizeStoredLocalWorkflows(parsed);
    const normalized = JSON.stringify(stripLegacyLocalWorkflowInputs(records));
    if (raw !== normalized) {
      // Normalization is best effort; recoverable records remain usable in memory.
      writeStoredLocalWorkflows(records);
    }
    return records;
  } catch {
    return [];
  }
}

function writeStoredLocalWorkflows(records: StoredLocalWorkflow[]): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(
      WORKBENCH_LOCAL_WORKFLOWS_KEY,
      JSON.stringify(stripLegacyLocalWorkflowInputs(records)),
    );
    return true;
  } catch {
    return false;
  }
}

function buildLocalWorkflowId(baseName: string) {
  const slug = baseName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "workflow";
  localWorkflowIdSequence = (localWorkflowIdSequence + 1) % Number.MAX_SAFE_INTEGER;
  return `workflow.local.${slug}.${Date.now()}.${localWorkflowIdSequence.toString(36)}`;
}

function cloneWorkflowGraph(graph: WorkflowGraphDefinition): WorkflowGraphDefinition {
  return JSON.parse(JSON.stringify(graph)) as WorkflowGraphDefinition;
}

export function listStoredLocalWorkflows(): StoredLocalWorkflow[] {
  return readStoredLocalWorkflows().sort((left, right) => right.promotedAt.localeCompare(left.promotedAt));
}

export function saveStoredLocalWorkflow(params: {
  sourceWorkflowId: string;
  workflowName: string;
  graph: WorkflowGraphDefinition;
  inputArtifactTexts?: Record<string, string>;
  summary?: string;
  notes?: string;
  tags?: string[];
  importedFromPackageId?: string;
  importedFromPackageVersion?: string;
  sourceWorkflowName?: string;
  variantOfWorkflowId?: string;
  variantOfWorkflowName?: string;
}): StoredLocalWorkflow | null {
  const baseName = params.graph.name?.trim() || params.workflowName.trim() || params.graph.id;
  const nextId = buildLocalWorkflowId(baseName);
  const nextGraph = cloneWorkflowGraph(params.graph);
  nextGraph.id = nextId;
  nextGraph.name = `${baseName} Local`;
  nextGraph.version = `${KYUUBIKI_PRODUCT_VERSION_LABEL} local`;

  const nextRecord: StoredLocalWorkflow = {
    id: nextId,
    sourceWorkflowId: params.sourceWorkflowId,
    sourceWorkflowName: params.sourceWorkflowName ?? params.workflowName,
    name: nextGraph.name,
    summary: params.summary?.trim() || `Local workflow promoted from ${params.workflowName}.`,
    notes: params.notes?.trim() ?? "",
    version: "local",
    promotedAt: new Date().toISOString(),
    variantOfWorkflowId: params.variantOfWorkflowId,
    variantOfWorkflowName: params.variantOfWorkflowName,
    graph: nextGraph,
    tags: params.tags,
    importedFromPackageId: params.importedFromPackageId,
    importedFromPackageVersion: params.importedFromPackageVersion,
  };
  const next = [nextRecord, ...readStoredLocalWorkflows()].slice(
    0,
    WORKBENCH_LOCAL_WORKFLOW_LIMIT,
  );
  return writeStoredLocalWorkflows(next) ? nextRecord : null;
}

export function removeStoredLocalWorkflow(workflowId: string): boolean {
  const current = readStoredLocalWorkflows();
  if (!current.some((entry) => entry.id === workflowId)) return false;
  return writeStoredLocalWorkflows(current.filter((entry) => entry.id !== workflowId));
}

export function renameStoredLocalWorkflow(workflowId: string, nextName: string): boolean {
  const trimmedName = nextName.trim();
  if (!trimmedName) return false;
  const current = readStoredLocalWorkflows();
  if (!current.some((entry) => entry.id === workflowId)) return false;
  return writeStoredLocalWorkflows(
    current.map((entry) => {
      if (entry.id !== workflowId) return entry;
      const nextGraph = cloneWorkflowGraph(entry.graph);
      nextGraph.name = trimmedName;
      return {
        ...entry,
        name: trimmedName,
        graph: nextGraph,
      };
    }),
  );
}

export function updateStoredLocalWorkflowMetadata(
  workflowId: string,
  params: { summary: string; notes: string },
): boolean {
  const current = readStoredLocalWorkflows();
  if (!current.some((entry) => entry.id === workflowId)) return false;
  return writeStoredLocalWorkflows(
    current.map((entry) =>
      entry.id === workflowId
        ? {
            ...entry,
            summary: params.summary.trim(),
            notes: params.notes.trim(),
          }
        : entry,
    ),
  );
}

export function duplicateStoredLocalWorkflow(workflowId: string): StoredLocalWorkflow | null {
  const current = findStoredLocalWorkflow(workflowId);
  if (!current) return null;
  const baseName = `${current.name} Variant`;
  const nextId = buildLocalWorkflowId(baseName);
  const nextGraph = cloneWorkflowGraph(current.graph);
  nextGraph.id = nextId;
  nextGraph.name = baseName;
  nextGraph.version = `${KYUUBIKI_PRODUCT_VERSION_LABEL} local`;
  const nextRecord: StoredLocalWorkflow = {
    id: nextId,
    sourceWorkflowId: current.sourceWorkflowId,
    sourceWorkflowName: current.sourceWorkflowName,
    name: baseName,
    summary: `Local workflow variant duplicated from ${current.name}.`,
    notes: current.notes,
    version: "local",
    promotedAt: new Date().toISOString(),
    variantOfWorkflowId: current.id,
    variantOfWorkflowName: current.name,
    graph: nextGraph,
    tags: current.tags,
    importedFromPackageId: current.importedFromPackageId,
    importedFromPackageVersion: current.importedFromPackageVersion,
  };
  const next = [nextRecord, ...readStoredLocalWorkflows()].slice(
    0,
    WORKBENCH_LOCAL_WORKFLOW_LIMIT,
  );
  return writeStoredLocalWorkflows(next) ? nextRecord : null;
}

export function findStoredLocalWorkflow(workflowId: string): StoredLocalWorkflow | null {
  return readStoredLocalWorkflows().find((entry) => entry.id === workflowId) ?? null;
}

type LocalChange = (entries: WorkflowCatalogEntry[]) => void;
const localChanges = new Set<LocalChange>();

export function subscribeLocalWorkflowChanges(listener: LocalChange) {
  localChanges.add(listener);
  return () => { localChanges.delete(listener); };
}

// Bulk updates must not run best-effort migration or discard unrelated records.
export function readLocalWorkflowBatch() {
  const raw = window.localStorage.getItem(WORKBENCH_LOCAL_WORKFLOWS_KEY);
  const values: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(values)) throw Error("storage");
  const entries = values.map(asStoredLocalWorkflow);
  if (entries.some((entry) => !entry) || new Set(entries.map((entry) => entry?.id)).size !== entries.length)
    throw Error("storage");
  return { raw, values, entries: entries as StoredLocalWorkflow[] };
}

export function replaceLocalWorkflowGraphs(expected: string | null, graphs: Map<string, WorkflowGraphDefinition>) {
  const { raw, entries, values } = readLocalWorkflowBatch();
  if (raw !== expected || !graphs.size) throw Error("outdated");
  const changed: StoredLocalWorkflow[] = [];
  const next = entries.map((entry, i) => {
    const graph = graphs.get(entry.id);
    if (!graph) return values[i];
    if (graph.id !== entry.id || !asWorkflowGraphDefinition(graph)) throw Error("invalid");
    changed.push({ ...entry, graph });
    return { ...values[i], graph };
  });
  if (changed.length !== graphs.size) throw Error("outdated");
  const catalog = buildStoredLocalWorkflowCatalogEntries(changed);
  const encoded = JSON.stringify(next);
  if (window.localStorage.getItem(WORKBENCH_LOCAL_WORKFLOWS_KEY) !== raw) throw Error("outdated");
  window.localStorage.setItem(WORKBENCH_LOCAL_WORKFLOWS_KEY, encoded);
  localChanges.forEach((notify) => notify(catalog));
}

export function buildStoredLocalWorkflowCatalogEntries(records = listStoredLocalWorkflows()): WorkflowCatalogEntry[] {
  return records.map((entry) => {
    const contractHealth = summarizeWorkflowInputArtifactContractHealth({
      entryInputs: entry.graph.entry_inputs ?? [],
      inputArtifactTexts: entry.inputArtifactTexts,
    });
    const searchIndex = buildWorkflowPackageSearchIndex({
      graph: entry.graph,
      tags: [...(entry.tags ?? []), ...contractHealth.tags],
    });

    return {
      id: entry.id,
      name: entry.name,
      version: entry.version,
      summary: entry.summary,
      domains: searchIndex.domains,
      capability_tags: searchIndex.capability_tags,
      graph: cloneWorkflowGraph(entry.graph),
      entry_inputs: entry.graph.entry_inputs ?? [],
      output_artifacts: entry.graph.output_artifacts ?? [],
      local: {
        storage_id: entry.id,
        source_workflow_id: entry.sourceWorkflowId,
        source_workflow_name: entry.sourceWorkflowName,
        input_artifact_texts: entry.inputArtifactTexts,
        promoted_at: entry.promotedAt,
        variant_of_workflow_id: entry.variantOfWorkflowId,
        variant_of_workflow_name: entry.variantOfWorkflowName,
        notes: entry.notes,
        tags: [...(entry.tags ?? []), ...contractHealth.tags],
        imported_from_package_id: entry.importedFromPackageId,
        imported_from_package_version: entry.importedFromPackageVersion,
      },
    };
  });
}
