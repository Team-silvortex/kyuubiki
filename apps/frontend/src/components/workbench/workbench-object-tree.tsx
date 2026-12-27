"use client";

import { memo, useState } from "react";
import { NodeValue, WorkbenchHierarchy } from "./model/workbench-hierarchy";

type NodeRow = {
  index: number;
  id: string;
  x: number;
  y: number;
  load_y: number;
};

type ElementRow = {
  index: number;
  id: string;
  node_i: number;
  node_j?: number;
  node_k?: number;
  resultValue?: string;
  resultMagnitude?: number;
};

type WorkbenchObjectTreeProps = {
  title: string;
  nodeLabel: string;
  memberLabel: string;
  hint: string;
  geometryLabel?: string;
  resultsLabel?: string;
  sortByLabel?: string;
  diagnosticsLabel: string;
  loadCaseLabel: string;
  nodeJLabel: string;
  nodeKLabel: string;
  elementValueLabel?: string;
  nodeRows: NodeRow[];
  elementRows: ElementRow[];
  isPlane: boolean;
  isTruss: boolean;
  enableElementResultsMode?: boolean;
  nodeIssueCounts: Record<number, number>;
  onSelectNode: (index: number) => void;
  onSelectElement: (index: number) => void;
};

function WorkbenchObjectTreeInner({
  title,
  nodeLabel,
  memberLabel,
  hint,
  geometryLabel,
  resultsLabel,
  sortByLabel,
  diagnosticsLabel,
  loadCaseLabel,
  nodeJLabel,
  nodeKLabel,
  elementValueLabel,
  nodeRows,
  elementRows,
  isPlane,
  isTruss,
  enableElementResultsMode,
  nodeIssueCounts,
  onSelectNode,
  onSelectElement,
}: WorkbenchObjectTreeProps) {
  const [elementTreeMode, setElementTreeMode] = useState<"geometry" | "results">("geometry");
  const [resultSortMode, setResultSortMode] = useState<"index" | "value">("index");
  const showElementResults = Boolean(enableElementResultsMode && elementValueLabel && elementTreeMode === "results");
  const visibleElementRows =
    showElementResults && resultSortMode === "value"
      ? [...elementRows].sort((left, right) => (right.resultMagnitude ?? Number.NEGATIVE_INFINITY) - (left.resultMagnitude ?? Number.NEGATIVE_INFINITY))
      : elementRows;

  return <WorkbenchHierarchy title={title} hint={hint}
    nodes={{
      label: nodeLabel,
      rows: nodeRows,
      layout: isTruss ? "model-tree-node-values" : undefined,
      onPick: onSelectNode,
      columns: <>
        <span>ID</span><span>X</span><span>Y</span>
        <span title={loadCaseLabel}>{isTruss ? "Fy" : loadCaseLabel}</span>
      </>,
      rowClass: node => isTruss && nodeIssueCounts[node.index] > 0 ? "table-like__row--warning" : "",
      render: node => <>
        <strong title={node.id}>
          {isTruss && nodeIssueCounts[node.index] > 0 &&
            <span className="issue-badge" title={diagnosticsLabel}>{nodeIssueCounts[node.index]}</span>}
          {node.id}
        </strong>
        <NodeValue axis="X" value={node.x} />
        <NodeValue axis="Y" value={node.y} />
        <NodeValue axis={isTruss ? "Fy" : loadCaseLabel} value={node.load_y} />
      </>,
    }}
    members={{
      label: memberLabel,
      rows: visibleElementRows,
      onPick: onSelectElement,
      order: showElementResults ? resultSortMode : "geometry",
      layout: "model-tree-spacer" + (showElementResults ? "" : " model-tree-connectivity"),
      toolbar: <>
        {enableElementResultsMode ? (
          <div className="panel-tabs">
            <button className={`panel-tab${elementTreeMode === "geometry" ? " panel-tab--active" : ""}`} onClick={() => setElementTreeMode("geometry")} type="button">
              {geometryLabel ?? "Geometry"}
            </button>
            <button className={`panel-tab${elementTreeMode === "results" ? " panel-tab--active" : ""}`} onClick={() => setElementTreeMode("results")} type="button">
              {resultsLabel ?? "Results"}
            </button>
          </div>
        ) : null}
        {showElementResults ? (
          <div className="button-row">
            <span className="card-copy">{sortByLabel ?? "Sort by"}</span>
            <button className={`ghost-button ghost-button--compact${resultSortMode === "index" ? " ghost-button--active" : ""}`} onClick={() => setResultSortMode("index")} type="button">#</button>
            <button className={`ghost-button ghost-button--compact${resultSortMode === "value" ? " ghost-button--active" : ""}`} onClick={() => setResultSortMode("value")} type="button">
              {elementValueLabel}
            </button>
          </div>
        ) : null}
      </>,
      columns: <>
        <span>ID</span><span>i</span>
        <span title={isPlane ? nodeKLabel : nodeJLabel} aria-label={isPlane ? nodeKLabel : nodeJLabel}>{isPlane ? "k" : "j"}</span>
        {showElementResults && <span title={elementValueLabel}>{elementValueLabel}</span>}
      </>,
      render: element => <>
        <strong>{element.id}</strong>
        <span>{element.node_i}</span>
        <span>{element.node_k ?? element.node_j}</span>
        {showElementResults && <span title={element.resultValue}>{element.resultValue ?? "--"}</span>}
      </>,
    }}
  />;
}

export const WorkbenchObjectTree = memo(WorkbenchObjectTreeInner);
