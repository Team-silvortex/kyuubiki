"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { bindActionMenu } from "../../../../../desktop-shared/src/action-menu";
import type { WorkbenchCopy } from "../workbench-copy";
import { sectionCopy } from "./section-profile-copy";
import { useModelInspection } from "./workbench-model-inspection";
import styles from "./workbench-model-tools.module.css";

export function ModelActionMenu({ name, children }: { name: "model" | "material"; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current) return bindActionMenu(ref.current);
  }, []);
  return <details ref={ref} data-action-menu={name}>
    <summary>···</summary>
    <div>{children}</div>
  </details>;
}

export function ModelSelectionStrip({ t, tree = false }: { t: WorkbenchCopy; tree?: boolean }) {
  const { selection, inspect, openStudio, canBatch, geometryBatch, materialBatch, section, language } = useModelInspection();
  if (selection.kind === "none") return null;
  const title = selection.kind === "multiple" ? (selection.entity === "node" ? t.nodes : t.totalElements)
    : selection.kind === "node" ? t.dragNode : t.memberSelection;
  const fields = selection.kind === "node" ? ["geometry", "load", "support"] as const
    : section?.family === "beam" || section?.family === "thermalBeam" ? ["section"] as const
    : selection.kind === "member" ? ["section", "material"] as const
    : materialBatch && section ? ["geometry", "section", "material"] as const
    : materialBatch ? ["geometry", "material"] as const : geometryBatch ? ["geometry"] as const : [];
  return <div className={styles.strip} data-model-selection={selection.kind}>
    <div className={styles.identity}><span>{title}</span>
      <strong>{"id" in selection ? selection.id : selection.count}</strong>
    </div>
    {fields.length > 0 && (
      <div className={styles.segments} role="group" aria-label={t.properties}>
        {fields.map(field =>
          <button type="button" key={field} data-model-inspect={field} onClick={() => inspect(field)}>{field === "section" ? sectionCopy(language).section : t[field]}</button>)}
      </div>
    )}
    {selection.kind === "multiple" && tree && canBatch && (
      <button className="ghost-button" type="button" data-model-open-studio="" onClick={openStudio}>{t.modelStudioPage}</button>
    )}
  </div>;
}

type WorkbenchModelToolsCardProps = {
  t: WorkbenchCopy;
  title: string;
  status: string;
  hint: string;
  canUndo: boolean;
  canRedo: boolean;
  topology: "planar" | "space" | null;
  draft: number[];
  truss3dLinkMode: boolean;
  onAddNode: () => void;
  onAddBranchNode: () => void;
  onDeleteNode: () => void;
  onToggleMember: () => void;
  onDeleteMember: () => void;
  onToggleLinkMode: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDownload: () => void;
  onSaveForSolver: () => void;
};

export function WorkbenchModelToolsCard({
  t, title, status, hint, canUndo, canRedo, topology, draft, truss3dLinkMode,
  onAddNode, onAddBranchNode, onDeleteNode, onToggleMember, onDeleteMember,
  onToggleLinkMode, onUndo, onRedo, onDownload, onSaveForSolver,
}: WorkbenchModelToolsCardProps) {
  const { selection, key } = useModelInspection();
  const linking = topology === "space" && truss3dLinkMode;
  const single = selection.kind === "node" || selection.kind === "member";
  const pair = draft.length === 2 && draft[0] !== draft[1] && selection.kind === "node" && !linking;
  return (
    <section className="sidebar-card" data-workbench-model-studio="">
      <div className="card-head">
        <h2>{title}</h2>
        <span>{status}</span>
      </div>
      <div className={styles.history}>
        <ModelSelectionStrip t={t} />
        {topology && selection.kind !== "multiple" && (
          <div className={styles.commands}>
            <button className="ghost-button" type="button" data-model-action="add-node" onClick={onAddNode}>{t.addNode}</button>
            {selection.kind === "node" && !linking && (
              <button className="ghost-button" type="button" data-model-action="branch" onClick={onAddBranchNode}>{t.addBranchNode}</button>
            )}
            {topology === "space" && (
              <button className={`ghost-button${linking ? " ghost-button--active" : ""}`} type="button"
                aria-pressed={linking} data-model-action="link-mode" onClick={onToggleLinkMode}>
                {linking ? t.linkModeActive : t.linkMode}
              </button>
            )}
            {pair && (
              <button className="ghost-button" type="button" data-model-action="toggle-member" onClick={onToggleMember}>
                {t.toggleMember} · {draft.join(" ↔ ")}
              </button>
            )}
          </div>
        )}
        <button className="ghost-button" type="button" data-model-action="undo" disabled={!canUndo} onClick={onUndo}>{t.undo}</button>
        <button className="ghost-button" type="button" data-model-action="redo" disabled={!canRedo} onClick={onRedo}>{t.redo}</button>
        <ModelActionMenu key={key} name="model">
          <button type="button" data-model-action="download" onClick={onDownload}>{t.download}</button>
          {topology && single && !linking && <>
            <hr />
            <button type="button" data-menu-danger="" data-model-action={selection.kind === "node" ? "delete-node" : "delete-member"}
              onClick={selection.kind === "node" ? onDeleteNode : onDeleteMember}>
              {selection.kind === "node" ? t.deleteNode : t.deleteMember} · {selection.id}
            </button>
          </>}
        </ModelActionMenu>
      </div>
      <button className="ghost-button" type="button" data-model-action="use" onClick={onSaveForSolver}>{t.saveForSolver}</button>
      {linking || selection.kind === "none" ? <p className="card-copy">{linking ? t.linkModeIdle : topology ? t.selectionHint : hint}</p> : null}
    </section>
  );
}
