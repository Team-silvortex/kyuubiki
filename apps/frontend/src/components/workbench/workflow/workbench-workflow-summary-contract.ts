"use client";

import type {
  WorkflowGraphArtifactEnvelope,
  WorkflowGraphArtifactValue,
  WorkflowGraphJobResult,
  WorkflowSummaryArtifactFieldValue,
  WorkflowSummaryArtifactPayload,
} from "@/lib/api";
import { WORKFLOW_SUMMARY_ARTIFACT_CONTRACT } from "@/lib/workbench/workflow-summary-contract";
import { listWorkflowDiagnosticsReports } from "@/components/workbench/workflow/workbench-workflow-diagnostics-report-contract";
import { summarizeWorkflowDiagnosticsReport } from "@/components/workbench/workflow/workbench-workflow-diagnostics-presentation";

export type WorkflowResolvedSummaryArtifact = {
  artifactKey: string;
  artifactType: string;
  nodeId?: string;
  portId?: string;
  payload: WorkflowSummaryArtifactPayload;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFieldValue(value: unknown): value is WorkflowSummaryArtifactFieldValue {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "boolean"
  );
}

function normalizeFieldMap(value: unknown): Record<string, WorkflowSummaryArtifactFieldValue> | null {
  if (!isRecord(value) || !Object.keys(value).length || !Object.values(value).every(isFieldValue)) return null;
  return value as Record<string, WorkflowSummaryArtifactFieldValue>;
}

const version = `${WORKFLOW_SUMMARY_ARTIFACT_CONTRACT.schema}@${WORKFLOW_SUMMARY_ARTIFACT_CONTRACT.version}`;

function normalizeSummaryPayload(value: unknown): WorkflowSummaryArtifactPayload | null {
  if (!isRecord(value) || value.contract_version !== version) return null;
  const fields = normalizeFieldMap(value.fields);
  if (!fields) return null;
  return {
    contract_version: version,
    summary_kind:
      typeof value.summary_kind === "string" ? value.summary_kind : undefined,
    source_operator_id:
      typeof value.source_operator_id === "string" ? value.source_operator_id : undefined,
    source_artifact_type:
      typeof value.source_artifact_type === "string" ? value.source_artifact_type : undefined,
    field_namespace:
      typeof value.field_namespace === "string" ? value.field_namespace : undefined,
    fields,
    metadata: normalizeFieldMap(value.metadata) ?? undefined,
  };
}

function parseJsonString(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function normalizeEnvelope(value: WorkflowGraphArtifactValue) {
  return isRecord(value) ? (value as WorkflowGraphArtifactEnvelope) : null;
}

export function resolveWorkflowSummaryArtifact(
  artifactKey: string,
  artifact: WorkflowGraphArtifactValue,
): WorkflowResolvedSummaryArtifact | null {
  const directPayload = normalizeSummaryPayload(artifact);
  if (directPayload) {
    return {
      artifactKey,
      artifactType: "artifact/result_summary",
      payload: directPayload,
    };
  }
  const envelope = normalizeEnvelope(artifact);
  if (!envelope) return null;
  const payload =
    normalizeSummaryPayload(envelope.payload) ??
    normalizeSummaryPayload(envelope.content) ??
    (typeof envelope.content === "string"
      ? normalizeSummaryPayload(parseJsonString(envelope.content))
      : null);
  if (!payload) return null;
  return {
    artifactKey,
    artifactType: envelope.artifact_type ?? "artifact/result_summary",
    nodeId: envelope.node_id,
    portId: envelope.port_id,
    payload,
  };
}

export function listWorkflowSummaryArtifacts(result?: WorkflowGraphJobResult | null) {
  if (!result) return [] as WorkflowResolvedSummaryArtifact[];
  return Object.entries(result.artifacts ?? {})
    .map(([artifactKey, artifact]) => resolveWorkflowSummaryArtifact(artifactKey, artifact))
    .filter((entry): entry is WorkflowResolvedSummaryArtifact => Boolean(entry));
}

export function summarizeWorkflowResultArtifacts(result: WorkflowGraphJobResult): string | null {
  const diagnosticsReport = listWorkflowDiagnosticsReports(result)[0];
  const diagnosticsPreview = summarizeWorkflowDiagnosticsReport(diagnosticsReport);
  if (diagnosticsPreview) return diagnosticsPreview;
  const summary = listWorkflowSummaryArtifacts(result)[0];
  if (summary) return previewFields(summary.payload.fields);

  // The engine's export.summary_json node is user-named. Its file descriptor,
  // not a hard-coded output key, identifies an untyped JSON preview.
  for (const artifact of Object.values(result.artifacts ?? {})) {
    if (!isRecord(artifact)) continue;
    const file = artifact.artifact_type === "export/json" ? artifact.payload ?? artifact : artifact;
    if (!isRecord(file) || file.format !== "json" || file.content_type !== "application/json" ||
        typeof file.content !== "string") continue;
    const parsed = parseJsonString(file.content);
    if (!isRecord(parsed)) continue;
    const fields = "contract_version" in parsed ? normalizeSummaryPayload(parsed)?.fields : normalizeFieldMap(parsed);
    if (fields) return previewFields(fields);
  }
  return null;
}

function previewFields(fields: WorkflowSummaryArtifactPayload["fields"]) {
  return Object.entries(fields).slice(0, 3)
    .map(([key, value]) => `${key}=${typeof value === "number" ? value.toExponential(3) : String(value)}`)
    .join(", ");
}
