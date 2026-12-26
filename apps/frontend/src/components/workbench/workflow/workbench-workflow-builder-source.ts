"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { WorkflowGraphDefinition } from "@/lib/api/workflow-types";
import type { WorkflowSession } from "./workspace";
import type { WorkflowPackage } from "./workbench-workflow-package";
import type { WorkflowPackageImportDiagnostic } from "./workbench-workflow-package-adapter";
import type { RunSource } from "./run-panel/model";
import type { WorkflowCatalogEntry, WorkflowOperatorDescriptor } from "@/lib/api/workflow-types";
import { boundaryArtifacts } from "./workbench-workflow-boundary";
import { normalizeImportedWorkflowGraph } from "./workbench-workflow-builder-import";
import { cloneWorkflowGraph } from "./workbench-workflow-builder-utils";
import { buildWorkflowInputArtifactTexts } from "./workbench-workflow-input-artifacts";
import { builtInWorkflowSampleInputArtifacts } from "./workbench-workflow-sample-inputs";

// Only a newly opened source needs normalization. Returning to the same
// working copy must not replace imported data with catalog examples.
function catalogDraft(workflow: WorkflowCatalogEntry | null, operators: WorkflowOperatorDescriptor[] = []) {
  const graph = normalizeImportedWorkflowGraph(cloneWorkflowGraph(workflow?.graph ?? null), operators).graph;
  if (graph) {
    if (workflow?.entry_inputs?.length) graph.entry_inputs = [...workflow.entry_inputs];
    if (workflow?.output_artifacts?.length) graph.output_artifacts = [...workflow.output_artifacts];
  }
  const texts = workflow ? workflow.local?.input_artifact_texts ?? buildWorkflowInputArtifactTexts(
    graph ? boundaryArtifacts(graph, "input") : [],
    builtInWorkflowSampleInputArtifacts(workflow.local?.source_workflow_id ?? workflow.id),
  ) : {};
  return { graph, texts };
}

type DraftVisit = Pick<ReturnType<WorkflowSession["openDraft"]>, "current" | "save">;

export function useWorkflowBuilderDraft() {
  const [draftGraph, setDraftGraph] = useState<WorkflowGraphDefinition | null>(null);
  const [draftInputTexts, setDraftInputTexts] = useState<Record<string, string>>({});
  const [importedPackage, setImportedPackage] = useState<WorkflowPackage | null>(null);
  const [importDiagnostics, setImportDiagnostics] = useState<WorkflowPackageImportDiagnostic[]>([]);
  const [selectedDatasetValueId, setSelectedDatasetValueId] = useState<string | null>(null);
  const [visit, setVisit] = useState<DraftVisit>();
  const reading = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    if (draftGraph) visit?.save({ graph: draftGraph, texts: draftInputTexts, importedPackage,
      diagnostics: importDiagnostics });
    return () => { reading.current = null; };
  }, [draftGraph, draftInputTexts, importedPackage, importDiagnostics, visit]);

  function open(workflow: WorkflowCatalogEntry | null, operators?: WorkflowOperatorDescriptor[],
    openDraft?: WorkflowSession["openDraft"]) {
    const fromCatalog = () => catalogDraft(workflow, operators);
    const slot = workflow && openDraft?.(workflow, fromCatalog);
    const previous = slot?.initial;
    const { graph, texts } = previous ?? fromCatalog();
    setVisit(slot ? { current: slot.current, save: slot.save } : undefined);
    setDraftGraph(graph);
    setDraftInputTexts(texts);
    setSelectedDatasetValueId(graph?.dataset_contract?.values?.[0]?.id ?? null);
    setImportDiagnostics(previous?.diagnostics ?? []);
    setImportedPackage(previous?.importedPackage ?? null);
  }

  function applyPanel(panel: RunSource) {
    setDraftGraph(panel.graph);
    setDraftInputTexts(panel.texts);
    if (panel.origin === "catalog") {
      setImportedPackage(null);
      setImportDiagnostics([]);
      setSelectedDatasetValueId(panel.graph.dataset_contract?.values?.[0]?.id ?? null);
    }
  }

  // Both imports mutate the same graph. A later choice, any committed edit
  // or leaving this visit supersedes even a file still being read.
  function beginFileRead() {
    const request = Symbol();
    reading.current = request;
    return () => reading.current === request && (!visit || visit.current());
  }

  return {
    open, applyPanel, beginFileRead,
    draftGraph, setDraftGraph, draftInputTexts, setDraftInputTexts,
    importedPackage, setImportedPackage, importDiagnostics, setImportDiagnostics,
    selectedDatasetValueId, setSelectedDatasetValueId,
  };
}
