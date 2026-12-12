"use client";

import { useMemo, useState } from "react";
import { describeMeshProperties, type MeshField, type MeshPatch } from "@/lib/workbench/mesh-property-commands";
import { ModelBatchError } from "@/lib/workbench/model-batch-selection";
import type { InspectorLabels, WorkbenchInspectorProps } from "../workbench-inspector-types";
import { useModelInspection } from "./workbench-model-inspection";
import { WorkbenchMemberBatchProperties } from "./workbench-truss-properties";
import { getModelBatchCopy } from "./workbench-model-batch-copy";
import { SectionEditor } from "./workbench-section-editor";
import { sectionCopy } from "./section-profile-copy";
import { meshPropertyCopy } from "./workbench-mesh-property-copy";
import styles from "./workbench-model-tools.module.css";

type Batch = NonNullable<ReturnType<typeof useModelInspection>["geometryBatch"]>;
type Props = {
  t: InspectorLabels;
  batch: Batch;
  materialLabel: string;
  materialOptions: WorkbenchInspectorProps["materialOptions"];
};

export function MeshBatchProperties({ batch, t, materialLabel, materialOptions }: Props) {
  const { request, materialBatch, section, language } = useModelInspection();
  const [page, setPage] = useState<"material" | "geometry" | "section">("geometry");
  if ((request === "geometry" || request === "material" || request === "section") && page !== request) setPage(request);
  const material = materialBatch && page === "material";
  const profile = section && page === "section";
  return <div className={styles.editor} data-model-material-batch={material ? "" : undefined}>
    <div className={styles.identity}><strong>{batch.sample}</strong></div>
    {materialBatch && <div className={styles.segments} role="group" aria-label={t.properties}>
      <button type="button" aria-pressed={!material && !profile} onClick={() => setPage("geometry")}>{t.geometry}</button>
      {section && <button type="button" aria-pressed={!!profile} onClick={() => setPage("section")}>{sectionCopy(language).section}</button>}
      <button type="button" aria-pressed={!!material} onClick={() => setPage("material")}>{materialLabel}</button>
    </div>}
    {profile ? <SectionEditor t={t} section={section} /> : material
      ? <WorkbenchMemberBatchProperties materialLabel={materialLabel} materialOptions={materialOptions} />
      : <GeometryFields key={batch.target.kind} batch={batch} t={t} />}
  </div>;
}

type Draft = {
  model: Batch["model"];
  indices: readonly number[];
  values: Partial<Record<MeshField, string>>;
  error?: string;
};

function GeometryFields({ batch, t }: Pick<Props, "batch" | "t">) {
  const { model, target: { kind, indices } } = batch;
  const { language, notify } = useModelInspection();
  const copy = getModelBatchCopy(language);
  const help = meshPropertyCopy(language);
  const [translate, setTranslate] = useState(kind === "node");
  const [draft, setDraft] = useState<Draft | null>(null);
  const active = draft?.model === model && draft.indices === indices ? draft : null;
  if (draft && !active) setDraft(null);

  // A viewport repaint or a keystroke must not rescan a large selection.
  const ranges = useMemo(() => describeMeshProperties(model, { kind, indices }), [model, kind, indices]);
  const labels = {
    area: t.area, thickness: t.planeThickness + " (m)",
    moment_of_inertia: t.momentOfInertia + " (m⁴)", section_modulus: t.sectionModulus + " (m³)",
    x: "X (m)", y: "Y (m)", z: "Z (m)",
  };
  const patch: MeshPatch = {};
  let invalid: MeshField | undefined;
  let changed = false;
  for (const { field, min, max } of ranges) {
    const text = active?.values[field]?.trim();
    if (!text) continue;
    const value = Number(text);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ||
        !Number.isFinite(value) || (value === 0 && /[1-9]/.test(text.split(/[eE]/, 1)[0])) ||
        (kind === "member" && value <= 0)) {
      invalid = field;
      break;
    }
    patch[field] = value;
    if (translate ? value !== 0 : min !== value || max !== value) changed = true;
  }
  const issue = invalid ? help.number + ": " + labels[invalid] + (kind === "member" ? " > 0" : "")
    : active?.error === "boundary_changed" ? help.boundary
    : active?.error === "invalid_number" ? help.number
    : active?.error || !ranges.length ? help.geometry : null;

  function apply() {
    if (!active || !changed || issue) return;
    try {
      const edited = batch.edit(patch, translate);
      notify(edited ? `${copy.apply} · ${t.geometry} × ${indices.length}` : copy.unchanged);
      setDraft(null);
    } catch (error) {
      if (!(error instanceof ModelBatchError)) throw error;
      setDraft({ ...active, error: error.code });
    }
  }

  return <div className={styles.editor} data-model-geometry-batch={kind}>
    {kind === "node" && <div className={styles.segments} role="group" aria-label={t.geometry}>
      {(["translate", "align"] as const).map(mode =>
        <button type="button" key={mode} data-model-batch-mode={mode} aria-pressed={translate === (mode === "translate")}
          onClick={() => { if (translate !== (mode === "translate")) { setDraft(null); setTranslate(!translate); } }}>
          {copy[mode]}
        </button>)}
    </div>}
    {ranges.map(({ field, min, max }) => {
      const current = min === max ? String(min) : min + " … " + max;
      return <label key={field} className={styles.field}>
        <span>{translate ? "Δ" : ""}{labels[field]}</span>
        <input type="text" dir="ltr" autoComplete="off" data-model-field={field}
          aria-invalid={invalid === field} title={current} placeholder={translate ? "0" : current}
          value={active?.values[field] ?? ""} onChange={event => setDraft({
            model, indices, values: { ...active?.values, [field]: event.target.value },
          })} />
      </label>;
    })}
    {issue ? <p role="alert" className={styles.issue}>{issue}</p> : <p className={styles.hint}>{help.hint}</p>}
    <div className={styles.commands}>
      <button type="button" className="ghost-button" data-model-apply-geometry="" disabled={!changed || !!issue}
        onClick={apply}>{copy.apply} · {indices.length}</button>
    </div>
  </div>;
}
