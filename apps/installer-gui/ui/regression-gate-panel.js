import { applyDesktopState } from "./shared/tauri-bridge.js";
import { regressionReportSummary } from "./shared/regression-report.js";

export function renderRegressionGateReport(ui, report) {
  const { status, kind, warnings, failures, catalog, reasons } = regressionReportSummary(report);
  applyDesktopState(ui.regressionGateStatus, status, { kind });
  ui.regressionGateSummary.hidden = warnings === null && failures === null;
  ui.regressionGateWarningCount.textContent = String(warnings ?? "");
  ui.regressionGateFailingCount.textContent = String(failures ?? "");
  ui.regressionGateCatalogPath.textContent = catalog;
  ui.regressionGateCatalogPath.hidden = !catalog;
  ui.regressionGateReasons.textContent = reasons.slice(0, 3).join(" | ");
  ui.regressionGateReasons.hidden = !reasons.length;
}
