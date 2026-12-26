import type { WorkflowCatalogEntry, WorkflowGraphDefinition as Graph, WorkflowGraphJobResult as Result } from "@/lib/api/workflow-types";
import type { WorkflowRunRecord } from "../workbench-workflow-types";
import { isWorkflowJobStatusContractValid, resolveWorkflowRunPollDisposition } from "@/lib/api/job-status";
import { inspectWorkflowResult, trialInputs, validInput } from "@/lib/workbench/workflow-regression";
export { runInputs } from "./inputs";
import { validSubgraphs } from "../subgraph/model";
import { validResultPanel } from "@/lib/workbench/workflow-result-panel";

export type RunSource = {
  workflow: WorkflowCatalogEntry;
  graph: Graph;
  texts: Record<string, string>;
  origin: "catalog" | "draft";
  sample?: boolean;
};

export function publicGroups(graph: Graph) {
  const groups = graph.editor_subgraphs ?? [];
  const nested = new Set(groups.flatMap(group => group.members));
  return groups.filter(group => !nested.has(group.id) && group.parameters.length);
}

export function canPresent(graph: Graph | undefined): graph is Graph {
  return !!graph && !!(graph.editor_results || graph.editor_subgraphs?.length) &&
    validSubgraphs(graph) && validResultPanel(graph, graph.editor_results) &&
    (!!graph.editor_results || publicGroups(graph).length > 0);
}

export type Row = { key: string; value: string; number?: number; vector?: number[] };
type Comparison = { left: string; right: string; rows: { name: string; left: Row; right: Row }[] };
type Section = { name: string; fields: Row[]; more: boolean; pair?: Comparison };
export type ConfirmedOutput = Section & { payload: unknown };
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// A replacement file must supply the whole input boundary. Do not merge
// partially supplied research data with sample or previously loaded values.
export function replacementInputs(graph: Graph, data: unknown) {
  const ids = trialInputs(graph);
  if (!record(data) || !ids.length || Object.keys(data).length !== ids.length ||
      !ids.every(id => Object.hasOwn(data, id) && validInput(data[id]))) return null;
  return Object.fromEntries(ids.map(id => [id, JSON.stringify(data[id])]));
}

// Bound the preview independently of mesh size. Preserve native values and
// keys rather than inferring units from spelling or walking an entire field.
export function summarizeFields(name: string, payload: unknown, limit = 64): Section {
  const fields: Row[] = [];
  let more = false;
  const nested: { value: Record<string, unknown>; key: string; depth: number }[] = [];
  function visit(value: unknown, key: string, depth: number) {
    if (fields.length >= limit) { more = true; return; }
    if (Array.isArray(value)) {
      const vector = value.length > 0 && value.length <= 6 && value.every(Number.isFinite) ? value : undefined;
      fields.push({ key, value: vector ? JSON.stringify(vector) : "[" + value.length + "]", vector });
    } else if (record(value)) {
      if (depth >= 3) { fields.push({ key, value: "{…}" }); return; }
      nested.push({ value, key, depth });
    } else if (value != null && (typeof value !== "number" || Number.isFinite(value))) {
      const text = String(value);
      fields.push({ key: key || name, value: text.length > 128 ? text.slice(0, 127) + "…" : text,
        ...(typeof value === "number" && depth === 1 ? { number: value } : {}) });
    }
  }
  visit(payload, "", 0);
  // Breadth first: embedded metadata cannot consume the whole preview
  // before top-level measurements. Empty and null fields also cost work.
  let remaining = limit * 4;
  for (const { value, key, depth } of nested) {
    for (const child in value) {
      if (!Object.hasOwn(value, child)) continue;
      if (remaining-- === 0 || fields.length >= limit) { more = true; break; }
      visit(value[child], key ? key + "." + child : child, depth + 1);
    }
    if (more) break;
  }
  return { name, fields, more };
}

