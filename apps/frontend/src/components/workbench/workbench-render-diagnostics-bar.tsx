"use client";

import type { WorkbenchCopy } from "./workbench-copy";
import type { ResultWindowState } from "@/lib/workbench/result-window";
import {
  resolveRenderFallbackMode,
  type ViewportRenderDiagnostics,
  type ViewportRenderMode,
  type ViewportRenderStrategy,
} from "./workbench-render-diagnostics";

type WorkbenchRenderDiagnosticsBarProps = {
  t: WorkbenchCopy;
  diagnostics: ViewportRenderDiagnostics | null;
  resultWindow: ResultWindowState | null;
  renderStrategy: ViewportRenderStrategy;
  onRenderStrategyChange: (strategy: ViewportRenderStrategy) => void;
};

function modeLabel(t: WorkbenchCopy, mode: ViewportRenderMode) {
  return mode === "plane"
    ? t.renderModePlane
    : mode === "space"
      ? t.renderModeSpace
      : mode === "axial"
        ? t.renderModeAxial
        : t.renderModeLine;
}

function fallbackLabel(t: WorkbenchCopy, fallback: ReturnType<typeof resolveRenderFallbackMode>) {
  return fallback === "hybrid"
    ? t.renderFallbackHybrid
    : fallback === "chunked"
      ? t.renderFallbackChunked
      : fallback === "progressive"
        ? t.renderFallbackProgressive
        : t.renderFallbackDirect;
}

function strategyLabel(t: WorkbenchCopy, strategy: ViewportRenderStrategy) {
  return strategy === "full"
    ? t.renderStrategyFull
    : strategy === "progressive"
      ? t.renderStrategyProgressive
      : strategy === "focus"
        ? t.renderStrategyFocus
        : t.renderStrategyAuto;
}

export function WorkbenchRenderDiagnosticsBar({
  t,
  diagnostics,
  resultWindow,
  renderStrategy,
  onRenderStrategyChange,
}: WorkbenchRenderDiagnosticsBarProps) {
  if (!diagnostics) return null;

  const fallback = resolveRenderFallbackMode(diagnostics, Boolean(resultWindow));
  const partial = diagnostics.visibleNodes !== diagnostics.totalNodes ||
    diagnostics.visibleElements !== diagnostics.totalElements;

  return (
    <details className="viewport-render-bar" data-workbench-render-details="true">
      <summary>
        <strong>{t.renderDiagnosticsTitle}</strong>
        {diagnostics.lod?.active && <span>LOD</span>}
        {diagnostics.progressiveActive && <span>{t.renderStatusProgressive}</span>}
        {partial && <span>{diagnostics.visibleNodes}/{diagnostics.totalNodes} {t.nodes} · {diagnostics.visibleElements}/{diagnostics.totalElements} {t.totalElements}</span>}
      </summary>
      <div className="viewport-render-bar__meta">
        <span>
          {t.renderViewportModeLabel}: {modeLabel(t, diagnostics.mode)}
        </span>
        <span>
          {t.renderStatusLabel}: {diagnostics.progressiveActive ? t.renderStatusProgressive : t.renderStatusStable}
        </span>
        <span>
          {t.renderFallbackModeLabel}: {fallbackLabel(t, fallback)}
        </span>
        <span>
          {t.renderStrategyLabel}: {strategyLabel(t, renderStrategy)}
        </span>
        <span>
          {t.renderVisibleLabel}: {diagnostics.visibleNodes}/{diagnostics.totalNodes} {t.nodes} · {diagnostics.visibleElements}/{diagnostics.totalElements} {t.totalElements}
        </span>
        {diagnostics.progressiveActive ? (
          <span>
            {t.renderBatchLabel}: {diagnostics.progressiveBatchSize}
          </span>
        ) : null}
        {diagnostics.lod ? <span>LOD ≤ {diagnostics.lod.nodeBudget} {t.nodes} / {diagnostics.lod.elementBudget} {t.totalElements}</span> : null}
        {resultWindow ? (
          <span>
            {t.chunkSize}: {resultWindow.limit}
          </span>
        ) : null}
      </div>
      <div className="button-row" data-peer-choices="4">
        {(["auto", "full", "progressive", "focus"] as ViewportRenderStrategy[]).map((strategy) => (
          <button
            key={strategy}
            aria-pressed={renderStrategy === strategy}
            className={`ghost-button ghost-button--compact${renderStrategy === strategy ? " ghost-button--active" : ""}`}
            onClick={() => onRenderStrategyChange(strategy)}
            type="button"
          >
            {strategyLabel(t, strategy)}{diagnostics.lod ? " · LOD" : ""}
          </button>
        ))}
      </div>
    </details>
  );
}
