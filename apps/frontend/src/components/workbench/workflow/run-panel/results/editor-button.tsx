"use client";

import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import type { WorkflowGraphDefinition as Graph, WorkflowResultPanel } from "@/lib/api/workflow-types";
import type { Labels } from "../../subgraph/copy";
import type { ConfirmedOutput } from "../model";

const Designer = lazy(() => import("./designer"));

export function ResultEditorButton({ graph, panel, labels, language, disabled, sections, onEdit, onOpen }: {
  graph: Graph;
  panel?: WorkflowResultPanel;
  labels: Labels;
  language?: string;
  disabled?: boolean;
  sections?: ConfirmedOutput[];
  onEdit(panel?: WorkflowResultPanel): void;
  onOpen?(open: boolean): void;
}) {
  const [source, setSource] = useState<Graph | null>(null);
  if (!panel && !graph.nodes.some(n => n.kind === "output" && n.inputs?.length)) return null;
  function close() { setSource(null); onOpen?.(false); }
  return <>
    <button type="button" data-wr-design="" aria-haspopup="dialog" disabled={disabled}
      onClick={() => { setSource(graph); onOpen?.(true); }}>
      {labels.viewName}{!sections && panel ? " · " + panel.items.length : ""}
    </button>
    {source && createPortal(
      <Suspense fallback={<span role="status">{labels.viewName}…</span>}>
        <Designer graph={source} panel={panel} labels={labels} language={language} sections={sections}
          stale={source !== graph || !!disabled} close={close}
          apply={next => { if (source === graph && !disabled) { onEdit(next); close(); } }} />
      </Suspense>, document.body)}
  </>;
}
