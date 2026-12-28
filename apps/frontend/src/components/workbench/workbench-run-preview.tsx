"use client";

import { useState } from "react";
import type { DirectMeshSelectionMode, FrontendRuntimeMode } from "@/lib/api";
import type { WorkbenchCopy } from "./workbench-copy";
import type { BeamStudyJobInput, StudyKind } from "./workbench-types";
import { parseDirectMeshEndpoints } from "@/lib/workbench/helpers";

export type RunPreview = {
  modelName: string;
  savedModel: boolean;
  kind: StudyKind;
  mode: FrontendRuntimeMode;
  endpoints: string;
  strategy: DirectMeshSelectionMode;
  beam?: BeamStudyJobInput;
  tipForce?: number;
};

export function WorkbenchRunPreview({ preview, t, onStudy }: {
  preview: RunPreview; t: WorkbenchCopy; onStudy: () => void;
}) {
  const { modelName, mode, kind, beam } = preview;
  const [expanded, setExpanded] = useState(false);
  const kindLabel = t.kinds[kind as keyof typeof t.kinds] ?? kind;
  const unnamed = !modelName || (!preview.savedModel && modelName === t.defaultModel);
  const targets = expanded && mode === "direct_mesh_gui" ? parseDirectMeshEndpoints(preview.endpoints) : [];
  // Never scan an industrial mesh just to draw a toolbar, or present a partial sum as a whole load.
  const smallBeam = beam && beam.nodes.length <= 8 && beam.elements.length <= 8;
  return <details className="research-actions__preview" data-workbench-research="preview"
    onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>
      <bdi>{unnamed ? kindLabel : modelName}</bdi>
      {mode === "direct_mesh_gui" && <> · {t.frontendModes[mode]}</>}
    </summary>
    {expanded && <div>
      {!unnamed && <b>{kindLabel}</b>}
      {unnamed && modelName && <span>{t.modelName}: <bdi>{modelName}</bdi></span>}
      {mode !== "direct_mesh_gui" && <span>{t.frontendModes[mode]}</span>}
      {mode === "direct_mesh_gui" && <span>{t.directMeshEndpoints}: {targets.length === 1 &&
        /^(?:[a-z\d.-]+|\[[a-f\d:]+\]):\d{1,5}$/i.test(targets[0]) ? <bdi>{targets[0]}</bdi>
          : targets.length} {targets.length > 1 && t.directMeshStrategies[preview.strategy]}</span>}
      {preview.tipForce !== undefined && <span>{t.tipForce}: {preview.tipForce}</span>}
      {beam && <span>{t.nodes}: {beam.nodes.length} · {t.elements}: {beam.elements.length}</span>}
      {smallBeam && <>
        {beam.nodes.filter(n => n.load_y || n.moment_z).map(n => <span key={"node:"+n.id}>
          <bdi>{n.id}</bdi>: {t.loadY} {n.load_y} N · {t.momentZ} {n.moment_z} N·m
        </span>)}
        {beam.elements.filter(e => e.distributed_load_y).map(e => <span key={"element:"+e.id}>
          <bdi>{e.id}</bdi>: {t.distributedLoadY} {e.distributed_load_y} N/m
        </span>)}
      </>}
      <button className="ghost-button" type="button" onClick={onStudy}>{t.assistantReviewControls}</button>
    </div>}
  </details>;
}
