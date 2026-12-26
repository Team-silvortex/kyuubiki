"use client";

import type { WorkflowCatalogEntry, WorkflowGraphDefinition } from "@/lib/api";
import { asWorkflowGraphDefinition } from "@/components/workbench/workflow/workbench-workflow-builder-import";
import { asWorkflowDraftBundle } from "@/components/workbench/workflow/workbench-workflow-draft-bundle";
import {
  asWorkflowPackage,
  buildWorkflowPackage,
  type WorkflowPackage,
} from "@/components/workbench/workflow/workbench-workflow-package";
import type { WorkflowTemplateChainPreferenceSnapshot } from "@/components/workbench/workflow/workbench-workflow-template-chain-storage";
import {
  builtInWorkflowSampleInputArtifacts,
  builtInWorkflowSampleInputSemanticTypes,
} from "@/components/workbench/workflow/workbench-workflow-sample-inputs";
import { collectWorkflowInputArtifactContractWarnings } from "@/components/workbench/workflow/workbench-workflow-fem-validation";
import { validateImportedWorkflowPackage, type WorkflowPackageImportDiagnostic } from "./workbench-workflow-package-import-validation";
import { boundaryArtifacts } from "./workbench-workflow-boundary";

export type { WorkflowPackageImportDiagnostic };

function resolveExportInputArtifactTexts(params: {
  workflow: WorkflowCatalogEntry;
  inputArtifactTexts?: Record<string, string>;
}) {
  if (params.inputArtifactTexts !== undefined) {
    return params.inputArtifactTexts;
  }

  const sampleInputs =
    builtInWorkflowSampleInputArtifacts(params.workflow.id) ??
    builtInWorkflowSampleInputArtifacts(params.workflow.graph?.id ?? "");
  if (!sampleInputs) return params.inputArtifactTexts;

  return Object.fromEntries(
    Object.entries(sampleInputs).map(([key, value]) => [key, JSON.stringify(value, null, 2)]),
  );
}

function resolveExportInputArtifactSemanticTypes(params: {
  workflow: WorkflowCatalogEntry;
}) {
  return (
    builtInWorkflowSampleInputSemanticTypes(params.workflow.id) ??
    builtInWorkflowSampleInputSemanticTypes(params.workflow.graph?.id ?? "") ??
    undefined
  );
}

export type ImportedWorkflowPayload = {
  diagnostics?: WorkflowPackageImportDiagnostic[];
  error?: string;
  graph: WorkflowGraphDefinition;
  importedPackage: WorkflowPackage | null;
  inputArtifactTexts?: Record<string, string>;
  templateChainPreferences?: WorkflowTemplateChainPreferenceSnapshot;
};

export function buildExportedWorkflowPackage(params: {
  workflow: WorkflowCatalogEntry;
  graph: WorkflowGraphDefinition;
  inputArtifactTexts?: Record<string, string>;
  templateChainPreferences?: WorkflowTemplateChainPreferenceSnapshot;
}) {
  const { graph, workflow } = params;
  const related = workflow.id === graph.id || workflow.graph?.id === graph.id;
  const texts = related ? resolveExportInputArtifactTexts(params) : params.inputArtifactTexts;
  // An intentionally empty input boundary is a reusable template, not a
  // broken dataset. Preserve {} so re-import cannot seed it with samples.
  const template = !Object.values(texts ?? {}).some(value => value.trim().length > 0);
  const inputArtifactTexts = template ? {} : texts;
  const entryInputs = related && !graph.entry_inputs && !graph.entry_nodes
    ? workflow.entry_inputs : boundaryArtifacts(graph, "input");
  return buildWorkflowPackage({
    ...params,
    inputArtifactTexts,
    inputArtifactSemanticTypes: related ? resolveExportInputArtifactSemanticTypes(params) : undefined,
    inputArtifactContractWarnings: template ? undefined :
      collectWorkflowInputArtifactContractWarnings({ entryInputs, inputArtifactTexts }),
  });
}

export function buildPromotedWorkflowParams(params: {
  workflow: WorkflowCatalogEntry;
  graph: WorkflowGraphDefinition;
  inputArtifactTexts?: Record<string, string>;
  importedPackage: WorkflowPackage | null;
}) {
  const { workflow, importedPackage } = params;

  return {
    sourceWorkflowId:
      importedPackage?.workflow.source_workflow_id ??
      workflow.local?.source_workflow_id ??
      workflow.id,
    workflowName: workflow.name,
    graph: params.graph,
    inputArtifactTexts: params.inputArtifactTexts,
    sourceWorkflowName:
      importedPackage?.workflow.source_workflow_name ??
      workflow.local?.source_workflow_name,
    summary: importedPackage?.summary,
    notes: importedPackage?.workflow.notes,
    tags: importedPackage?.tags,
    importedFromPackageId: importedPackage?.package_id,
    importedFromPackageVersion: importedPackage?.package_version,
    variantOfWorkflowId: importedPackage?.workflow.variant_of_workflow_id,
    variantOfWorkflowName: importedPackage?.workflow.variant_of_workflow_name,
  };
}

export function subgraphLibrary(json: unknown): WorkflowGraphDefinition | null {
  const pkg = asWorkflowPackage(json);
  if (!pkg?.workflow.editor_subgraphs?.length) return null;
  if (validateImportedWorkflowPackage(pkg, pkg.workflow.graph, "subgraph").length) return null;
  return { ...pkg.workflow.graph, editor_subgraphs: pkg.workflow.editor_subgraphs };
}

export function parseImportedWorkflowPayload(json: unknown): ImportedWorkflowPayload | null {
  const importedPackage = asWorkflowPackage(json);
  const bundle = asWorkflowDraftBundle(json);
  if (!importedPackage && json && typeof json === "object" && "format" in json &&
      json.format === "kyuubiki.workflow-package") return null;
  const packaged = importedPackage?.workflow;
  const graph = packaged ? {
    ...packaged.graph,
    ...(packaged.editor_subgraphs && { editor_subgraphs: packaged.editor_subgraphs }),
    ...(packaged.editor_results && { editor_results: packaged.editor_results }),
  } : bundle?.graph ?? asWorkflowGraphDefinition(json);

  if (!graph) return null;
  if (importedPackage) {
    const diagnostics = validateImportedWorkflowPackage(importedPackage, graph);
    if (diagnostics.length > 0) {
      return {
        diagnostics,
        error: diagnostics[0]?.message,
        graph,
        importedPackage,
        inputArtifactTexts:
          importedPackage.workflow.input_artifact_texts ?? bundle?.input_artifact_texts,
        templateChainPreferences:
          importedPackage.workflow.template_chain_preferences ??
          bundle?.template_chain_preferences,
      };
    }
  }

  return {
    diagnostics: [],
    graph,
    importedPackage,
    inputArtifactTexts:
      importedPackage?.workflow.input_artifact_texts ?? bundle?.input_artifact_texts,
    templateChainPreferences:
      importedPackage?.workflow.template_chain_preferences ??
      bundle?.template_chain_preferences,
  };
}
