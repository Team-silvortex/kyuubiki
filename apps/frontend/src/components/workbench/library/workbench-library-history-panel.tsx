"use client";

import { HistoryWorkspaceCard } from "@/components/workbench/library/workbench-history-workspace-card";
import type { JobRow, WorkbenchLibrarySidebarProps } from "@/components/workbench/library/workbench-library-sidebar-types";
import { VirtualList } from "@/components/ui/virtual-list";

type WorkbenchLibraryHistoryPanelProps = Pick<
  WorkbenchLibrarySidebarProps,
  "activeJobId" | "jobCount" | "jobRows" | "labels" | "onOpenHistoryJob" | "selectedProjectId" | "historyRead" | "onRefresh"
> & {
  mode: "jobs" | "results";
};

export function WorkbenchLibraryHistoryPanel({
  activeJobId,
  historyRead,
  onRefresh,
  jobCount,
  jobRows,
  labels,
  mode,
  onOpenHistoryJob,
  selectedProjectId,
}: WorkbenchLibraryHistoryPanelProps) {
  // Scope the shortcut and its counts, not the library users can browse explicitly.
  const inScope = (rows: JobRow[]) =>
    selectedProjectId === null ? rows : rows.filter((row) => row.projectId === selectedProjectId);
  const scopedJobs = inScope(jobRows);
  const scopedJobCount = selectedProjectId === null ? jobCount : scopedJobs.length;
  const resultRows = jobRows.filter((row) => row.hasResult);
  const scopedResults = inScope(resultRows);
  const latestRow = historyRead === "ready" ? (mode === "jobs" ? scopedJobs[0] : scopedResults[0]) : undefined;
  const retry = historyRead === "failed";
  const rows = mode === "jobs" ? jobRows : resultRows;
  const scopeLabel = selectedProjectId === null
    ? labels.workflowCatalogFilterAllLabel
    : `${labels.adminProjectId}: ${selectedProjectId}`;
  const title = mode === "jobs" ? labels.jobWorkspaceTitle : labels.resultWorkspaceTitle;
  const hint = mode === "jobs" ? labels.jobWorkspaceHint : labels.resultWorkspaceHint;
  const actionLabel = mode === "jobs" ? labels.openLatestJob : labels.openLatestResult;
  const panelLabel = mode === "jobs" ? labels.tabs.jobs : labels.tabs.results;
  const metrics =
    mode === "jobs"
      ? [
          { label: labels.tabs.jobs, value: scopedJobCount },
          { label: labels.waitingJobs, value: scopedJobs.filter((row) => !row.hasResult).length },
        ]
      : [
          { label: labels.readyResults, value: scopedResults.length },
          { label: labels.tabs.jobs, value: scopedJobCount },
        ];

  return (
    <>
      <HistoryWorkspaceCard
        title={`${title} · ${scopeLabel}`}
        hint={retry ? labels.refresh + ": " + labels.auditStatusOptions.failed : hint}
        actionLabel={retry ? labels.refresh : historyRead === "reading" ? labels.refresh + "..." : actionLabel}
        actionDisabled={!retry && !latestRow}
        onAction={retry ? onRefresh : () => latestRow && onOpenHistoryJob(latestRow.id)}
        metrics={historyRead === "ready" ? metrics : []}
      />
      <section className="sidebar-card">
        <div className="card-head">
          <h2>{panelLabel} · {labels.workflowCatalogFilterAllLabel}</h2>
          <span>{rows.length}</span>
        </div>
        <VirtualList
          className="history-list"
          items={rows}
          itemHeight={112}
          maxHeight={360}
          emptyState={historyRead === "ready" ? <p className="card-copy">{labels.historyEmpty}</p> : null}
          itemKey={(historyJob) => historyJob.id}
          renderItem={(historyJob) => (
            <button
              className={`history-item${activeJobId === historyJob.id ? " history-item--active" : ""}`}
              data-workbench-history-job-id={historyJob.id}
              onClick={() => onOpenHistoryJob(historyJob.id)}
              type="button"
            >
              <strong className="history-job-id" dir="ltr" title={historyJob.id}>{historyJob.id}</strong>
              <small>{labels.adminProjectId}: <bdi>{historyJob.projectId ?? labels.none}</bdi></small>
              <span>{historyJob.status} · {labels.hasResult}: {historyJob.hasResult ? labels.yes : labels.no}</span>
              {historyJob.statusDetail ? <small>{historyJob.statusDetail}</small> : null}
              <small>
                {labels.updatedAt}: {historyJob.updatedAt}
              </small>
            </button>
          )}
        />
      </section>
    </>
  );
}
