"use client";

import { useState } from "react";
import { ModelNumberField } from "./model-number-field";
import type {
  InspectorLabels, TrussNodeSelection, Truss3dNodeSelection, TrussElementSelection, WorkbenchInspectorProps,
} from "../workbench-inspector-types";
import type { HierarchyRange } from "./hierarchy-selection";
import { useModelInspection, type NodePage } from "./workbench-model-inspection";
import styles from "./workbench-model-tools.module.css";

type NodeProps = { t: InspectorLabels } & (
  | { spatial: false; node: TrussNodeSelection; update: WorkbenchInspectorProps["onUpdateSelectedNode"] }
  | { spatial: true; node: Truss3dNodeSelection; update: WorkbenchInspectorProps["onUpdateSelectedTruss3dNode"] }
);

export function WorkbenchNodeProperties(props: NodeProps) {
  const { t, node } = props;
  const { request } = useModelInspection();
  const loaded = node.load_x !== 0 || node.load_y !== 0 || (props.spatial && props.node.load_z !== 0);
  const supported = node.fix_x || node.fix_y || (props.spatial && props.node.fix_z);
  const [page, setPage] = useState<NodePage>(loaded ? "load" : supported ? "support" : "geometry");
  if (request && request !== "material" && request !== "section" && page !== request) setPage(request);

  function field(axis: "x" | "y" | "z", label: string, value: number | boolean, change: (next: number | boolean) => void) {
    const name = page === "geometry" ? axis : (page === "load" ? "load_" : "fix_") + axis;
    return <label key={name} className={styles.field}>
      <span>{label}{page === "geometry" ? " (m)" : page === "load" ? " (N)" : null}</span>
      {typeof value === "boolean"
        ? <input data-model-field={name} type="checkbox" checked={value} onChange={event => change(event.target.checked)} />
        : <ModelNumberField field={name} step={page === "geometry" ? 0.1 : 100}
            value={value} onValue={change} />}
    </label>;
  }
  const pages = ["geometry", "load", "support"] as const;
  const x = { geometry: "x", load: "load_x", support: "fix_x" } as const;
  const y = { geometry: "y", load: "load_y", support: "fix_y" } as const;
  const z = { geometry: "z", load: "load_z", support: "fix_z" } as const;
  return <div className={styles.editor} data-model-node={node.id}>
    <div className={styles.identity}><span>{t.dragNode}</span><strong>{node.id}</strong></div>
    <div className={styles.segments} role="group" aria-label={t.properties}>
      {pages.map(id => <button key={id} type="button" data-model-node-page={id}
        aria-pressed={page === id} onClick={() => setPage(id)}>
        {t[id]}
        {((id === "load" && loaded) || (id === "support" && supported)) && <i aria-hidden="true" />}
      </button>)}
    </div>
    {field("x", { geometry: t.nodeX, load: t.loadX, support: t.fixX }[page], node[x[page]], v => props.update(x[page], v))}
    {field("y", { geometry: t.nodeY, load: t.loadY, support: t.fixY }[page], node[y[page]], v => props.update(y[page], v))}
    {props.spatial && field("z", { geometry: t.nodeZ, load: t.loadZ, support: t.fixZ }[page], props.node[z[page]], v => props.update(z[page], v))}
  </div>;
}

export function WorkbenchMemberBatchProperties({ materialLabel, materialOptions }: {
  materialLabel: string;
  materialOptions: WorkbenchInspectorProps["materialOptions"];
}) {
  const { materialBatch } = useModelInspection();
  const [draft, setDraft] = useState<{ selection: HierarchyRange; id: string } | null>(null);
  if (!materialBatch) return null;
  const { selection, label, apply, library, openLibrary } = materialBatch;
  // A preview belongs to the exact selection, not just its size.
  const id = draft?.selection === selection && materialOptions.some(option => option.id === draft.id) ? draft.id : "";
  return <div className={styles.editor}>
    {materialOptions.length > 0 && <label className={styles.field}><span>{materialLabel}</span>
      <select data-model-field="material" value={id}
        onChange={event => setDraft({ selection, id: event.target.value })}>
        <option value="">...</option>
        {materialOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>}
    <div className={styles.commands}>
      <button type="button" className="ghost-button" data-model-open-materials=""
        data-model-field={materialOptions.length ? undefined : "material"} onClick={openLibrary}>{library}</button>
      {materialOptions.length > 0 && <button type="button" className="ghost-button" data-model-apply-material="" disabled={!id}
        onClick={() => apply(id)}>{label} · {selection.indices.length}</button>}
    </div>
  </div>;
}

type MemberProps = {
  t: InspectorLabels;
  member: TrussElementSelection;
  area: number;
  modulus: number;
  materialId: string;
  materialOptions: WorkbenchInspectorProps["materialOptions"];
  materialLabel: string;
  customMaterialLabel: string;
  assign: (materialId: string) => void;
  update: WorkbenchInspectorProps["onUpdateSelectedElement"];
};

export function WorkbenchMemberProperties({ t, member, area, modulus, materialId, materialOptions, materialLabel, customMaterialLabel, assign, update }: MemberProps) {
  const linked = materialOptions.find(option => option.id === materialId);
  return <div className={styles.editor} data-model-member={member.id}>
    <div className={styles.identity}><span>{t.memberSelection}</span><strong>{member.id}</strong></div>
    <div className={styles.ends}>
      <span>{t.nodeI} <b>{member.node_i}</b></span><span>{t.nodeJ} <b>{member.node_j}</b></span>
    </div>
    <label className={styles.field}><span>{materialLabel}</span>
      <select data-model-field="material" value={materialId} onChange={event => assign(event.target.value)}>
        <option value="">{customMaterialLabel}</option>
        {materialId && !linked && <option value={materialId} disabled>{materialId}</option>}
        {materialOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
    <label className={styles.field}><span>{t.area}</span>
      <input data-model-field="area" type="number" step={0.0001} value={area} onChange={event => update("area", Number(event.target.value))} />
    </label>
    <label className={styles.field}><span>{t.modulus}</span>
      <input data-model-field="youngs_modulus" type="number" step={0.1} value={linked?.modulusGpa ?? modulus} readOnly={!!linked}
        onChange={event => update("youngs_modulus", Number(event.target.value) * 1.0e9)} />
    </label>
  </div>;
}
