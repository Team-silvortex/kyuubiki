import { regressionReportCopy, regressionReportSummary } from "./shared/regression-report.js";
import { renderHubLocalizationPanel } from "./hub-localization-panel.js";

function formatRegressionNumber(value, digits = 3) {
  return Number(value).toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatRegressionInteger(value) {
  return Math.round(Number(value)).toLocaleString();
}

function regressionStatusText(copy, status) {
  const guides = copy.guides;
  switch (status) {
    case "within_baseline":
      return guides.regressionStatusWithinBaseline;
    case "regressed":
      return guides.regressionStatusRegressed;
    case "baseline_only":
    default:
      return guides.regressionStatusBaselineOnly;
  }
}

function regressionStatusNote(copy, status) {
  const guides = copy.guides;
  switch (status) {
    case "within_baseline":
      return guides.regressionNoteWithinBaseline;
    case "regressed":
      return guides.regressionNoteRegressed;
    case "baseline_only":
    default:
      return guides.regressionNoteBaselineOnly;
  }
}

function regressionStateKind(status) {
  switch (status) {
    case "within_baseline":
      return "health";
    case "regressed":
      return "danger";
    case "baseline_only":
    default:
      return "activity";
  }
}

export function renderGuidesPanelCopy(params) {
  const { elements, copy, activeLanguage, setText } = params;
  const gate = regressionReportCopy(activeLanguage);
  setText(elements.guidesGateTitle, gate.title);
  setText(elements.guidesGateWarnings, gate.warnings);
  setText(elements.guidesGateFailures, gate.failures);
  if (params.report || elements.guidesGateStatusValue?.dataset?.verdict) {
    renderRegressionGateReport(params);
  }
  setText(elements.guidesPrimaryLabel, copy.guides.primaryLabel);
  setText(elements.guidesDocsTitle, copy.guides.docsTitle);
  setText(elements.guidesDocsCopy, copy.guides.docsCopy);
  setText(elements.guidesCurrentTitle, copy.guides.currentTitle);
  setText(elements.guidesCurrentCopy, copy.guides.currentCopy);
  setText(elements.guidesOperationsTitle, copy.guides.operationsTitle);
  setText(elements.guidesOperationsCopy, copy.guides.operationsCopy);
  setText(elements.guidesTroubleshootingTitle, copy.guides.troubleshootingTitle);
  setText(elements.guidesTroubleshootingCopy, copy.guides.troubleshootingCopy);
  setText(elements.guidesAccuracyLabel, copy.guides.accuracyLabel);
  setText(elements.guidesAccuracyPlanTitle, copy.guides.accuracyPlanTitle);
  setText(elements.guidesAccuracyPlanCopy, copy.guides.accuracyPlanCopy);
  setText(elements.guidesAccuracyBaselinesTitle, copy.guides.accuracyBaselinesTitle);
  setText(elements.guidesAccuracyBaselinesCopy, copy.guides.accuracyBaselinesCopy);
  setText(elements.guidesDirectMeshTitle, copy.guides.directMeshTitle);
  setText(elements.guidesDirectMeshCopy, copy.guides.directMeshCopy);
  setText(elements.guidesRegressionTitle, copy.guides.regressionTitle);
  setText(elements.guidesRegressionElapsedLabel, copy.guides.regressionElapsedLabel);
  setText(elements.guidesRegressionRssLabel, copy.guides.regressionRssLabel);
  setText(elements.guidesRegressionRepeatLabel, copy.guides.regressionRepeatLabel);
  setText(elements.guidesRegressionNetworkLabel, copy.guides.regressionNetworkLabel);
  setText(elements.guidesRegressionLatestLabel, copy.guides.regressionLatestLabel);
  setText(elements.guidesRegressionBaselinePathLabel, copy.guides.regressionBaselinePathLabel);
  setText(elements.guidesRegressionOutputPathLabel, copy.guides.regressionOutputPathLabel);
  setText(elements.guidesRegressionBaselineTitle, copy.guides.regressionBaselineTitle);
  setText(elements.guidesRegressionBaselineCopy, copy.guides.regressionBaselineCopy);
  setText(elements.guidesRegressionOutputTitle, copy.guides.regressionOutputTitle);
  setText(elements.guidesRegressionOutputCopy, copy.guides.regressionOutputCopy);
  renderHubLocalizationPanel({
    elements,
    copy,
    activeLanguage,
    setText,
  });
}

export function renderDirectMeshRegressionSnapshot(params) {
  const { elements, snapshot, copy, applyDesktopState } = params;
  if (params.loadError) {
    renderDirectMeshRegressionLoadError(params);
    return;
  }
  if (!snapshot) return;

  if (elements.guidesRegressionElapsedValue) {
    elements.guidesRegressionElapsedValue.textContent = `${formatRegressionNumber(snapshot.baseline_mean_elapsed_s)} s`;
  }
  if (elements.guidesRegressionRssValue) {
    elements.guidesRegressionRssValue.textContent = `${formatRegressionInteger(snapshot.baseline_mean_rss_kib)} KiB`;
  }
  if (elements.guidesRegressionRepeatValue) {
    elements.guidesRegressionRepeatValue.textContent = String(snapshot.repeat);
  }
  if (elements.guidesRegressionNetworkValue) {
    elements.guidesRegressionNetworkValue.textContent = snapshot.docker_run_network;
  }
  if (elements.guidesRegressionBaselinePath) {
    elements.guidesRegressionBaselinePath.textContent = snapshot.baseline_path;
  }
  if (elements.guidesRegressionOutputPath) {
    elements.guidesRegressionOutputPath.textContent = snapshot.output_root;
  }
  if (elements.guidesRegressionLatestValue) {
    const latestText = snapshot.latest_exists && snapshot.latest_mean_elapsed_s != null
      ? `${formatRegressionNumber(snapshot.latest_mean_elapsed_s)} s`
      : "--";
    elements.guidesRegressionLatestValue.textContent = latestText;
  }
  if (elements.guidesRegressionStatusValue) {
    applyDesktopState(
      elements.guidesRegressionStatusValue,
      regressionStatusText(copy, snapshot.status),
      { kind: regressionStateKind(snapshot.status) },
    );
  }
  if (elements.guidesRegressionNote) {
    const generatedAt = snapshot.latest_exists && snapshot.latest_generated_at
      ? ` Latest summary: ${snapshot.latest_generated_at}.`
      : "";
    const elapsedDelta = snapshot.latest_exists && snapshot.elapsed_delta_pct != null
      ? ` Elapsed delta: ${formatRegressionNumber(snapshot.elapsed_delta_pct, 2)}%.`
      : "";
    const rssDelta = snapshot.latest_exists && snapshot.rss_delta_pct != null
      ? ` RSS delta: ${formatRegressionNumber(snapshot.rss_delta_pct, 2)}%.`
      : "";
    elements.guidesRegressionNote.textContent =
      `${regressionStatusNote(copy, snapshot.status)}${generatedAt}${elapsedDelta}${rssDelta}`;
  }
}

export function renderRegressionGateReport({ elements, report, applyDesktopState, copy, activeLanguage }) {
  const { status, kind, warnings, failures, total, catalog, reasons } = regressionReportSummary(report);
  if (elements.guidesGateStatusValue) {
    const labels = regressionReportCopy(activeLanguage);
    const verdict = status === "fail" ? [labels.failures, failures]
      : status === "warn" ? [labels.warnings, warnings]
      : status === "pass" ? [copy.panels.status.healthy]
      : [copy.panels.status.missing];
    elements.guidesGateStatusValue.dataset.verdict = status;
    applyDesktopState(elements.guidesGateStatusValue, verdict.filter(Boolean).join(" "), { kind });
  }
  if (elements.guidesGateWarningCount) elements.guidesGateWarningCount.textContent = String(warnings ?? "");
  if (elements.guidesGateFailingCount) elements.guidesGateFailingCount.textContent = String(failures ?? "");
  if (elements.guidesGateLaneCount) elements.guidesGateLaneCount.textContent = String(total ?? "");
  if (elements.guidesGateCatalogPath) elements.guidesGateCatalogPath.textContent = catalog;
  if (elements.guidesGateReasons) elements.guidesGateReasons.textContent = reasons.slice(0, 4).join(" | ");
}

function renderDirectMeshRegressionLoadError({ elements, copy, loadError, applyDesktopState }) {
  for (const node of [
    elements.guidesRegressionElapsedValue, elements.guidesRegressionRssValue, elements.guidesRegressionRepeatValue,
    elements.guidesRegressionNetworkValue, elements.guidesRegressionLatestValue, elements.guidesRegressionBaselinePath,
    elements.guidesRegressionOutputPath,
  ]) {
    if (node) node.textContent = "";
  }
  if (elements.guidesRegressionStatusValue) {
    applyDesktopState(
      elements.guidesRegressionStatusValue,
      copy.panels.status.failed,
      { kind: "danger" },
    );
  }
  if (elements.guidesRegressionNote) elements.guidesRegressionNote.textContent = loadError;
}

export async function loadRegressionGateReportPanel(params) {
  const { applyDesktopState, elements, hubCopy, invokeTauri, state } = params;
  try {
    state.regressionGateReport = await invokeTauri("hub_regression_gate_report");
  } catch {
    state.regressionGateReport = null;
  }
  renderRegressionGateReport({
    elements, report: state.regressionGateReport, applyDesktopState,
    activeLanguage: state.language, copy: hubCopy(),
  });
  return state.regressionGateReport;
}