// Use the author's namespaces, not substrings guessed from the returned keys.
// Never align arrays, nested inputs or ambiguous prefixes as comparable scalars.
function pairFields(section: Section, nodes: Graph["nodes"]) {
  const candidates = new Map<string, Comparison>();
  const byKey = new Map(section.fields.filter(row => row.number !== undefined).map(row => [row.key, row]));
  for (const node of nodes) {
    const { left_prefix: a = "left", right_prefix: b = "right" } = node.config ?? {};
    if (typeof a !== "string" || typeof b !== "string") continue;
    const left = a.trim() || "summary", right = b.trim() || "summary";
    const id = JSON.stringify([left, right]);
    if (candidates.has(id) || left === right || left.startsWith(right + "_") || right.startsWith(left + "_")) continue;
    const rows: Comparison["rows"] = [];
    for (const row of byKey.values()) {
      if (!row.key.startsWith(left + "_")) continue;
      const name = row.key.slice(left.length + 1);
      const match = byKey.get(right + "_" + name);
      if (name && match) rows.push({ name, left: row, right: match });
    }
    if (rows.length) candidates.set(id, { left, right, rows });
    if (candidates.size > 1) return;
  }
  if (candidates.size !== 1) return;
  const [pair] = candidates.values();
  const compared = new Set(pair.rows.flatMap(row => [row.left, row.right]));
  section.pair = pair;
  section.fields = section.fields.filter(row => !compared.has(row));
}

function outputs(graph: Graph, result: Result) {
  if (result.workflow_id !== graph.id || !Array.isArray(result.completed_nodes) ||
      !Array.isArray(result.skipped_nodes ?? []) || !record(result.artifacts) ||
      !Array.isArray(result.branch_decisions ?? []) || result.branch_decisions?.some(d => !record(d)) ||
      inspectWorkflowResult(graph, result).errors.length) return null;
  const complete = new Set(result.completed_nodes), skipped = new Set(result.skipped_nodes);
  const pairs = graph.nodes.filter(n => n.kind === "transform" && n.operator_id === "transform.merge_summary_pair" && complete.has(n.id));
  const sections: ConfirmedOutput[] = [];
  for (const node of graph.nodes) {
    if (node.kind !== "output") continue;
    if (complete.has(node.id) === skipped.has(node.id)) return null;
    for (const port of node.inputs ?? []) {
      const id = node.id + "." + port.id;
      const present = Object.hasOwn(result.artifacts, id);
      if (skipped.has(node.id)) {
        if (present) return null;
        continue;
      }
      if (!present) return null;
      const value = result.artifacts[id];
      if (record(value) && (value.artifact_key !== undefined && value.artifact_key !== id ||
          value.node_id !== undefined && value.node_id !== node.id ||
          value.port_id !== undefined && value.port_id !== port.id ||
          value.artifact_type !== undefined && value.artifact_type !== port.artifact_type)) return null;
      const payload = record(value) && Object.hasOwn(value, "payload") ? value.payload : value;
      const section = summarizeFields(id, payload);
      if (!section.fields.length) return null;
      if (pairs.length) pairFields(section, pairs);
      // Direct scalar quantities and short vectors should precede mesh counts
      // and embedded input metadata, regardless of the server's JSON ordering.
      const rank = (row: Row) => row.number !== undefined ? 0 : row.vector ? 1 : 2;
      section.fields.sort((a, b) => rank(a) - rank(b));
      // The designer can address precise values outside the bounded text preview.
      // Keep only a reference, scoped to this verified job and its active branch.
      sections.push({ ...section, payload });
    }
  }
  return sections.length ? sections : null;
}

export type PanelAttempt = { id?: string; settled: boolean; graph: Graph };
export type PanelOutcome = {
  phase: "pending" | "failed" | "unconfirmed" | "completed";
  sections?: ConfirmedOutput[];
  run?: WorkflowRunRecord;
};

export function panelOutcome(attempt: PanelAttempt, runs: WorkflowRunRecord[]): PanelOutcome {
  const { graph, id, settled } = attempt;
  const run = id && runs.find(item => item.jobId === id);
  if (!run) return { phase: settled ? "unconfirmed" : "pending" };
  if (run.workflowId !== graph.id || run.pollingState === "detached" ||
      !isWorkflowJobStatusContractValid({ status: run.status, progress: run.progress, statusDetail: run.statusDetail }))
    return { phase: "unconfirmed" };
  const state = resolveWorkflowRunPollDisposition(run.status, run.statusDetail, !!run.result);
  if (state === "failure") return { phase: "failed", run };
  if (state === "continue" && !settled) return { phase: "pending", run };
  if (state === "completed" && run.result) {
    const sections = outputs(graph, run.result);
    if (sections) return { phase: "completed", sections, run };
  }
  return { phase: "unconfirmed" };
}
