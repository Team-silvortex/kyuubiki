"use client";
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import type { WorkbenchAlertItem } from "@/components/workbench/workbench-alert-strip";
import { WorkbenchRouteJourney } from "@/components/workbench/workbench-route-journey";
import { WorkbenchPanelPages } from "../workbench-panel-pages";
import { resolveWorkflowRunStatusTone } from "@/lib/api";
import type { JobState, ProtocolAgentDescriptor, WorkflowCatalogEntry, WorkflowOperatorDescriptor, WorkflowOperatorModuleSummary } from "@/lib/api";
import { canPresent, panelOutcome, type RunSource } from "./run-panel/model";
import type { RunCheckpoint } from "./run-panel/journal";
import type { WorkflowSession } from "./workspace";
import "./run-panel/recall.css";
import { catalogRunSource } from "./run-panel/catalog";
import { subgraphLabels } from "./subgraph/copy";
import type { HeatPlaneStudyJobInput, PlaneStudyJobInput, StudyKind } from "@/components/workbench/workbench-types";

import { WorkbenchWorkflowBuilderCard } from "@/components/workbench/workflow/workbench-workflow-builder-card";
import { WorkbenchWorkflowBridgeStatusPill } from "@/components/workbench/workflow/workbench-workflow-bridge-status-pill";
import { getBridgeOverviewNavTooltipProps, getBridgeRunStatusTooltipProps } from "@/components/workbench/workflow/workbench-workflow-bridge-status-tooltips";
import { rankBridgeRuntimeState, resolveBridgeRuntimeFilterState, resolveBridgeRuntimeOverview, summarizeBridgeRuntimeStates } from "@/components/workbench/workflow/workbench-workflow-bridge-runtime-overview";
import {
  buildWorkflowContractHealthRunFeedbackMessage,
  elevateWorkflowContractHealthLabel,
  formatWorkflowContractHealthLabel,
  rankWorkflowContractHealth,
} from "@/components/workbench/workflow/workbench-workflow-contract-health";
import { PINNED_WORKFLOW_IDS } from "@/components/workbench/workflow/workbench-workflow-catalog-highlights";
import { removeStoredLocalWorkflow } from "@/components/workbench/workflow/workbench-workflow-local-storage";
import {
  clearWorkflowBuilderAlert,
  pushWorkflowBuilderAlert,
} from "@/components/workbench/workflow/workbench-workflow-builder-helpers";
import { WorkbenchWorkflowOperatorModuleSummary } from "@/components/workbench/workflow/workbench-workflow-operator-module-summary";
import {
  markWorkflowSurfaceIntent,
  measureWorkflowSurfaceReady,
} from "@/components/workbench/workflow/workbench-workflow-perf";
import { WorkbenchWorkflowCatalogCard } from "@/components/workbench/workflow/workbench-workflow-catalog-card";
import {
  suggestWorkflowCatalogEntries,
} from "@/components/workbench/workflow/workbench-workflow-catalog-search";
import { groupWorkflowCatalogEntriesByDomain } from "@/components/workbench/workflow/workbench-workflow-domain-groups";
import {
  describeWorkflowRunComplexity,
  scoreWorkflowRunComplexity,
} from "@/components/workbench/workflow/workbench-workflow-run-complexity";
import { WorkbenchWorkflowRunTraceCard } from "@/components/workbench/workflow/workbench-workflow-run-trace-card";
import type {
  WorkflowDraftRunner,
  WorkflowRunRecord,
  WorkflowCatalogFilter,
  WorkflowSidebarLabels,
  WorkflowSurfaceTab,
} from "@/components/workbench/workflow/workbench-workflow-types";
import {
  WORKFLOW_CATALOG_RENDER_LIMIT,
  WORKFLOW_RUN_RENDER_LIMIT,
  limitWorkflowCatalogGroups,
} from "@/components/workbench/workflow/workbench-workflow-render-budget";

const WorkflowRunPanel = lazy(() => import("./run-panel/panel"));

type WorkbenchWorkflowSidebarProps = {
  surfaceTab: WorkflowSurfaceTab;
  onSurfaceTabChange: (tab: WorkflowSurfaceTab) => void;
  labels: WorkflowSidebarLabels;
  workflowCatalogEntries: WorkflowCatalogEntry[];
  workflowOperatorDescriptors?: WorkflowOperatorDescriptor[];
  workflowOperatorModules?: WorkflowOperatorModuleSummary[];
  workflowCatalogBusy: boolean;
  selectedWorkflowId: string | null;
  selectedWorkflow: WorkflowCatalogEntry | null;
  currentStudyKind: StudyKind;
  currentHeatPlaneModel: HeatPlaneStudyJobInput;
  currentPlaneModel: PlaneStudyJobInput;
  latestJob: JobState | null;
  latestWorkflowSummary: string | null;
  workflowRuns: WorkflowRunRecord[];
  workflowSession: WorkflowSession;
  protocolAgents: ProtocolAgentDescriptor[];
  frontendRuntimeMode: "orchestrated_gui" | "direct_mesh_gui";
  onRefreshWorkflowCatalog: () => void;
  onSelectWorkflow: (workflowId: string) => void;
  onRunWorkflowCatalog: (workflowId: string) => void;
  onRunWorkflowDraft: WorkflowDraftRunner;
  onOpenWorkflowRun: (jobId: string) => void;
  setSystemAlerts: Dispatch<SetStateAction<WorkbenchAlertItem[]>>;
};

