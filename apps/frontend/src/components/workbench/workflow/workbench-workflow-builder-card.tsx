"use client";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useWorkflowBuilderDraft } from "./workbench-workflow-builder-source";
import { executionGraph } from "@/lib/workbench/workflow-executable";
import { subgraphLabels } from "./subgraph/copy";
import { validSubgraphs } from "./subgraph/model";
import { canPresent } from "./run-panel/model";
import { ResultEditorButton } from "./run-panel/results/editor-button";
import { withResultPanel } from "@/lib/workbench/workflow-result-panel";
import { boundaryArtifacts } from "./workbench-workflow-boundary";
import type { WorkbenchAlertItem } from "@/components/workbench/workbench-alert-strip";
import { dismissWorkbenchNotice, type WorkbenchNoticeItem } from "@/components/workbench/workbench-notice-state";
import type { WorkflowCatalogEntryArtifact, WorkflowDatasetAxis, WorkflowDatasetValueInfo, WorkflowGraphDefinition } from "@/lib/api";
import { asWorkflowDatasetContract, countWorkflowBridgeNormalizationAdjustments, mergeDatasetContractIntoGraph, normalizeImportedWorkflowGraph, readJsonFile } from "@/components/workbench/workflow/workbench-workflow-builder-import";
import { listStoredWorkflowDrafts, removeStoredWorkflowDraft, saveStoredWorkflowDraft, type StoredWorkflowDraft } from "@/components/workbench/workflow/workbench-workflow-draft-storage";
import { duplicateStoredLocalWorkflow, removeStoredLocalWorkflow, renameStoredLocalWorkflow, saveStoredLocalWorkflow, updateStoredLocalWorkflowMetadata } from "@/components/workbench/workflow/workbench-workflow-local-storage";
import { buildExportedWorkflowPackage, buildPromotedWorkflowParams, parseImportedWorkflowPayload, type WorkflowPackageImportDiagnostic } from "@/components/workbench/workflow/workbench-workflow-package-adapter";
import { WorkbenchWorkflowDraftCard } from "@/components/workbench/workflow/workbench-workflow-draft-card"; import { WorkbenchWorkflowBuilderToolbar } from "@/components/workbench/workflow/workbench-workflow-builder-toolbar";
import { buildWorkflowInputArtifactTexts, parseWorkflowInputArtifactTexts } from "@/components/workbench/workflow/workbench-workflow-input-artifacts";
import { WorkbenchWorkflowInputArtifactsCard } from "@/components/workbench/workflow/workbench-workflow-input-artifacts-card";
import { buildDraftArtifact, buildDraftDatasetValue, cloneWorkflowGraph, downloadJsonArtifact, ensureDatasetContract, slugifyWorkflowAssetName } from "@/components/workbench/workflow/workbench-workflow-builder-utils";
import { createWorkflowTopologyActions } from "@/components/workbench/workflow/workbench-workflow-topology-actions";
import { applyAllWorkflowValidationFixes, applyWorkflowValidationFix, validateWorkflowGraphDefinition } from "@/components/workbench/workflow/workbench-workflow-builder-validation";
import { buildWorkflowValidationHighlightPlan } from "@/components/workbench/workflow/workbench-workflow-validation-highlights"; import { buildWorkflowValidationFixSummary, type WorkflowValidationFixSummaryEntry } from "@/components/workbench/workflow/workbench-workflow-validation-summary";
import { useWorkflowBuilderFocus } from "@/components/workbench/workflow/workbench-workflow-builder-focus";
import { WorkbenchWorkflowFocusStrip } from "@/components/workbench/workflow/workbench-workflow-focus-strip";
import { useWorkflowPolicyFeedback } from "@/components/workbench/workflow/workbench-workflow-policy-feedback";
import { listStoredWorkflowSnapshots, loadStoredWorkflowSnapshot, removeStoredWorkflowSnapshot, removeStoredWorkflowSnapshotsByWorkflowId, removeStoredWorkflowSummaryOnlySnapshots, saveStoredWorkflowSnapshot, type StoredWorkflowSnapshotSummary } from "@/components/workbench/workflow/workbench-workflow-snapshot-storage";
import { describeWorkflowNodeTemplateSyncImpact, getWorkflowNodeTemplateSyncImpact, listAutoReconnectEdgeIds } from "@/components/workbench/workflow/workbench-workflow-template-impact";
import { WorkbenchWorkflowControlFlowPlaneCard } from "@/components/workbench/workflow/workbench-workflow-control-flow-plane-card";
import { buildWorkflowIntegrityReport, type WorkflowIntegrityIssue } from "@/components/workbench/workflow/workbench-workflow-integrity";
import { WorkbenchWorkflowPackageManifestCard } from "@/components/workbench/workflow/workbench-workflow-package-manifest-card";
import { buildWorkflowPackageInstallReport, scanWorkflowPackageResiduals } from "@/components/workbench/workflow/workbench-workflow-package-install-report";
import { builtInWorkflowSampleInputArtifacts } from "@/components/workbench/workflow/workbench-workflow-sample-inputs"; import { WorkbenchWorkflowTopologyCard } from "@/components/workbench/workflow/workbench-workflow-topology-card";
import { readWorkflowTemplateChainPreferences, writeWorkflowTemplateChainPreferences } from "@/components/workbench/workflow/workbench-workflow-template-chain-storage"; import { locateWorkflowPackageImportDiagnostic } from "@/components/workbench/workflow/workbench-workflow-package-import-diagnostic-locate";
import { buildControlFlowEdgeAuditPayload, buildControlFlowNodeAddAuditPayload, buildControlFlowPlaneInsertAuditPayload } from "@/components/workbench/workflow/workbench-workflow-control-flow-audit"; import { buildWorkflowAuditContextFromImportDiagnostic, buildWorkflowAuditContextFromValidationIssue, type WorkflowAuditNavigationTarget } from "@/components/workbench/workflow/workbench-workflow-audit-targets";
import { buildImportedWorkflowContractHealthMessage, buildWorkflowDraftContractWarningMessage, countWorkflowContractWarnings } from "@/components/workbench/workflow/workbench-workflow-contract-health"; import { collectWorkflowInputArtifactContractWarnings } from "@/components/workbench/workflow/workbench-workflow-fem-validation"; import { appendWorkflowActivityLogEntry, buildWorkflowActivityCountSummary } from "@/lib/workbench/workflow-activity-log";
import { clearWorkflowBuilderAlert, clearWorkflowBuilderNotice, flashWorkflowBuilderFixReceiptHighlights, flashWorkflowBuilderHighlightedEdges, locateWorkflowBridgeRuntimeIssue, locateWorkflowBuilderIssue, pushWorkflowBuilderAlert, replayWorkflowBuilderAuditEntry, resetWorkflowBuilderFocus, showWorkflowBuilderNotice, type WorkflowBuilderLocateTarget } from "@/components/workbench/workflow/workbench-workflow-builder-helpers";
import { EMPTY_PROTOCOL_AGENTS, type WorkbenchWorkflowBuilderCardProps } from "@/components/workbench/workflow/workbench-workflow-builder-card-types";
import { useWorkflowBuilderDeferredPanels } from "@/components/workbench/workflow/workbench-workflow-builder-deferred-panels";
import { WorkbenchWorkflowBuilderDeferredPanelStack } from "@/components/workbench/workflow/workbench-workflow-builder-deferred-panel-stack"; const EMPTY_LIST: never[] = [];
const SubgraphEditor = lazy(() => import("./subgraph/editor"));
const WorkflowStudySession = lazy(() => import("../workbench-study-session"));
type WorkflowBuilderStage = "topology" | "control" | "contracts" | "validation";
type WorkflowContractView = "inputs" | "dataset" | "entry" | "output" | "storage";
export function WorkbenchWorkflowBuilderCard({
  labels,
  selectedWorkflow, catalog,
  operatorDescriptors,
  currentStudyKind,
  currentHeatPlaneModel,
  currentPlaneModel,
  recentRunStatus,
  latestRun,
  protocolAgents = EMPTY_PROTOCOL_AGENTS,
  frontendRuntimeMode,
  onRefreshWorkflowCatalog,
  onRunWorkflowCatalog,
  onRunWorkflowDraft, onConfigureDraft, panelDraft, openDraft,
  setSystemAlerts,
  traceFocusNodeId,
  traceFocusToken,
  traceFocusBranchNodeId,
  traceFocusBranchOutputId,
  traceFocusBranchToken,
  traceFocusDatasetNodeId,
  traceFocusDatasetPortId, traceFocusDatasetToken, onLocateAuditTarget,
}: WorkbenchWorkflowBuilderCardProps) {
  const {
    open: openSource, applyPanel, beginFileRead, draftGraph, setDraftGraph, draftInputTexts, setDraftInputTexts,
    importedPackage, setImportedPackage, importDiagnostics, setImportDiagnostics,
    selectedDatasetValueId, setSelectedDatasetValueId,
  } = useWorkflowBuilderDraft();
  const [importNotice, setImportNotice] = useState<WorkbenchNoticeItem | null>(null);
  const [savedDrafts, setSavedDrafts] = useState<StoredWorkflowDraft[]>([]);
  const [savedSnapshots, setSavedSnapshots] = useState<StoredWorkflowSnapshotSummary[]>([]);
  const [recentFixSummary, setRecentFixSummary] = useState<WorkflowValidationFixSummaryEntry[]>([]);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null), [focusedEdgeId, setFocusedEdgeId] = useState<string | null>(null), [focusedArtifactKey, setFocusedArtifactKey] = useState<string | null>(null), [focusedDatasetValueId, setFocusedDatasetValueId] = useState<string | null>(null);
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<string[]>([]), [highlightedEdgeIds, setHighlightedEdgeIds] = useState<string[]>([]), [highlightedArtifactKeys, setHighlightedArtifactKeys] = useState<string[]>([]), [highlightedPortKeys, setHighlightedPortKeys] = useState<string[]>([]), [highlightDatasetEditor, setHighlightDatasetEditor] = useState(false);
  const graphInputRef = useRef<HTMLInputElement | null>(null), datasetInputRef = useRef<HTMLInputElement | null>(null), builderRootRef = useRef<HTMLElement | null>(null);
  const activeFocusTarget = useWorkflowBuilderFocus(builderRootRef);
  const { policyFeedback, setPolicyFeedback } = useWorkflowPolicyFeedback();
  const showDeferredPanels = useWorkflowBuilderDeferredPanels(selectedWorkflow?.id);
  const [builderStage, setBuilderStage] = useState<WorkflowBuilderStage>("topology");
  const [editingGraph, setEditingGraph] = useState<WorkflowGraphDefinition | null>(null);
  const editorOwner = useRef<{ id: string; session: typeof openDraft } | null>(null);
  const groupLabels = useMemo(() => subgraphLabels(labels.language, labels.subgraphCopy),
    [labels.language, labels.subgraphCopy]);
  const [contractView, setContractView] = useState<WorkflowContractView>("inputs");
  const [inputFocusRequest, setInputFocusRequest] = useState<string | null>(null);
  const [focusRequestToken, setFocusRequestToken] = useState(0);
  const clearBuilderAlert = (alertId: string) =>
    clearWorkflowBuilderAlert(setSystemAlerts, alertId);
  const pushBuilderAlert = (
    alertId: string,
    message: string,
    tone: WorkbenchAlertItem["tone"] = "error",
  ) => pushWorkflowBuilderAlert(setSystemAlerts, alertId, message, tone);
  const clearBuilderNotice = () => clearWorkflowBuilderNotice(setImportNotice);
  const showBuilderNotice = (
    id: string,
    message: string,
    tone: WorkbenchNoticeItem["tone"] = "info",
  ) => showWorkflowBuilderNotice(setImportNotice, id, message, tone);
  const confirmWorkflowStorageWrite = (succeeded: boolean) => {
    if (succeeded) {
      clearBuilderAlert("workflow-builder-storage-write-failed");
      return true;
    }
    pushBuilderAlert(
      "workflow-builder-storage-write-failed",
      labels.storageWriteFailedLabel,
      "warning",
    );
    clearBuilderNotice();
    return false;
  };
  const resetBuilderFocus = () =>
    resetWorkflowBuilderFocus({
      setFocusedNodeId,
      setFocusedEdgeId,
      setFocusedArtifactKey,
      setFocusedDatasetValueId,
      setHighlightedNodeIds,
      setHighlightedEdgeIds,
      setHighlightedArtifactKeys,
      setHighlightedPortKeys,
      setHighlightDatasetEditor,
    });
  const flashHighlightedEdges = (edgeIds: string[]) =>
    flashWorkflowBuilderHighlightedEdges(edgeIds, setHighlightedEdgeIds);
  function flashValidationHighlights(graph: WorkflowGraphDefinition | null, issues: typeof validationIssues) {
    const plan = buildWorkflowValidationHighlightPlan(graph, issues, operatorDescriptors ?? []);
    setBuilderStage(plan.datasetValueId || plan.highlightDatasetEditor || plan.firstArtifactKey ? "contracts" : "topology");
    if (plan.datasetValueId || plan.highlightDatasetEditor) setContractView("dataset");
    else if (plan.firstArtifactKey?.startsWith("output:")) setContractView("output");
    else if (plan.firstArtifactKey) setContractView("entry");
    if (plan.firstNodeId) setFocusedNodeId(plan.firstNodeId);
    if (plan.firstEdgeId) setFocusedEdgeId(plan.firstEdgeId);
    if (plan.firstArtifactKey) setFocusedArtifactKey(plan.firstArtifactKey);
    if (plan.datasetValueId) setSelectedDatasetValueId(plan.datasetValueId);
    if (plan.datasetValueId || plan.highlightDatasetEditor) setFocusedDatasetValueId(plan.datasetValueId);
    setHighlightedNodeIds(plan.nodeIds);
    setHighlightedEdgeIds(plan.edgeIds);
    setHighlightedArtifactKeys(plan.artifactKeys);
    setHighlightedPortKeys([]);
    setHighlightDatasetEditor(plan.highlightDatasetEditor);
    window.requestAnimationFrame(() => {
      const root = builderRootRef.current;
      const target = plan.firstNodeId
        ? root?.querySelector<HTMLElement>(`[data-workflow-node-id="${plan.firstNodeId}"]`)
        : plan.firstEdgeId
          ? root?.querySelector<HTMLElement>(`[data-workflow-edge-id="${plan.firstEdgeId}"]`)
          : plan.firstArtifactKey
            ? root?.querySelector<HTMLElement>(`[data-workflow-artifact-key="${plan.firstArtifactKey}"]`)
            : plan.highlightDatasetEditor
              ? root?.querySelector<HTMLElement>('[data-workflow-dataset-editor="editor"]')
              : null;
      target?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    window.setTimeout(() => {
      setHighlightedNodeIds((current) => (current === plan.nodeIds ? [] : current));
      setHighlightedEdgeIds((current) => (current === plan.edgeIds ? [] : current));
      setHighlightedArtifactKeys((current) => (current === plan.artifactKeys ? [] : current));
      setHighlightedPortKeys((current) => (current.length > 0 ? [] : current));
      setHighlightDatasetEditor((current) => (current && plan.highlightDatasetEditor ? false : current));
    }, 2200);
  }
  const flashFixReceiptHighlights = (summary: WorkflowValidationFixSummaryEntry[]) =>
    window.requestAnimationFrame(() =>
      flashWorkflowBuilderFixReceiptHighlights({
        builderRootRef,
        summary,
        setFocusedNodeId,
        setFocusedEdgeId,
        setFocusedArtifactKey,
        setHighlightedNodeIds,
        setHighlightedEdgeIds,
        setHighlightedPortKeys,
        setHighlightedArtifactKeys,
      }),
    );
  useEffect(() => {
    // A local batch may refresh its saved catalog entry, but cannot travel across workspaces.
    const owner = editorOwner.current;
    if (owner && selectedWorkflow?.local && owner.id === selectedWorkflow.id && owner.session === openDraft) return;
    editorOwner.current = null;
    setEditingGraph(null);
    openSource(selectedWorkflow, operatorDescriptors, openDraft);
    dismissWorkbenchNotice(setImportNotice);
    setRecentFixSummary([]);
    setPolicyFeedback(null);
    setBuilderStage("topology");
    setContractView("inputs");
    setInputFocusRequest(null);
    resetBuilderFocus();
    setSavedDrafts(selectedWorkflow ? listStoredWorkflowDrafts(selectedWorkflow.id) : []);
    setSavedSnapshots(selectedWorkflow ? listStoredWorkflowSnapshots(selectedWorkflow.id) : []);
  }, [operatorDescriptors, selectedWorkflow, openDraft]);
  // Only the explicit "Apply to draft" action carries a panel edit back.
  useEffect(() => {
    if (!panelDraft || panelDraft.workflow !== selectedWorkflow) return;
    applyPanel(panelDraft);
    resetBuilderFocus();
  }, [panelDraft, selectedWorkflow]);
  useEffect(() => { if (!traceFocusNodeId) return; setBuilderStage("topology"); setFocusedNodeId(traceFocusNodeId); setFocusedEdgeId(null); setHighlightedNodeIds([traceFocusNodeId]); window.requestAnimationFrame(() => builderRootRef.current?.querySelector<HTMLElement>(`[data-workflow-node-id="${traceFocusNodeId}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" })); window.setTimeout(() => setHighlightedNodeIds((current) => (current[0] === traceFocusNodeId ? [] : current)), 2200); }, [traceFocusNodeId, traceFocusToken]);
  useEffect(() => { if (!traceFocusBranchNodeId || !traceFocusBranchOutputId) return; setBuilderStage("control"); const graph = draftGraph; const branchEdges = (graph?.edges ?? []).filter((edge) => edge.from.node === traceFocusBranchNodeId && edge.from.port === traceFocusBranchOutputId); const mergeNode = branchEdges.map((edge) => graph?.nodes.find((node) => node.id === edge.to.node && node.operator_id === "transform.first_available") ?? null).find(Boolean) ?? null; const downstreamEdgeIds = mergeNode ? (graph?.edges ?? []).filter((edge) => edge.from.node === mergeNode.id && edge.from.port === "merged").map((edge) => edge.id) : []; setFocusedNodeId(traceFocusBranchNodeId); setHighlightedNodeIds(mergeNode ? [traceFocusBranchNodeId, mergeNode.id] : [traceFocusBranchNodeId]); if (branchEdges.length + downstreamEdgeIds.length > 0) flashHighlightedEdges([...branchEdges.map((edge) => edge.id), ...downstreamEdgeIds]); }, [draftGraph, traceFocusBranchNodeId, traceFocusBranchOutputId, traceFocusBranchToken]);
  useEffect(() => { if (!traceFocusDatasetNodeId || !traceFocusDatasetPortId) return; const valueId = draftGraph?.nodes.find((node) => node.id === traceFocusDatasetNodeId)?.outputs?.find((port) => port.id === traceFocusDatasetPortId)?.dataset_value ?? null; if (!valueId) return; setBuilderStage("contracts"); setContractView("dataset"); const nodeIds = (draftGraph?.nodes ?? []).filter((node) => [...(node.inputs ?? []), ...(node.outputs ?? [])].some((port) => port.dataset_value === valueId)).map((node) => node.id); const edgeIds = (draftGraph?.edges ?? []).filter((edge) => edge.dataset_value === valueId).map((edge) => edge.id); setSelectedDatasetValueId(valueId); setFocusedDatasetValueId(valueId); setHighlightDatasetEditor(true); setHighlightedNodeIds(nodeIds); if (edgeIds.length > 0) setHighlightedEdgeIds(edgeIds); window.requestAnimationFrame(() => builderRootRef.current?.querySelector<HTMLElement>('[data-workflow-dataset-editor="editor"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" })); window.setTimeout(() => { setHighlightDatasetEditor((current) => (current ? false : current)); setHighlightedNodeIds((current) => (current.join(",") === nodeIds.join(",") ? [] : current)); setHighlightedEdgeIds((current) => (current.join(",") === edgeIds.join(",") ? [] : current)); }, 2200); }, [draftGraph, traceFocusDatasetNodeId, traceFocusDatasetPortId, traceFocusDatasetToken]);
  const selectedGraph = draftGraph;
  const selectedNodes = selectedGraph?.nodes ?? EMPTY_LIST, selectedEdges = selectedGraph?.edges ?? EMPTY_LIST, selectedDatasetContract = selectedGraph?.dataset_contract ?? null, selectedDatasetValues = selectedDatasetContract?.values ?? EMPTY_LIST;
  const selectedEntryInputs = useMemo(() => selectedGraph ? boundaryArtifacts(selectedGraph, "input") : EMPTY_LIST, [selectedGraph]);
  const selectedOutputArtifacts = useMemo(() => selectedGraph ? boundaryArtifacts(selectedGraph, "output") : EMPTY_LIST, [selectedGraph]);
  useEffect(() => {
    if (inputFocusRequest === null || builderStage !== "contracts" || contractView !== "inputs") return;
    const input = builderRootRef.current?.querySelector<HTMLTextAreaElement>(
      `[data-workflow-input-artifact="${CSS.escape(inputFocusRequest)}"]`,
    );
    if (!input) return;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "center" });
    setInputFocusRequest(null);
  }, [builderStage, contractView, inputFocusRequest]);
  const parsedDraftInputs = useMemo(() => parseWorkflowInputArtifactTexts(draftInputTexts, selectedEntryInputs), [draftInputTexts, selectedEntryInputs]);
  const inputArtifactWarnings = useMemo(() => collectWorkflowInputArtifactContractWarnings({ entryInputs: selectedEntryInputs, inputArtifactTexts: draftInputTexts }), [selectedEntryInputs, draftInputTexts]);
  const inputArtifactWarningCount = useMemo(() => countWorkflowContractWarnings(inputArtifactWarnings), [inputArtifactWarnings]);
  const validationIssues = useMemo(() => validateWorkflowGraphDefinition(selectedGraph, selectedEntryInputs, selectedOutputArtifacts,
    operatorDescriptors, groupLabels.viewName + ": " + groupLabels.viewInvalid, catalog),
    [operatorDescriptors, selectedGraph, selectedEntryInputs, selectedOutputArtifacts, groupLabels, catalog]);
  const integrityReport = useMemo(
    () => buildWorkflowIntegrityReport(selectedWorkflow, operatorDescriptors ?? [], selectedGraph),
    [operatorDescriptors, selectedGraph, selectedWorkflow],
  );
  const packageResiduals = useMemo(() => selectedWorkflow ? scanWorkflowPackageResiduals({ workflow: selectedWorkflow, importedPackage, integrityReport }) : [], [importedPackage, integrityReport, selectedWorkflow]);
  const draftBlockingIssueCount = validationIssues.length + parsedDraftInputs.invalidKeys.length, canRunDraft = Boolean(selectedGraph) && draftBlockingIssueCount === 0;
  const presentsParameters = useMemo(() => canPresent(selectedGraph ?? undefined), [selectedGraph]);
  const canConfigure = !!onConfigureDraft && validationIssues.length === 0 && presentsParameters;
  const draftBlockerMessage = parsedDraftInputs.invalidKeys.length > 0
    ? `${parsedDraftInputs.invalidKeys[0]}: ${labels.runDraftInvalidInputsLabel}`
    : validationIssues[0]?.message ?? null;
  const selectedDatasetValue = useMemo(() => selectedDatasetValues.find((value) => value.id === selectedDatasetValueId) ?? selectedDatasetValues[0] ?? null, [selectedDatasetValueId, selectedDatasetValues]);
  const snapshotContractSummary = `contract warnings: ${inputArtifactWarningCount}`;
  const topologyActions = useMemo(() => createWorkflowTopologyActions(setDraftGraph, operatorDescriptors), [operatorDescriptors]);
  function updateDatasetValue(valueId: string, updater: (value: WorkflowDatasetValueInfo) => WorkflowDatasetValueInfo) {
    setDraftGraph((current) => {
      if (!current) return current;
      const next = cloneWorkflowGraph(current);
      const contract = ensureDatasetContract(next);
      if (!contract) return current;
      contract.values = contract.values.map((value) => (value.id === valueId ? updater(value) : value));
      return next;
    });
  }
  function updateNodePortDatasetValue(
    nodeId: string,
    portId: string,
    direction: "inputs" | "outputs",
    datasetValue: string,
  ) {
    setDraftGraph((current) => {
      if (!current) return current;
      const next = cloneWorkflowGraph(current);
      const node = next?.nodes.find((entry) => entry.id === nodeId);
      const ports = node?.[direction];
      const port = ports?.find((entry) => entry.id === portId);
      if (port) {
        port.dataset_value = datasetValue || undefined;
      }
      return next;
    });
  }
  function updateEdgeDatasetValue(edgeId: string, datasetValue: string) {
    setDraftGraph((current) => {
      if (!current) return current;
      const next = cloneWorkflowGraph(current);
      const edge = next?.edges?.find((entry) => entry.id === edgeId);
      if (edge) {
        edge.dataset_value = datasetValue || undefined;
      }
      return next;
    });
  }
  function updateArtifacts(field: "entry_inputs" | "output_artifacts", updater: (artifacts: WorkflowCatalogEntryArtifact[]) => WorkflowCatalogEntryArtifact[]) {
    setDraftGraph((current) => {
      if (!current) return current;
      const next = cloneWorkflowGraph(current);
      if (!next) return current;
      next[field] = updater([...(next[field] ?? [])]);
      return next;
    });
  }
  function addArtifact(field: "entry_inputs" | "output_artifacts") {
    const nextIndex = ((selectedGraph?.[field] ?? []).length || 0) + 1;
    updateArtifacts(field, (artifacts) => [...artifacts, buildDraftArtifact(nextIndex)]);
  }
  function removeArtifact(field: "entry_inputs" | "output_artifacts", index: number) {
    updateArtifacts(field, (artifacts) => artifacts.filter((_, artifactIndex) => artifactIndex !== index));
  }
  function updateArtifact(
    field: "entry_inputs" | "output_artifacts",
    index: number,
    updater: (artifact: WorkflowCatalogEntryArtifact) => WorkflowCatalogEntryArtifact,
  ) {
    updateArtifacts(field, (artifacts) => artifacts.map((artifact, artifactIndex) => (artifactIndex === index ? updater(artifact) : artifact)));
  }
  function applyValidationFix(issueId: string) {
    const issue = validationIssues.find((entry) => entry.id === issueId);
    if (!issue?.fix) return;
    const { fix } = issue;
    if (fix.kind === "sync_node_template_from_operator" && selectedGraph) {
      const currentNode = selectedGraph.nodes.find((node) => node.id === fix.nodeId);
      const impact = getWorkflowNodeTemplateSyncImpact(
        selectedGraph,
        fix.nodeId,
        {
          kind: fix.templateKind,
          operatorId: fix.operatorId,
          config:
            currentNode?.config && typeof currentNode.config === "object"
              ? { ...(currentNode.config as Record<string, unknown>) }
              : undefined,
        },
        operatorDescriptors ?? [],
      );
      const preview = describeWorkflowNodeTemplateSyncImpact(impact);
      if (preview && !window.confirm(preview)) return;
      flashHighlightedEdges(listAutoReconnectEdgeIds(impact));
    }
    const nextGraph = applyWorkflowValidationFix(selectedGraph, issue, operatorDescriptors ?? []);
    if (selectedWorkflow && nextGraph) {
      const summary = buildWorkflowValidationFixSummary([issue], selectedGraph, operatorDescriptors ?? []);
      confirmWorkflowStorageWrite(saveStoredWorkflowSnapshot({ workflowId: selectedWorkflow.id, workflowName: selectedWorkflow.name, reason: "single validation fix", graph: nextGraph, inputArtifactTexts: draftInputTexts, summary: [...summary.map((entry) => entry.title), snapshotContractSummary, buildWorkflowActivityCountSummary(countWorkflowBridgeNormalizationAdjustments(nextGraph), "bridge auto-fixes")] }) !== null); appendWorkflowActivityLogEntry({ workflowId: selectedWorkflow.id, kind: "validation_fix_applied", message: "Applied single workflow validation fix.", detail: issue.message, count: 1, context: buildWorkflowAuditContextFromValidationIssue(issue, selectedGraph) });
      setSavedSnapshots(listStoredWorkflowSnapshots(selectedWorkflow.id));
      setRecentFixSummary(summary);
      flashFixReceiptHighlights(summary);
    }
    setDraftGraph(nextGraph);
    flashValidationHighlights(nextGraph, [issue]);
  }
  function applyAllValidationFixes() {
    const { graph, appliedCount, appliedIssues } = applyAllWorkflowValidationFixes(
      selectedGraph,
      selectedEntryInputs,
      selectedOutputArtifacts,
      operatorDescriptors ?? [],
    );
    if (appliedCount === 0) return;
    const summary = buildWorkflowValidationFixSummary(appliedIssues, selectedGraph, operatorDescriptors ?? []);
    if (selectedWorkflow && graph) {
      confirmWorkflowStorageWrite(saveStoredWorkflowSnapshot({ workflowId: selectedWorkflow.id, workflowName: selectedWorkflow.name, reason: "batch validation fixes", graph, inputArtifactTexts: draftInputTexts, summary: [...summary.map((entry) => entry.title), snapshotContractSummary, buildWorkflowActivityCountSummary(countWorkflowBridgeNormalizationAdjustments(graph), "bridge auto-fixes")] }) !== null); appendWorkflowActivityLogEntry({ workflowId: selectedWorkflow.id, kind: "validation_fix_applied", message: "Applied batch workflow validation fixes.", count: appliedIssues.length, context: buildWorkflowAuditContextFromValidationIssue(appliedIssues[0]!, selectedGraph) });
      setSavedSnapshots(listStoredWorkflowSnapshots(selectedWorkflow.id));
    }
    setDraftGraph(graph);
    setRecentFixSummary(summary);
    flashValidationHighlights(graph, appliedIssues);
    flashFixReceiptHighlights(summary);
    const firstFixedMessage = summary[0]?.title ?? appliedIssues[0]?.message;
    showBuilderNotice("workflow-builder-validation-auto-fixed", [labels.validationAutoFixedLabel.replace("{count}", String(appliedCount)), firstFixedMessage].filter(Boolean).join(" "), "info");
  }
  function locateValidationIssue(issueId: string) { const issue = validationIssues.find((entry) => entry.id === issueId); if (issue?.locate) locateBuilderIssue(issue.locate); }
  function locateDraftBlocker() {
    const inputKey = parsedDraftInputs.invalidKeys[0];
    if (inputKey !== undefined) {
      setBuilderStage("contracts");
      setContractView("inputs");
      setInputFocusRequest(inputKey);
      return;
    }
    const issue = validationIssues[0];
    if (issue?.id === "editor-results") setBuilderStage("topology");
    else if (issue?.locate) locateBuilderIssue(issue.locate);
    else setBuilderStage("validation");
  }
  function locateIntegrityIssue(issue: WorkflowIntegrityIssue) { if (issue.locate) locateBuilderIssue(issue.locate); }
  function locateBridgeRuntimeIssue(issue: import("@/components/workbench/workflow/workbench-workflow-bridge-runtime-validation").WorkflowBridgeRuntimeValidationIssue) { setBuilderStage("topology"); window.requestAnimationFrame(() => locateWorkflowBridgeRuntimeIssue({ issue, builderRootRef, resetBuilderFocus, setFocusedNodeId, setFocusedEdgeId, setHighlightedNodeIds, flashHighlightedEdges })); }
  function locateAuditTarget(target: WorkflowAuditNavigationTarget) { if (target.kind === "run") { onLocateAuditTarget?.(target); return; } locateBuilderIssue(target.kind === "node" ? { kind: "node", nodeId: target.nodeId } : { kind: "dataset", datasetValueId: target.datasetValueId }); }
  function replayAuditEntry(entry: import("@/lib/workbench/workbench-audit-timeline").WorkbenchAuditTimelineEntry) { setBuilderStage("topology"); window.requestAnimationFrame(() => replayWorkflowBuilderAuditEntry({ entry, setFocusedNodeId, setFocusedEdgeId, setHighlightedNodeIds, flashHighlightedEdges })); }
  function appendControlFlowAudit(payload: ReturnType<typeof buildControlFlowEdgeAuditPayload> | ReturnType<typeof buildControlFlowNodeAddAuditPayload> | ReturnType<typeof buildControlFlowPlaneInsertAuditPayload>) { if (!selectedWorkflow) return; appendWorkflowActivityLogEntry({ workflowId: selectedWorkflow.id, kind: payload.kind, message: payload.message, detail: payload.detail, context: payload.context }); }
  function addControlFlowNode(kind: "condition" | "merge") { topologyActions.addNode(kind === "condition" ? { kind: "condition" } : { kind: "transform", operatorId: "transform.first_available" }); appendControlFlowAudit(buildControlFlowNodeAddAuditPayload(kind)); }
  function insertControlFlowPlaneWithAudit(sourceNodeId?: string | null) { topologyActions.insertControlFlowPlane(sourceNodeId); appendControlFlowAudit(buildControlFlowPlaneInsertAuditPayload(sourceNodeId)); }
  function setControlFlowEdgeWithAudit(mode: "outgoing" | "incoming", nodeId: string, portId: string, target: string) { topologyActions.setControlFlowEdge(mode, nodeId, portId, target); appendControlFlowAudit(buildControlFlowEdgeAuditPayload({ graph: selectedGraph, mode, nodeId, portId, target })); }
  function locateBuilderIssue(locate: WorkflowBuilderLocateTarget) {
    const nextStage: WorkflowBuilderStage = locate.kind === "node" || locate.kind === "edge"
      ? "topology"
      : locate.kind === "dataset" || locate.kind === "artifact"
        ? "contracts"
        : "validation";
    setBuilderStage(nextStage);
    if (locate.kind === "dataset") setContractView("dataset");
    if (locate.kind === "artifact") setContractView(locate.mode === "output" ? "output" : "entry");
    window.requestAnimationFrame(() => {
      locateWorkflowBuilderIssue({ locate, builderRootRef, selectedDatasetValues, selectedEntryInputs, selectedOutputArtifacts, resetBuilderFocus, setFocusedNodeId, setFocusedEdgeId, setSelectedDatasetValueId, setFocusedDatasetValueId, setHighlightDatasetEditor, setFocusedArtifactKey });
      setFocusRequestToken((current) => current + 1);
    });
  }
  function addDatasetValue() {
    setDraftGraph((current) => {
      if (!current) return current;
      const next = cloneWorkflowGraph(current);
      if (!next) return current;
      const contract = ensureDatasetContract(next);
      if (!contract) return current;
      const nextValue = buildDraftDatasetValue(contract.values.length + 1);
      contract.values = [...contract.values, nextValue];
      setSelectedDatasetValueId(nextValue.id);
      return next;
    });
  }
  function removeSelectedDatasetValue() {
    if (!selectedDatasetValue) return;
    setDraftGraph((current) => {
      if (!current) return current;
      const next = cloneWorkflowGraph(current);
      if (!next) return current;
      const contract = ensureDatasetContract(next);
      if (!contract) return current;
      contract.values = contract.values.filter((value) => value.id !== selectedDatasetValue.id);
      for (const node of next.nodes) {
        for (const port of [...(node.inputs ?? []), ...(node.outputs ?? [])]) {
          if (port.dataset_value === selectedDatasetValue.id) port.dataset_value = undefined;
        }
      }
      for (const edge of next.edges ?? []) {
        if (edge.dataset_value === selectedDatasetValue.id) edge.dataset_value = undefined;
      }
      setSelectedDatasetValueId(contract.values[0]?.id ?? null);
      return next;
    });
  }
  function updateDatasetAxes(valueId: string, updater: (axes: WorkflowDatasetAxis[]) => WorkflowDatasetAxis[]) {
    updateDatasetValue(valueId, (value) => ({
      ...value,
      shape: {
        ...(value.shape ?? {}),
        axes: updater(value.shape?.axes ?? []),
      },
    }));
  }
  function addDatasetAxis() {
    if (!selectedDatasetValue) return;
    updateDatasetAxes(selectedDatasetValue.id, (axes) => [...axes, { id: `axis_${axes.length + 1}` }]);
  }
  function removeDatasetAxis(axisId: string) {
    if (!selectedDatasetValue) return;
    updateDatasetAxes(selectedDatasetValue.id, (axes) => axes.filter((axis) => axis.id !== axisId));
  }
  function updateDatasetAxis(
    axisId: string,
    updater: (axis: WorkflowDatasetAxis) => WorkflowDatasetAxis,
  ) {
    if (!selectedDatasetValue) return;
    updateDatasetAxes(selectedDatasetValue.id, (axes) =>
      axes.map((axis) => (axis.id === axisId ? updater(axis) : axis)),
    );
  }
  function checkDraftGroups(graph: WorkflowGraphDefinition) {
    const invalid = validationIssues.find(issue => issue.id === "editor-results");
    if (!invalid && validSubgraphs(graph)) return true;
    showBuilderNotice("workflow-builder-subgraphs", invalid?.message ?? groupLabels.open + ": " + groupLabels.invalid, "warning");
    return false;
  }
  function exportDraftWorkflowGraph() {
    if (!selectedGraph || !selectedWorkflow) return;
    if (!checkDraftGroups(selectedGraph)) return;
    const exportedPackage = buildExportedWorkflowPackage({
      workflow: selectedWorkflow,
      graph: cloneWorkflowGraph(selectedGraph)!,
      inputArtifactTexts: draftInputTexts,
      templateChainPreferences: readWorkflowTemplateChainPreferences(),
    });
    downloadJsonArtifact(`${slugifyWorkflowAssetName(selectedGraph.id)}.workflow-package.json`, exportedPackage);
    const warningCount = Object.values(exportedPackage.workflow.input_artifact_contract_warnings ?? {}).reduce(
      (total, lines) => total + lines.length,
      0,
    );
    showBuilderNotice("workflow-builder-package-exported", warningCount > 0 ? `Workflow package exported with ${warningCount} contract warning(s).` : "Workflow package exported.", warningCount > 0 ? "warning" : "info");
  }
  function saveCurrentDraft() {
    if (!selectedWorkflow || !selectedWorkflow.id || !selectedGraph) return;
    if (!checkDraftGroups(selectedGraph)) return;
    const saved = saveStoredWorkflowDraft({
      workflowId: selectedWorkflow.id,
      workflowName: selectedWorkflow.name,
      graph: selectedGraph,
      inputArtifactTexts: draftInputTexts,
      templateChainPreferences: readWorkflowTemplateChainPreferences(),
    });
    if (!confirmWorkflowStorageWrite(saved !== null)) return;
    setSavedDrafts(listStoredWorkflowDrafts(selectedWorkflow.id));
    showBuilderNotice("workflow-builder-draft-saved", labels.draftSavedLabel, "info");
  }
  function runCurrentDraft() {
    const workflowId = selectedWorkflow?.id;
    if (!workflowId || !selectedGraph) return;
    // This opens an input form, not a submission. Promotion and direct runs
    // must still pass the draft's complete input checks.
    if (canConfigure && onConfigureDraft?.(selectedGraph, draftInputTexts)) return;
    if (parsedDraftInputs.invalidKeys.length > 0) {
      pushBuilderAlert("workflow-builder-draft-error", labels.runDraftInvalidInputsLabel, "warning");
      clearBuilderNotice();
      return;
    }
    if (validationIssues.length > 0) {
      const firstIssue = validationIssues[0];
      if (firstIssue?.id) {
        locateValidationIssue(firstIssue.id);
      }
      pushBuilderAlert("workflow-builder-draft-error", firstIssue.message);
      clearBuilderNotice();
      return;
    }
    clearBuilderAlert("workflow-builder-draft-error");
    showBuilderNotice(
      "workflow-builder-draft-contract-warning",
      buildWorkflowDraftContractWarningMessage(inputArtifactWarningCount) ?? "Draft run ready.",
      inputArtifactWarningCount > 0 ? "warning" : "info",
    );
    onRunWorkflowDraft(workflowId, executionGraph(selectedGraph), parsedDraftInputs.inputArtifacts);
  }
  function promoteCurrentDraft() {
    if (!selectedWorkflow || !selectedGraph) return;
    if (!checkDraftGroups(selectedGraph)) return;
    const saved = saveStoredLocalWorkflow(
      buildPromotedWorkflowParams({
        workflow: selectedWorkflow,
        graph: selectedGraph,
        inputArtifactTexts: draftInputTexts,
        importedPackage,
      }),
    );
    if (!confirmWorkflowStorageWrite(saved !== null)) return;
    onRefreshWorkflowCatalog();
    showBuilderNotice("workflow-builder-local-promoted", labels.localWorkflowPromotedLabel, "info");
  }
  function renameCurrentLocalWorkflow() {
    if (!selectedWorkflow?.local) return;
    const nextName = window.prompt(labels.localWorkflowRenamePrompt, selectedWorkflow.name);
    if (!nextName?.trim()) return;
    if (!confirmWorkflowStorageWrite(
      renameStoredLocalWorkflow(selectedWorkflow.local.storage_id, nextName),
    )) return;
    onRefreshWorkflowCatalog();
    showBuilderNotice("workflow-builder-local-renamed", `${labels.localWorkflowBadgeLabel}: ${nextName.trim()}`, "info");
  }
  function duplicateCurrentLocalWorkflow() {
    if (!selectedWorkflow?.local) return;
    const duplicated = duplicateStoredLocalWorkflow(selectedWorkflow.local.storage_id);
    if (!confirmWorkflowStorageWrite(duplicated !== null)) return;
    onRefreshWorkflowCatalog();
    showBuilderNotice("workflow-builder-local-duplicated", labels.localWorkflowDuplicatedLabel, "info");
  }
  function deleteCurrentLocalWorkflow() {
    if (!selectedWorkflow?.local) return;
    if (!confirmWorkflowStorageWrite(
      removeStoredLocalWorkflow(selectedWorkflow.local.storage_id),
    )) return;
    const snapshotsRemoved = removeStoredWorkflowSnapshotsByWorkflowId(selectedWorkflow.id);
    onRefreshWorkflowCatalog();
    if (!confirmWorkflowStorageWrite(snapshotsRemoved)) return;
    showBuilderNotice("workflow-builder-local-deleted", labels.localWorkflowDeletedLabel, "info");
  }
  function saveCurrentLocalWorkflowMetadata(summary: string, notes: string) {
    if (!selectedWorkflow?.local) return;
    if (!confirmWorkflowStorageWrite(
      updateStoredLocalWorkflowMetadata(selectedWorkflow.local.storage_id, { notes, summary }),
    )) return;
    onRefreshWorkflowCatalog();
    showBuilderNotice("workflow-builder-local-metadata-saved", labels.localWorkflowMetadataSavedLabel, "info");
  }
  function loadSavedDraft(draftId: string) {
    const draft = savedDrafts.find((entry) => entry.id === draftId);
    if (!draft) return;
    const nextGraph = cloneWorkflowGraph(draft.graph);
    setDraftGraph(nextGraph);
    setDraftInputTexts(
      draft.inputArtifactTexts ??
        buildWorkflowInputArtifactTexts(
          nextGraph?.entry_inputs ?? [],
          selectedWorkflow ? builtInWorkflowSampleInputArtifacts(selectedWorkflow.id) : null,
        ),
    );
    if (draft.templateChainPreferences) {
      confirmWorkflowStorageWrite(
        writeWorkflowTemplateChainPreferences(draft.templateChainPreferences),
      );
    }
    setImportedPackage(null);
    setSelectedDatasetValueId(nextGraph?.dataset_contract?.values?.[0]?.id ?? null);
    resetBuilderFocus();
    showBuilderNotice("workflow-builder-draft-loaded", labels.draftLoadedLabel, "info");
  }
  function deleteSavedDraft(draftId: string) {
    if (!selectedWorkflow) return;
    if (!confirmWorkflowStorageWrite(removeStoredWorkflowDraft(draftId))) return;
    setSavedDrafts(listStoredWorkflowDrafts(selectedWorkflow.id));
    showBuilderNotice("workflow-builder-draft-deleted", labels.draftDeletedLabel, "info");
  }
  function restoreSnapshot(snapshotId: string) {
    const snapshot = loadStoredWorkflowSnapshot(snapshotId);
    if (!snapshot) {
      showBuilderNotice("workflow-builder-snapshot-restore-unavailable", labels.validationSnapshotRestoreUnavailableLabel, "warning");
      return;
    }
    const nextGraph = cloneWorkflowGraph(snapshot.graph);
    if (!nextGraph) return;
    setDraftGraph(nextGraph);
    setDraftInputTexts(snapshot.inputArtifactTexts ?? buildWorkflowInputArtifactTexts(nextGraph.entry_inputs ?? [], selectedWorkflow ? builtInWorkflowSampleInputArtifacts(selectedWorkflow.id) : null));
    setImportedPackage(null);
    setSelectedDatasetValueId(nextGraph.dataset_contract?.values?.[0]?.id ?? null);
    setRecentFixSummary(snapshot.summary.filter((entry) => !entry.startsWith("contract warnings:")).map((entry, index) => ({ id: `${snapshot.id}:${index}`, title: entry, detail: "从快照恢复的历史修复摘要。", nodeIds: [], edgeIds: [], portKeys: [], artifactKeys: [] })));
    showBuilderNotice("workflow-builder-snapshot-restored", (() => { const parse = (summary?: string[]) => Number(summary?.find((entry) => entry.startsWith("contract warnings:"))?.split(":")[1]?.trim() ?? ""); const nextCount = parse(snapshot.summary), currentCount = parse(savedSnapshots[0]?.summary); const health = Number.isFinite(nextCount) && Number.isFinite(currentCount) && snapshot.id !== savedSnapshots[0]?.id ? nextCount > currentCount ? "restoring to a dirtier contract state" : nextCount < currentCount ? "restoring to a cleaner contract state" : "restoring to an equivalent contract state" : null; return Number.isFinite(nextCount) ? `${snapshot.reason} (${health ? `${health}; ` : ""}contract warnings: ${nextCount})` : snapshot.reason; })(), "info");
    resetBuilderFocus();
  }
  function deleteSnapshot(snapshotId: string) { if (!selectedWorkflow) return; if (!confirmWorkflowStorageWrite(removeStoredWorkflowSnapshot(snapshotId))) return; setSavedSnapshots(listStoredWorkflowSnapshots(selectedWorkflow.id)); }
  function exportDraftDatasetContract() { if (!selectedDatasetContract) return; downloadJsonArtifact(`${slugifyWorkflowAssetName(selectedDatasetContract.id)}.workflow-dataset.json`, selectedDatasetContract); }
  function exportPackageInstallReport(maintenanceHistory: Array<{ at: string; kind: "scan" | "repair"; lines: string[] }>) { if (!selectedWorkflow) return; downloadJsonArtifact(`${slugifyWorkflowAssetName(selectedWorkflow.id)}.workflow-package-install-report.json`, buildWorkflowPackageInstallReport({ workflow: selectedWorkflow, importedPackage, integrityReport, recentRunStatus, protocolAgents, frontendRuntimeMode, maintenanceHistory })); showBuilderNotice("workflow-builder-package-report-exported", labels.packageInstallRulesReportExportedLabel, "info"); }
  function scanPackageResiduals() { const receipt = packageResiduals.length > 0 ? packageResiduals.map((entry) => entry.message) : [labels.packageInstallRulesResidualsCleanLabel]; if (selectedWorkflow) appendWorkflowActivityLogEntry({ workflowId: selectedWorkflow.id, kind: "package_residual_scanned", message: "Scanned workflow package residuals.", count: packageResiduals.length, detail: receipt[0] }); showBuilderNotice("workflow-builder-package-residual-scanned", receipt[0], packageResiduals.length > 0 ? "warning" : "info"); return receipt; }
  function locatePackageResidual(residualId: string) { const residual = packageResiduals.find((entry) => entry.id === residualId); if (!residual) return; if (residual.locate === "snapshot") return queueMicrotask(() => builderRootRef.current?.querySelector<HTMLElement>('[data-workflow-snapshot-card="card"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" })); if (residual.locate === "local") return queueMicrotask(() => builderRootRef.current?.querySelector<HTMLElement>('[data-workflow-local-card="card"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" })); queueMicrotask(() => builderRootRef.current?.querySelector<HTMLElement>('[data-workflow-package-card="card"], [data-workflow-package-policy-card="card"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" })); }
  function locateImportDiagnostic(diagnostic: WorkflowPackageImportDiagnostic) { locateWorkflowPackageImportDiagnostic(builderRootRef.current, diagnostic, setSelectedDatasetValueId); }
  function applyResidualRepair(kind: (typeof packageResiduals)[number]["kind"]) { if (!selectedWorkflow) return [] as string[]; if (kind === "orphan_snapshots") { if (!confirmWorkflowStorageWrite(removeStoredWorkflowSnapshotsByWorkflowId(selectedWorkflow.id))) return []; setSavedSnapshots(listStoredWorkflowSnapshots(selectedWorkflow.id)); return ["Removed orphan workflow snapshots for the current workflow."]; } if (kind === "summary_only_snapshots") { if (!confirmWorkflowStorageWrite(removeStoredWorkflowSummaryOnlySnapshots(selectedWorkflow.id))) return []; setSavedSnapshots(listStoredWorkflowSnapshots(selectedWorkflow.id)); return ["Removed summary-only snapshots that could not be restored."]; } if (kind === "package_override") { const nextGraph = cloneWorkflowGraph(selectedWorkflow.graph ?? null); setDraftGraph(nextGraph); setDraftInputTexts(selectedWorkflow.local?.input_artifact_texts ?? buildWorkflowInputArtifactTexts(nextGraph?.entry_inputs ?? [], builtInWorkflowSampleInputArtifacts(selectedWorkflow.local?.source_workflow_id ?? selectedWorkflow.id))); setImportedPackage(null); setSelectedDatasetValueId(nextGraph?.dataset_contract?.values?.[0]?.id ?? null); resetBuilderFocus(); return ["Discarded the draft package override and restored the mounted workflow state."]; } return []; }
  function repairPackageResidual(residualId: string) { const residual = packageResiduals.find((entry) => entry.id === residualId); if (!residual?.auto_fixable) { showBuilderNotice("workflow-builder-package-repair-unavailable", labels.packageInstallRulesRepairUnavailableLabel, "warning"); return []; } const receipt = applyResidualRepair(residual.kind); if (receipt.length > 0) { if (selectedWorkflow) appendWorkflowActivityLogEntry({ workflowId: selectedWorkflow.id, kind: "package_residual_repaired", message: "Applied workflow package residual repair.", detail: residual.message, count: 1 }); showBuilderNotice("workflow-builder-package-repaired", labels.packageInstallRulesRepairedLabel, "info"); } return receipt; }
  async function importWorkflowGraphFile(file: File) {
    const current = beginFileRead();
    try {
      const json = await readJsonFile(file);
      if (!current()) return;
      const importedPayload = parseImportedWorkflowPayload(json);
      if (!importedPayload) {
        pushBuilderAlert("workflow-builder-import-error", labels.importInvalidGraphLabel);
        clearBuilderNotice();
        return void setImportDiagnostics([]);
      }
      if (importedPayload.error) {
        const message = `${labels.importInvalidGraphLabel} ${importedPayload.error}`;
        pushBuilderAlert("workflow-builder-import-error", message);
        clearBuilderNotice();
        return void setImportDiagnostics(importedPayload.diagnostics ?? []);
      }
      const { graph, importedPackage: nextImportedPackage, inputArtifactTexts, templateChainPreferences } = importedPayload;
      const imported = normalizeImportedWorkflowGraph(graph, operatorDescriptors ?? [], catalog);
      const nextGraph = cloneWorkflowGraph(imported.graph);
      if (nextGraph && nextGraph.id === selectedGraph?.id) {
        if (!nextGraph.entry_nodes) nextGraph.entry_inputs ??= selectedEntryInputs;
        if (!nextGraph.output_nodes) nextGraph.output_artifacts ??= selectedOutputArtifacts;
      }
      setDraftGraph(nextGraph);
      setDraftInputTexts(
        inputArtifactTexts ??
          buildWorkflowInputArtifactTexts(
            nextGraph ? boundaryArtifacts(nextGraph, "input") : [],
            nextGraph ? builtInWorkflowSampleInputArtifacts(nextGraph.id) : null,
          ),
      );
      if (templateChainPreferences) {
        confirmWorkflowStorageWrite(
          writeWorkflowTemplateChainPreferences(templateChainPreferences),
        );
      }
      setImportDiagnostics([...(importedPayload.diagnostics ?? []), ...imported.diagnostics]);
      setImportedPackage(nextImportedPackage);
      setSelectedDatasetValueId(nextGraph?.dataset_contract?.values?.[0]?.id ?? null);
      if (selectedWorkflow) appendWorkflowActivityLogEntry({ workflowId: selectedWorkflow.id, kind: "workflow_imported", message: "Imported workflow graph into the builder.", count: imported.diagnostics.length, detail: buildWorkflowActivityCountSummary(countWorkflowBridgeNormalizationAdjustments(nextGraph), "bridge auto-fixes"), context: imported.diagnostics[0] ? buildWorkflowAuditContextFromImportDiagnostic(imported.diagnostics[0]) : undefined });
      flashHighlightedEdges(imported.autoReconnectEdgeIds);
      clearBuilderAlert("workflow-builder-import-error");
      showBuilderNotice("workflow-builder-import-success", buildImportedWorkflowContractHealthMessage({ importSuccessLabel: labels.importSuccessLabel, currentWarnings: inputArtifactWarnings, importedWarnings: nextImportedPackage?.workflow.input_artifact_contract_warnings, hasImportedPackage: Boolean(nextImportedPackage) }), "info");
    } catch {
      if (!current()) return;
      pushBuilderAlert("workflow-builder-import-error", labels.importInvalidGraphLabel);
      clearBuilderNotice();
    }
  }
  async function importDatasetContractFile(file: File) {
    const current = beginFileRead();
    try {
      const json = await readJsonFile(file);
      if (!current()) return;
      const contract = asWorkflowDatasetContract(json);
      if (!contract) {
        pushBuilderAlert("workflow-builder-dataset-error", labels.importInvalidDatasetLabel);
        clearBuilderNotice();
        return;
      }
      setDraftGraph((current) => mergeDatasetContractIntoGraph(cloneWorkflowGraph(current), contract));
      setSelectedDatasetValueId(contract.values[0]?.id ?? null);
      clearBuilderAlert("workflow-builder-dataset-error");
      showBuilderNotice("workflow-builder-dataset-import-success", labels.importSuccessLabel, "info");
    } catch {
      if (!current()) return;
      pushBuilderAlert("workflow-builder-dataset-error", labels.importInvalidDatasetLabel);
      clearBuilderNotice();
    }
  }
  function handleGraphFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void importWorkflowGraphFile(file);
    event.target.value = "";
  }
  function handleDatasetFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void importDatasetContractFile(file);
    event.target.value = "";
  }
  function updateDraftInputText(nodeId: string, value: string) { setDraftInputTexts((current) => ({ ...current, [nodeId]: value })); }
  const builderStages: Array<{ id: WorkflowBuilderStage; label: string }> = [
    { id: "topology", label: labels.topologyEditorTitle },
    { id: "control", label: labels.controlFlowPlaneTitle },
    { id: "contracts", label: labels.inputArtifactsTitle },
    { id: "validation", label: labels.validationTitle },
  ];
  const contractViews: Array<{ id: WorkflowContractView; label: string }> = [
    { id: "inputs", label: labels.inputArtifactsTitle },
    { id: "dataset", label: labels.datasetContractTitle },
    { id: "entry", label: labels.entryInputsTitle },
    { id: "output", label: labels.outputArtifactsTitle },
    { id: "storage", label: labels.savedDraftsTitle },
  ];
  if (!selectedWorkflow) return <section className="sidebar-card sidebar-card--compact"><p className="card-copy">{labels.noSelectionLabel}</p></section>;
  return (
    <section className="sidebar-card sidebar-card--compact workflow-builder-shell" data-workflow-builder-shell="builder" data-workflow-builder-stage={builderStage} ref={builderRootRef}>
      <WorkbenchWorkflowFocusStrip activeTarget={activeFocusTarget} feedback={policyFeedback} labels={labels} />
      <WorkbenchWorkflowBuilderToolbar draftGraph={selectedGraph} canExportDataset={Boolean(selectedDatasetContract)} canConfigure={canConfigure} canRunDraft={canRunDraft} draftBlockingIssueCount={draftBlockingIssueCount} draftBlockerMessage={draftBlockerMessage} onLocateDraftBlocker={locateDraftBlocker} datasetInputRef={datasetInputRef} graphInputRef={graphInputRef} importNotice={importNotice} setImportNotice={setImportNotice} labels={labels} onDatasetFileChange={handleDatasetFileChange} onExportDataset={exportDraftDatasetContract} onDuplicateLocalWorkflow={duplicateCurrentLocalWorkflow} onExportGraph={exportDraftWorkflowGraph} onDeleteLocalWorkflow={deleteCurrentLocalWorkflow} onGraphFileChange={handleGraphFileChange} onPromoteDraft={promoteCurrentDraft} onRenameLocalWorkflow={renameCurrentLocalWorkflow} onRunCatalog={() => { const workflowId = selectedWorkflow?.id; if (!workflowId) return; onRunWorkflowCatalog(workflowId); }} onRunDraft={runCurrentDraft} onSaveDraft={saveCurrentDraft} selectedWorkflow={selectedWorkflow} />
      <Suspense fallback={null}><WorkflowStudySession language={labels.language}
        source={{ graph: selectedGraph, inputs: parsedDraftInputs.inputArtifacts, valid: canRunDraft }} /></Suspense>
      <nav aria-label={labels.builderPageLabel} className="workflow-builder-stage-tabs">
        {builderStages.map((stage, index) => (
          <button
            aria-pressed={builderStage === stage.id}
            className={builderStage === stage.id ? "workflow-builder-stage-tab workflow-builder-stage-tab--active" : "workflow-builder-stage-tab"}
            data-workflow-builder-stage-target={stage.id}
            key={stage.id}
            onClick={() => setBuilderStage(stage.id)}
            type="button"
          >
            <span>{index + 1}</span>
            <strong>{stage.label}</strong>
          </button>
        ))}
      </nav>
      {builderStage === "topology" && selectedGraph ? (
        <div className="button-row">
          <button type="button" data-workflow-subgraphs="open" aria-haspopup="dialog"
            onClick={() => {
              editorOwner.current = selectedWorkflow ? { id: selectedWorkflow.id, session: openDraft } : null;
              setEditingGraph(selectedGraph);
            }}>
            {groupLabels.open} · {selectedGraph.editor_subgraphs?.length ?? 0}
          </button>
          <ResultEditorButton graph={selectedGraph} panel={selectedGraph.editor_results} language={labels.language}
            labels={groupLabels} onEdit={panel => setDraftGraph(withResultPanel(selectedGraph, panel))} />
        </div>
      ) : null}
      {editingGraph && (
        <Suspense fallback={<div role="status">{groupLabels.open}…</div>}>
          <SubgraphEditor source={editingGraph} language={labels.language} labels={groupLabels} unitLabel={labels.datasetUnitLabel}
            stale={editingGraph !== selectedGraph} inputTexts={draftInputTexts}
            onClose={() => { editorOwner.current = null; setEditingGraph(null); }}
            onApply={(next) => { editorOwner.current = null; setDraftGraph(next); setEditingGraph(null); resetBuilderFocus(); }} />
        </Suspense>)}
      {builderStage === "topology" ? (
        <WorkbenchWorkflowTopologyCard focusRequestToken={focusRequestToken} bridgeRuntimeResult={latestRun?.result ?? null} currentHeatPlaneModel={currentHeatPlaneModel} currentPlaneModel={currentPlaneModel} currentStudyKind={currentStudyKind} focusedEdgeId={focusedEdgeId} focusedNodeId={focusedNodeId} highlightedNodeIds={highlightedNodeIds} highlightedPortKeys={highlightedPortKeys} labels={labels} operatorDescriptors={operatorDescriptors} onAddEdge={topologyActions.addEdge} onAddConnectedNode={topologyActions.addConnectedNode} onInsertTemplateChain={topologyActions.insertTemplateChain} onAddNode={topologyActions.addNode} onAddNodePort={topologyActions.addNodePort} onRemoveEdge={topologyActions.removeEdge} onRemoveNode={topologyActions.removeNode} onRemoveNodePort={topologyActions.removeNodePort} onSyncNodeTemplate={topologyActions.syncNodeTemplate} onUpdateEdge={topologyActions.updateEdge} onUpdateNode={topologyActions.updateNode} onUpdateNodePort={topologyActions.updateNodePort} highlightedEdgeIds={highlightedEdgeIds} selectedEdges={selectedEdges} selectedNodes={selectedNodes} setSystemAlerts={setSystemAlerts} />
      ) : null}
      {builderStage === "control" ? <WorkbenchWorkflowControlFlowPlaneCard labels={labels} operatorDescriptors={operatorDescriptors} selectedEdges={selectedEdges} selectedNodes={selectedNodes} validationIssues={validationIssues} invalidInputCount={parsedDraftInputs.invalidKeys.length} traceFocusBranchNodeId={traceFocusBranchNodeId} traceFocusBranchOutputId={traceFocusBranchOutputId} traceFocusBranchToken={traceFocusBranchToken} onAddConditionNode={() => addControlFlowNode("condition")} onAddMergeNode={() => addControlFlowNode("merge")} onAddNode={topologyActions.addNode} onSyncNodeTemplate={topologyActions.syncNodeTemplate} onInsertControlFlowPlane={insertControlFlowPlaneWithAudit} onSetControlFlowEdge={setControlFlowEdgeWithAudit} /> : null}
      {builderStage === "contracts" ? (
        <>
          <nav aria-label={labels.inputArtifactsTitle} className="workflow-contract-view-tabs" data-workflow-contract-view={contractView}>
            {contractViews.map((view) => (
              <button className={contractView === view.id ? "workflow-contract-view-tab workflow-contract-view-tab--active" : "workflow-contract-view-tab"} data-workflow-contract-view-target={view.id} key={view.id} onClick={() => setContractView(view.id)} title={view.label} type="button">{view.label}</button>
            ))}
          </nav>
          {contractView === "inputs" ? <WorkbenchWorkflowInputArtifactsCard entryInputs={selectedEntryInputs} inputTexts={draftInputTexts} invalidKeys={parsedDraftInputs.invalidKeys} labels={labels} onChangeInputText={updateDraftInputText} selectedNodes={selectedNodes} /> : null}
          {contractView === "storage" ? (
            <>
              <WorkbenchWorkflowDraftCard drafts={savedDrafts} labels={labels} onDeleteDraft={deleteSavedDraft} onLoadDraft={loadSavedDraft} onSaveDraft={saveCurrentDraft} />
              <WorkbenchWorkflowPackageManifestCard importedPackage={importedPackage} labels={labels} recentRunStatus={recentRunStatus} workflow={selectedWorkflow} />
            </>
          ) : null}
        </>
      ) : null}
      {showDeferredPanels && (builderStage === "validation" || (builderStage === "contracts" && contractView !== "inputs" && contractView !== "storage")) ? (
        <WorkbenchWorkflowBuilderDeferredPanelStack
          mode={builderStage}
          contractView={contractView}
          addArtifact={addArtifact} addDatasetAxis={addDatasetAxis} addDatasetValue={addDatasetValue} frontendRuntimeMode={frontendRuntimeMode} labels={labels} latestRun={latestRun}
          focusedArtifactKey={focusedArtifactKey} focusedDatasetValueId={focusedDatasetValueId} focusedEdgeId={focusedEdgeId} focusedNodeId={focusedNodeId} highlightDatasetEditor={highlightDatasetEditor}
          highlightedArtifactKeys={highlightedArtifactKeys} importDiagnostics={importDiagnostics} importedPackage={importedPackage} integrityReport={integrityReport}
          onApplyAllValidationFixes={applyAllValidationFixes} onApplyValidationFix={applyValidationFix} onDeleteSnapshot={deleteSnapshot} onExportPackageInstallReport={exportPackageInstallReport}
          onLocateAuditTarget={locateAuditTarget} onLocateBridgeRuntimeIssue={locateBridgeRuntimeIssue} onLocateImportDiagnostic={locateImportDiagnostic} onLocateIntegrityIssue={locateIntegrityIssue}
          onLocatePackageResidual={locatePackageResidual} onLocateValidationIssue={locateValidationIssue} onReplayAuditEntry={replayAuditEntry} onRepairPackageResidual={repairPackageResidual}
          onRestoreSnapshot={restoreSnapshot} onSaveLocalMetadata={saveCurrentLocalWorkflowMetadata} onScanPackageResiduals={scanPackageResiduals}
          packageResiduals={packageResiduals} protocolAgents={protocolAgents} recentFixSummary={recentFixSummary} removeArtifact={removeArtifact} removeDatasetAxis={removeDatasetAxis} removeSelectedDatasetValue={removeSelectedDatasetValue}
          selectedDatasetContract={selectedDatasetContract} selectedDatasetValue={selectedDatasetValue} selectedDatasetValueId={selectedDatasetValueId} selectedDatasetValues={selectedDatasetValues} selectedEdges={selectedEdges} selectedEntryInputs={selectedEntryInputs} selectedNodes={selectedNodes} selectedOutputArtifacts={selectedOutputArtifacts}
          setSelectedDatasetValueId={setSelectedDatasetValueId} snapshots={savedSnapshots} traceFocusBranchNodeId={traceFocusBranchNodeId} traceFocusBranchOutputId={traceFocusBranchOutputId}
          updateArtifact={updateArtifact} updateDatasetAxis={updateDatasetAxis} updateDatasetValue={updateDatasetValue} updateEdgeDatasetValue={updateEdgeDatasetValue} updateNodePortDatasetValue={updateNodePortDatasetValue}
          validationIssues={validationIssues} workflow={selectedWorkflow}
        />
      ) : null}
    </section>
  );
}