export function WorkbenchWorkflowSidebar({
  surfaceTab,
  onSurfaceTabChange,
  labels,
  workflowCatalogEntries,
  workflowOperatorDescriptors,
  workflowOperatorModules,
  workflowCatalogBusy,
  selectedWorkflowId,
  selectedWorkflow,
  currentStudyKind,
  currentHeatPlaneModel,
  currentPlaneModel,
  latestJob,
  latestWorkflowSummary,
  workflowRuns,
  workflowSession,
  protocolAgents,
  frontendRuntimeMode,
  onRefreshWorkflowCatalog,
  onSelectWorkflow,
  onRunWorkflowCatalog,
  onRunWorkflowDraft,
  onOpenWorkflowRun,
  setSystemAlerts,
}: WorkbenchWorkflowSidebarProps) {
  const latestRun = workflowRuns[0] ?? null;
  const latestRunForSelectedWorkflow = selectedWorkflow ? workflowRuns.find((entry) => entry.workflowId === selectedWorkflow.id) ?? null : null;
  const [visit, setVisit] = useState<{ source: RunSource; current(): boolean; restored?: RunCheckpoint } | null>(null);
  const { journal: workflowJournal, openDraft } = workflowSession;
  const last = useSyncExternalStore(workflowJournal.subscribe, workflowJournal.snapshot, () => null);
  const panel = visit?.current() ? visit.source : null;
  const copy = subgraphLabels(labels.language, labels.subgraphCopy);
  const key = last?.key, attempt = last?.attempt;
  const panelReceipt = useMemo(() => key && attempt ? { key, attempt, outcome: panelOutcome(attempt, workflowRuns) } : null,
    [key, attempt, workflowRuns]);
  const phase = panelReceipt?.outcome.phase;
  function setPanel(source: RunSource | null) {
    setVisit(source ? { source, current: workflowJournal.capture() } : null);
  }
  const [receiptId, setReceiptId] = useState<string>();
  const receiptCard = useRef<HTMLElement>(null);
  useEffect(() => {
    if (surfaceTab !== "runs") { setReceiptId(undefined); return; }
    if (!receiptId) return;
    const frame = requestAnimationFrame(() => {
      receiptCard.current?.focus({ preventScroll: true });
      receiptCard.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [surfaceTab, receiptId]);
  const [panelDraft, setPanelDraft] = useState<RunSource | null>(null);
  useEffect(() => { if (panelDraft) setPanelDraft(null); }, [panelDraft]);
  useEffect(() => { setVisit(null); }, [surfaceTab]);
  const previousLatestRun = latestRun ? workflowRuns.find((entry, index) => index > 0 && entry.workflowId === latestRun.workflowId) ?? null : null;
  const latestRunWorkflow = latestRun ? workflowCatalogEntries.find((entry) => entry.id === latestRun.workflowId) ?? null : null;
  const [catalogFilter, setCatalogFilter] = useState<WorkflowCatalogFilter>("all");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [runsFilter, setRunsFilter] = useState<"all" | "bridge_alerts" | "bridge_drift" | "bridge_missing_runtime">("all");
  const [catalogMessage, setCatalogMessage] = useState<string | null>(null);
  const [builderTraceFocus, setBuilderTraceFocus] = useState<{ nodeId: string; token: number } | null>(null);
  const [builderBranchFocus, setBuilderBranchFocus] = useState<{ nodeId: string; outputId: string; token: number } | null>(null);
  const [builderDatasetFocus, setBuilderDatasetFocus] = useState<{ nodeId: string; portId: string; token: number } | null>(null);
  const deferredCatalogQuery = useDeferredValue(catalogQuery);
  const latestRunByWorkflowId = useMemo(() => {
    const next = new Map<string, WorkflowRunRecord>();
    for (const run of workflowRuns) if (!next.has(run.workflowId)) next.set(run.workflowId, run);
    return next;
  }, [workflowRuns]);
  const workflowById = useMemo(() => new Map(workflowCatalogEntries.map((entry) => [entry.id, entry] as const)), [workflowCatalogEntries]);
  const overviewBridgeSummary = useMemo(() => summarizeBridgeRuntimeStates(workflowCatalogEntries, latestRunByWorkflowId), [latestRunByWorkflowId, workflowCatalogEntries]);
  const operatorModuleSummary = useMemo(
    () =>
      [...(workflowOperatorModules ?? [])].sort((left, right) => {
        const laneDiff = left.lane.localeCompare(right.lane);
        return laneDiff !== 0 ? laneDiff : left.label.localeCompare(right.label);
      }),
    [workflowOperatorModules],
  );
  const latestRunStatusByWorkflowId = useMemo(() => new Map(workflowRuns.map((run) => [run.workflowId, run.status] as const)), [workflowRuns]);
  const sortedWorkflowRuns = useMemo(
    () =>
      [...workflowRuns].sort((left, right) => {
        const bridgeDelta = rankBridgeRuntimeState(resolveBridgeRuntimeFilterState(workflowById.get(right.workflowId), right)) - rankBridgeRuntimeState(resolveBridgeRuntimeFilterState(workflowById.get(left.workflowId), left));
        if (bridgeDelta !== 0) return bridgeDelta;
        const complexityDelta = scoreWorkflowRunComplexity(right) - scoreWorkflowRunComplexity(left);
        if (complexityDelta !== 0) return complexityDelta;
        return right.jobId.localeCompare(left.jobId);
      }),
    [workflowById, workflowRuns],
  );
  const filteredWorkflowRuns = useMemo(() => sortedWorkflowRuns.filter((run) => { const state = resolveBridgeRuntimeFilterState(workflowById.get(run.workflowId), run); return runsFilter === "all" ? true : runsFilter === "bridge_alerts" ? state === "bridge_drift" || state === "bridge_missing_runtime" : state === runsFilter; }), [runsFilter, sortedWorkflowRuns, workflowById]);
  function deleteCatalogLocalWorkflow(workflow: WorkflowCatalogEntry) {
    if (!workflow.local) return;
    if (!removeStoredLocalWorkflow(workflow.local.storage_id)) {
      pushWorkflowBuilderAlert(
        setSystemAlerts,
        "workflow-builder-storage-write-failed",
        labels.storageWriteFailedLabel,
        "warning",
      );
      return;
    }
    clearWorkflowBuilderAlert(setSystemAlerts, "workflow-builder-storage-write-failed");
    onRefreshWorkflowCatalog();
  }
  function openSurfaceTab(tab: WorkflowSurfaceTab) {
    markWorkflowSurfaceIntent(tab);
    onSurfaceTabChange(tab);
  }
  function openRunNodeInBuilder(workflowId: string, nodeId: string) {
    onSelectWorkflow(workflowId);
    setBuilderTraceFocus({ nodeId, token: Date.now() });
    openSurfaceTab("builder");
  }
  function openAuditRun(jobId: string) { onOpenWorkflowRun(jobId); openSurfaceTab("runs"); }
  function openRunBranchInBuilder(workflowId: string, nodeId: string, outputId: string) {
    onSelectWorkflow(workflowId); setBuilderTraceFocus({ nodeId, token: Date.now() }); setBuilderBranchFocus({ nodeId, outputId, token: Date.now() }); openSurfaceTab("builder");
  }
  function openRunLineageInBuilder(run: WorkflowRunRecord, artifactKey: string, nodeId: string) {
    const producer = run.artifactLineage?.find((entry) => entry.artifact_key === artifactKey);
    if (producer) setBuilderDatasetFocus({ nodeId: producer.node_id, portId: producer.port_id, token: Date.now() });
    const branchSource = run.artifactLineage?.find((entry) => entry.artifact_key === artifactKey)?.source_artifacts?.find((source) => source.endsWith(".if_true") || source.endsWith(".if_false"));
    if (branchSource) {
      const lastDot = branchSource.lastIndexOf(".");
      if (lastDot > 0) return openRunBranchInBuilder(run.workflowId, branchSource.slice(0, lastDot), branchSource.slice(lastDot + 1));
    }
    openRunNodeInBuilder(run.workflowId, nodeId);
  }
  const filteredWorkflowCatalogEntries = useMemo(() => {
    const dynamicHealth = (workflow: WorkflowCatalogEntry) =>
      elevateWorkflowContractHealthLabel(
        formatWorkflowContractHealthLabel(workflow.capability_tags ?? workflow.local?.tags),
        latestRunStatusByWorkflowId.get(workflow.id),
      );
    const bridgeRuntimeState = (workflow: WorkflowCatalogEntry) =>
      resolveBridgeRuntimeFilterState(workflow, latestRunByWorkflowId.get(workflow.id));
    const filtered =
      catalogFilter === "local"
        ? workflowCatalogEntries.filter((workflow) => Boolean(workflow.local))
        : catalogFilter === "variants"
          ? workflowCatalogEntries.filter((workflow) => Boolean(workflow.local?.variant_of_workflow_id))
          : catalogFilter === "healthy"
            ? workflowCatalogEntries.filter((workflow) => {
                const health = dynamicHealth(workflow);
                return health === "clean" || health === "manageable";
              })
            : catalogFilter === "needs_review"
              ? workflowCatalogEntries.filter((workflow) => dynamicHealth(workflow) === "needs review")
              : catalogFilter === "bridge_aligned"
                ? workflowCatalogEntries.filter((workflow) => bridgeRuntimeState(workflow) === "bridge_aligned")
                : catalogFilter === "bridge_drift"
                  ? workflowCatalogEntries.filter((workflow) => bridgeRuntimeState(workflow) === "bridge_drift")
                  : catalogFilter === "bridge_missing_runtime"
                    ? workflowCatalogEntries.filter((workflow) => bridgeRuntimeState(workflow) === "bridge_missing_runtime")
              : workflowCatalogEntries;
    const suggestions = suggestWorkflowCatalogEntries(filtered, deferredCatalogQuery.trim());
    const searchScores = new Map(suggestions.map((entry) => [entry.workflow.id, entry.score] as const));
    return suggestions
      .map((entry) => entry.workflow)
      .sort((left, right) => {
      const scoreDiff = (searchScores.get(right.id) ?? 0) - (searchScores.get(left.id) ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      const leftRank = rankWorkflowContractHealth({ ...left, capability_tags: [`contract_health:${dynamicHealth(left) === "needs review" ? "review" : dynamicHealth(left) ?? "manageable"}`] });
      const rightRank = rankWorkflowContractHealth({ ...right, capability_tags: [`contract_health:${dynamicHealth(right) === "needs review" ? "review" : dynamicHealth(right) ?? "manageable"}`] });
      const healthDelta = leftRank - rightRank;
      if (healthDelta !== 0) return healthDelta;
      if (left.local?.promoted_at && right.local?.promoted_at) {
        return right.local.promoted_at.localeCompare(left.local.promoted_at);
      }
      if (left.local?.promoted_at) return -1;
      if (right.local?.promoted_at) return 1;
      return left.name.localeCompare(right.name);
    });
  }, [catalogFilter, deferredCatalogQuery, latestRunByWorkflowId, latestRunStatusByWorkflowId, workflowCatalogEntries]);
  const catalogSearchSuggestions = useMemo(
    () => new Map(suggestWorkflowCatalogEntries(filteredWorkflowCatalogEntries, deferredCatalogQuery.trim()).map((entry) => [entry.workflow.id, entry] as const)),
    [deferredCatalogQuery, filteredWorkflowCatalogEntries],
  );
  const groupedWorkflowCatalogEntries = useMemo(
    () => groupWorkflowCatalogEntriesByDomain(filteredWorkflowCatalogEntries),
    [filteredWorkflowCatalogEntries],
  );
  const pinnedWorkflowCatalogEntries = useMemo(
    () =>
      PINNED_WORKFLOW_IDS.map((workflowId) =>
        filteredWorkflowCatalogEntries.find((entry) => entry.id === workflowId),
      ).filter(Boolean) as WorkflowCatalogEntry[],
    [filteredWorkflowCatalogEntries],
  );
  const pinnedWorkflowIdSet = useMemo(
    () => new Set(pinnedWorkflowCatalogEntries.map((entry) => entry.id)),
    [pinnedWorkflowCatalogEntries],
  );
  const unpinnedWorkflowGroups = useMemo(
    () =>
      groupedWorkflowCatalogEntries
        .map((group) => ({
          ...group,
          entries: group.entries.filter((entry) => !pinnedWorkflowIdSet.has(entry.id)),
        }))
        .filter((group) => group.entries.length > 0),
    [groupedWorkflowCatalogEntries, pinnedWorkflowIdSet],
  );
  const renderedPinnedWorkflowCatalogEntries = pinnedWorkflowCatalogEntries.slice(0, WORKFLOW_CATALOG_RENDER_LIMIT);
  const renderedUnpinnedWorkflowGroups = limitWorkflowCatalogGroups(unpinnedWorkflowGroups, renderedPinnedWorkflowCatalogEntries);
  const receipt = receiptId && filteredWorkflowRuns.find(run => run.jobId === receiptId);
  const renderedWorkflowRuns = (receipt
    ? [receipt, ...filteredWorkflowRuns.filter(run => run !== receipt)] : filteredWorkflowRuns
  ).slice(0, WORKFLOW_RUN_RENDER_LIMIT);

  function renderWorkflowCard(workflow: WorkflowCatalogEntry) {
    const publicGraph = canPresent(workflow.graph) ? workflow.graph : null;
    const contractHealth = elevateWorkflowContractHealthLabel(
      formatWorkflowContractHealthLabel(workflow.capability_tags ?? workflow.local?.tags),
      latestRunStatusByWorkflowId.get(workflow.id),
    );
    const bridgeRuntimeOverview = resolveBridgeRuntimeOverview(workflow, latestRunByWorkflowId.get(workflow.id));

    return (
      <WorkbenchWorkflowCatalogCard
        activeQuery={catalogQuery}
        bridgeRuntimeSummary={bridgeRuntimeOverview?.summary ?? null}
        bridgeRuntimeTone={bridgeRuntimeOverview?.tone ?? null}
        contractHealth={contractHealth}
        isSelected={selectedWorkflowId === workflow.id}
        key={workflow.id}
        labels={labels}
        matchSummary={catalogSearchSuggestions.get(workflow.id)?.matchSummary}
        panelLabel={publicGraph ? copy.runNow : undefined}
        onDelete={workflow.local ? () => deleteCatalogLocalWorkflow(workflow) : undefined}
        onRun={() => {
          if (publicGraph) {
            setPanel(catalogRunSource(workflow, publicGraph));
            return;
          }
          setCatalogMessage(
            buildWorkflowContractHealthRunFeedbackMessage(
              workflow.name,
              workflow.capability_tags ?? workflow.local?.tags,
              latestRunStatusByWorkflowId.get(workflow.id),
            ),
          );
          onRunWorkflowCatalog(workflow.id);
        }}
        onSelectForBuilder={() => {
          onSelectWorkflow(workflow.id);
          onSurfaceTabChange("builder");
        }}
        searchScore={catalogSearchSuggestions.get(workflow.id)?.score ?? null}
        workflow={workflow}
      />
    );
  }
  useEffect(() => {
    if (typeof window === "undefined") return;
    let disposed = false;
    const handle = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (!disposed) measureWorkflowSurfaceReady(surfaceTab);
      });
    });
    return () => {
      disposed = true;
      window.cancelAnimationFrame(handle);
    };
  }, [surfaceTab, latestRun?.jobId, filteredWorkflowCatalogEntries.length]);

  return (
    <>
    {visit && panel && <Suspense fallback={<div role="status">{labels.statusBusyLabel}…</div>}>
      <WorkflowRunPanel source={panel} current={visit.current} restored={visit.restored} receipt={panelReceipt}
        labels={labels} busy={workflowCatalogBusy} operators={workflowOperatorDescriptors}
        catalog={workflowCatalogEntries}
        submitRun={frame => workflowJournal.submit(frame, workflowRuns, onRunWorkflowDraft)}
        present={workflowJournal.present}
        stale={!workflowCatalogEntries.includes(panel.workflow) ||
          (panel.origin === "draft" && panel.workflow !== selectedWorkflow)}
        close={() => setPanel(null)}
        history={id => {
          setPanel(null);
          setRunsFilter("all");
          setReceiptId(id);
          openSurfaceTab("runs");
        }}
        edit={(graph, texts) => {
          if ((visit.restored || panel.origin === "catalog") && workflowSession.hasDraft() &&
              !window.confirm(copy.replaceRunDraft)) return;
          if (!visit.current()) return;
          setBuilderTraceFocus(null);
          setBuilderBranchFocus(null);
          setBuilderDatasetFocus(null);
          setPanelDraft({ ...panel, graph, texts });
          setPanel(null);
          onSelectWorkflow(panel.workflow.id);
          openSurfaceTab("builder");
        }} />
    </Suspense>}
    <WorkbenchPanelPages
      data-workbench-workflow-surface={surfaceTab}
      data-workbench-workflow-runs-filter={runsFilter}
      pageKey={surfaceTab}
      navigation={surfaceTab === "overview" ? (
        <div className="panel-tabs panel-tabs--overview">
          <button
            className="panel-tab panel-tab--active"
            data-workflow-surface-tab="overview"
            onClick={() => openSurfaceTab("overview")}
            type="button"
          >
            {labels.overviewPageLabel}
          </button>
        </div>
      ) : (
        <div className="panel-tabs panel-tabs--editor">
          <button className="panel-tab" data-workflow-surface-tab="overview" onClick={() => openSurfaceTab("overview")} type="button">
            {labels.overviewPageLabel}
          </button>
          <button className={`panel-tab${surfaceTab === "catalog" ? " panel-tab--active" : ""}`} data-workflow-surface-tab="catalog" onClick={() => openSurfaceTab("catalog")} type="button">
            {labels.catalogPageLabel}
          </button>
          <button className={`panel-tab${surfaceTab === "builder" ? " panel-tab--active" : ""}`} data-workflow-surface-tab="builder" onClick={() => openSurfaceTab("builder")} type="button">
            {labels.builderPageLabel}
          </button>
          <button className={`panel-tab${surfaceTab === "runs" ? " panel-tab--active" : ""}`} data-workflow-surface-tab="runs" onClick={() => openSurfaceTab("runs")} type="button">
            {labels.runsPageLabel}
          </button>
        </div>
      )}>
      {last && phase && <button type="button" className="wr-recall" data-wr-resume="" data-phase={phase}
        title={last.attempt.id} aria-haspopup="dialog" lang={labels.language}
        dir={/^(ar|fa|he|ur)(?:[-_]|$)/i.test(labels.language ?? "") ? "rtl" : "ltr"}
        onClick={() => {
          if (workflowJournal.snapshot() === last)
            setVisit({ source: last.source, current: last.current, restored: last });
        }}>
        <span>{copy.reopenRun}</span><bdi>{last.source.graph.name || last.source.workflow.name}</bdi>
        <small>{{ pending: copy.trialProgress, completed: copy.trialDone, failed: copy.trialBad,
          unconfirmed: copy.trialUnknown }[phase]}</small>
      </button>}
      {surfaceTab === "overview" ? (
        <>
          <WorkbenchRouteJourney
            steps={[
              {
                id: "catalog",
                title: labels.catalogPageLabel,
                hint: labels.catalogHint,
                automation: { "data-workflow-surface-tab": "catalog" },
                onOpen: () => openSurfaceTab("catalog"),
              },
              {
                id: "builder",
                title: labels.builderPageLabel,
                hint: labels.builderHint,
                automation: { "data-workflow-surface-tab": "builder" },
                onOpen: () => openSurfaceTab("builder"),
              },
              {
                id: "runs",
                title: labels.runsPageLabel,
                hint: labels.runsHint,
                automation: { "data-workflow-surface-tab": "runs" },
                onOpen: () => openSurfaceTab("runs"),
              },
            ]}
          />
          <section className="sidebar-card sidebar-card--compact runtime-overview-card">
            <div className="card-head">
              <h2>{labels.sectionTitle}</h2>
              <span className={`status-pill status-pill--${workflowCatalogBusy ? "watch" : "good"}`}>
                {workflowCatalogBusy ? labels.statusBusyLabel : labels.statusReadyLabel}
              </span>
            </div>
            {selectedWorkflow ? (
              <>
                <p className="card-copy">{selectedWorkflow.name}</p>
                <div className="sidebar-list">
                <div className="sidebar-list__row">
                  <span>{labels.runsPageLabel}</span>
                  <strong>{latestRun?.status ?? "--"}</strong>
                </div>
                <div className="sidebar-list__row">
                  <span>{labels.overviewBridgeStatusLabel}</span>
                  <strong style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}><button {...getBridgeOverviewNavTooltipProps("aligned")} onClick={() => { setCatalogFilter("bridge_aligned"); openSurfaceTab("catalog"); }} style={{ all: "unset", cursor: "pointer" }} type="button"><WorkbenchWorkflowBridgeStatusPill mode="summary" summary={String(overviewBridgeSummary.aligned)} tone="good" tooltipProps={getBridgeOverviewNavTooltipProps("aligned")} /></button><button {...getBridgeOverviewNavTooltipProps("drift")} onClick={() => { setCatalogFilter("bridge_drift"); openSurfaceTab("catalog"); }} style={{ all: "unset", cursor: "pointer" }} type="button"><WorkbenchWorkflowBridgeStatusPill mode="summary" summary={String(overviewBridgeSummary.drift)} tone="watch" tooltipProps={getBridgeOverviewNavTooltipProps("drift")} /></button><button {...getBridgeOverviewNavTooltipProps("missing-runtime")} onClick={() => { setRunsFilter("bridge_missing_runtime"); openSurfaceTab("runs"); }} style={{ all: "unset", cursor: "pointer" }} type="button"><WorkbenchWorkflowBridgeStatusPill mode="summary" summary={String(overviewBridgeSummary.missing)} tone="risk" tooltipProps={getBridgeOverviewNavTooltipProps("missing-runtime")} /></button></strong>
                </div>
                </div>
              </>
            ) : <p className="card-copy">{labels.overviewHint}</p>}
          </section>
        </>
      ) : null}

      {surfaceTab === "catalog" ? (
        <section className="sidebar-card sidebar-card--compact">
          <div className="card-head">
            <h2>{labels.catalogTitle}</h2>
          </div>
          <p className="card-copy">{labels.catalogHint}</p>
          {catalogMessage ? <p className="card-copy">{catalogMessage}</p> : null}
          <WorkbenchWorkflowOperatorModuleSummary modules={operatorModuleSummary} />
          <label>
            <span>{labels.catalogSearchLabel}</span>
            <input
              data-workflow-catalog-search="query"
              onChange={(event) => setCatalogQuery(event.target.value)}
              placeholder={labels.catalogSearchPlaceholder}
              type="search"
              value={catalogQuery}
            />
          </label>
          <div className="button-row button-row--adaptive">
            <button onClick={() => setCatalogFilter("all")} type="button">{labels.catalogFilterAllLabel}</button>
            <button onClick={() => setCatalogFilter("local")} type="button">{labels.catalogFilterLocalLabel}</button>
            <button onClick={() => setCatalogFilter("variants")} type="button">{labels.catalogFilterVariantsLabel}</button>
            <button onClick={() => setCatalogFilter("healthy")} type="button">{labels.catalogFilterHealthyLabel}</button>
            <button onClick={() => setCatalogFilter("needs_review")} type="button">{labels.catalogFilterNeedsReviewLabel}</button>
            <button onClick={() => setCatalogFilter("bridge_aligned")} type="button">{labels.catalogFilterBridgeAlignedLabel}</button>
            <button onClick={() => setCatalogFilter("bridge_drift")} type="button">{labels.catalogFilterBridgeDriftLabel}</button>
            <button onClick={() => setCatalogFilter("bridge_missing_runtime")} type="button">{labels.catalogFilterBridgeMissingRuntimeLabel}</button>
            <button onClick={onRefreshWorkflowCatalog} type="button">{labels.refreshLabel}</button>
          </div>
          {filteredWorkflowCatalogEntries.length === 0 ? <p className="card-copy">{catalogQuery.trim() ? labels.catalogSearchEmptyLabel : labels.emptyCatalogLabel}</p> : null}
          {pinnedWorkflowCatalogEntries.length > 0 ? (
            <div className="sidebar-stack">
              <div className="sidebar-list__row">
                <span>{labels.templateChainPinnedLabel}</span>
                <strong>{pinnedWorkflowCatalogEntries.length}</strong>
              </div>
              <div className="runtime-overview-grid">
                {renderedPinnedWorkflowCatalogEntries.map(renderWorkflowCard)}
              </div>
            </div>
          ) : null}
          {renderedUnpinnedWorkflowGroups.map((group) => (
            <div className="sidebar-stack" key={group.key}>
              <div className="sidebar-list__row">
                <span>{group.label}</span>
                <strong>{group.entries.length}</strong>
              </div>
              <div className="runtime-overview-grid">
                {group.entries.map(renderWorkflowCard)}
              </div>
            </div>
          ))}
          {filteredWorkflowCatalogEntries.length > WORKFLOW_CATALOG_RENDER_LIMIT ? <p className="card-copy">Showing {WORKFLOW_CATALOG_RENDER_LIMIT} of {filteredWorkflowCatalogEntries.length} matches. Refine search or filters to narrow the list.</p> : null}
        </section>
      ) : null}

      {surfaceTab === "builder" ? (
        <WorkbenchWorkflowBuilderCard
          catalog={workflowCatalogEntries}
          currentHeatPlaneModel={currentHeatPlaneModel}
          currentPlaneModel={currentPlaneModel}
          currentStudyKind={currentStudyKind}
          labels={labels}
          operatorDescriptors={workflowOperatorDescriptors}
          protocolAgents={protocolAgents}
          frontendRuntimeMode={frontendRuntimeMode}
          recentRunStatus={selectedWorkflow ? latestRunStatusByWorkflowId.get(selectedWorkflow.id) ?? null : null}
          latestRun={latestRunForSelectedWorkflow}
          onRefreshWorkflowCatalog={onRefreshWorkflowCatalog}
          onRunWorkflowCatalog={id => {
            if (selectedWorkflow?.id === id && canPresent(selectedWorkflow.graph)) {
              setPanel(catalogRunSource(selectedWorkflow, selectedWorkflow.graph));
            } else onRunWorkflowCatalog(id);
          }}
          onRunWorkflowDraft={onRunWorkflowDraft}
          openDraft={openDraft}
          panelDraft={panelDraft}
          onConfigureDraft={(graph, texts) => {
            if (!selectedWorkflow || !canPresent(graph)) return false;
            setPanel({ workflow: selectedWorkflow, graph, texts, origin: "draft" });
            return true;
          }}
          setSystemAlerts={setSystemAlerts}
          selectedWorkflow={selectedWorkflow}
          traceFocusNodeId={builderTraceFocus?.nodeId ?? null}
          traceFocusToken={builderTraceFocus?.token}
          traceFocusBranchNodeId={builderBranchFocus?.nodeId ?? null}
          traceFocusBranchOutputId={builderBranchFocus?.outputId ?? null}
          traceFocusBranchToken={builderBranchFocus?.token}
          traceFocusDatasetNodeId={builderDatasetFocus?.nodeId ?? null}
          traceFocusDatasetPortId={builderDatasetFocus?.portId ?? null}
          traceFocusDatasetToken={builderDatasetFocus?.token}
          onLocateAuditTarget={(target) => { if (target.kind === "run") openAuditRun(target.jobId); }}
        />
      ) : null}

      {surfaceTab === "runs" ? (
        <section className="sidebar-card sidebar-card--compact">
          <div className="card-head">
            <h2>{labels.runsPageLabel}</h2>
          </div>
          <p className="card-copy">{labels.runsHint}</p>
          {latestJob ? (
            <div className="sidebar-list">
              <div className="sidebar-list__row">
                <span>{labels.progressLabel}</span>
                <strong>{Math.round((latestJob.progress ?? 0) * 100)}%</strong>
              </div>
              <div className="sidebar-list__row">
                <span>{labels.currentNodeLabel}</span>
                <strong>{latestRun?.currentNode ?? "--"}</strong>
              </div>
              <div className="sidebar-list__row">
                <span>{labels.latestSummaryLabel}</span>
                <strong>{latestWorkflowSummary ?? "--"}</strong>
              </div>
            </div>
          ) : null}
          {latestRun ? <WorkbenchWorkflowRunTraceCard labels={labels} onSelectBranch={(nodeId, outputId) => openRunBranchInBuilder(latestRun.workflowId, nodeId, outputId)} onSelectLineage={(entry) => openRunLineageInBuilder(latestRun, entry.artifact_key, entry.node_id)} onSelectNode={(nodeId) => openRunNodeInBuilder(latestRun.workflowId, nodeId)} operatorDescriptors={workflowOperatorDescriptors} previousRun={previousLatestRun} run={latestRun} workflow={latestRunWorkflow} /> : null}
          <div className="button-row button-row--adaptive" data-workflow-runs-filter-row="actions">
            <button onClick={() => setRunsFilter("all")} type="button">{labels.catalogFilterAllLabel}</button><button onClick={() => setRunsFilter("bridge_alerts")} type="button">{labels.runsFilterBridgeAlertsLabel}</button><button onClick={() => setRunsFilter("bridge_drift")} type="button">{labels.catalogFilterBridgeDriftLabel}</button><button onClick={() => setRunsFilter("bridge_missing_runtime")} type="button">{labels.catalogFilterBridgeMissingRuntimeLabel}</button>
          </div>
          {filteredWorkflowRuns.length === 0 ? <p className="card-copy">{labels.emptyRunsLabel}</p> : null}
          <div className="runtime-overview-grid">
            {renderedWorkflowRuns.map((run) => (
              <section
                className="sidebar-card sidebar-card--compact runtime-overview-card"
                data-workflow-run-id={run.jobId}
                data-workflow-run-status={run.status}
                data-workflow-run-workflow-id={run.workflowId}
                ref={run === receipt ? receiptCard : undefined}
                tabIndex={run === receipt ? -1 : undefined}
                key={run.jobId}
              >
                <div className="card-head">
                  <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                    <h2>{run.workflowId}</h2>
                    <code dir="ltr">{run.jobId}</code>
                  </div>
                  <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {describeWorkflowRunComplexity(run).map((tag) => (
                      <span className={`status-pill status-pill--${tag.tone}`} key={`${run.jobId}:${tag.label}`}>{tag.label}</span>
                    ))}
                    {run.pollingState === "detached" ? <span className="status-pill status-pill--watch">detached</span> : null}
                    <span className={`status-pill status-pill--${resolveWorkflowRunStatusTone(run.status, run.pollingState, run.statusDetail)}`}>{run.status}</span>
                  </div>
                </div>
                {(() => {
                  const bridgeRuntimeOverview = resolveBridgeRuntimeOverview(workflowById.get(run.workflowId), run);
                  return bridgeRuntimeOverview ? (
                    <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.45rem" }}>
                      <WorkbenchWorkflowBridgeStatusPill mode="run" summary={`bridge ${bridgeRuntimeOverview.summary}`} tone={bridgeRuntimeOverview.tone} />
                    </div>
                  ) : null;
                })()}
                <div className="sidebar-list">
                  <div className="sidebar-list__row">
                    <span>{labels.progressLabel}</span>
                    <strong>{Math.round(run.progress * 100)}%</strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>{labels.currentNodeLabel}</span>
                    <strong>{run.currentNode ?? "--"}</strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>{labels.latestSummaryLabel}</span>
                    <strong>{run.summary ?? "--"}</strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>skipped</span>
                    <strong>{run.traceSummary?.skippedNodeRunCount ?? run.skippedNodes?.length ?? 0}</strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>branches</span>
                    <strong>{run.traceSummary?.branchDecisionCount ?? run.branchDecisions?.length ?? 0}</strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>node runs</span>
                    <strong>
                      {run.traceSummary
                        ? `${run.traceSummary.completedNodeRunCount}/${run.traceSummary.skippedNodeRunCount}`
                        : run.nodeRuns?.length ?? 0}
                    </strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>events</span>
                    <strong>{run.traceSummary?.progressEventCount ?? 0}</strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>phase</span>
                    <strong>{run.traceSummary?.latestProgressLabel ?? "--"}</strong>
                  </div>
                  <div className="sidebar-list__row">
                    <span>lineage</span>
                    <strong>
                      {run.traceSummary
                        ? `${run.traceSummary.rootArtifactCount}/${run.traceSummary.derivedArtifactCount}`
                        : `${run.artifactLineage?.filter((entry) => (entry.source_artifacts?.length ?? 0) === 0).length ?? 0}/${run.artifactLineage?.filter((entry) => (entry.source_artifacts?.length ?? 0) > 0).length ?? 0}`}
                    </strong>
                  </div>
                </div>
                <div className="button-row">
                  <button onClick={() => onOpenWorkflowRun(run.jobId)} type="button">
                    {labels.openRunLabel}
                  </button>
                </div>
              </section>
            ))}
          </div>
          {filteredWorkflowRuns.length > WORKFLOW_RUN_RENDER_LIMIT ? <p className="card-copy">Showing {WORKFLOW_RUN_RENDER_LIMIT} of {filteredWorkflowRuns.length} runs. Use bridge filters to narrow the list.</p> : null}
        </section>
      ) : null}
    </WorkbenchPanelPages>
    </>
  );
}
