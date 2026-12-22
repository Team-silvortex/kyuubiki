"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Workbench, type EditorFollowHandle, type EditorObservation } from "@/components/workbench/workbench";
import { currentBeamReadout } from "@/lib/scripting/guided-beam-run";
import { mountGuidedBeam, type FollowState } from "@/lib/scripting/guided-beam-port";
import { guidedBeam } from "../../../../../desktop-shared/src/beam-mission";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import css from "./guided.module.css";

// The operator and the model share this one mounted editor, including after
// control returns to the operator. The strip never owns a copy of the model.
const Editor = memo(Workbench);

export default function EditorStudy() {
  const editor = useRef<EditorFollowHandle | null>(null);
  const link = useRef<ReturnType<typeof mountGuidedBeam>>(undefined);
  const [shown, setShown] = useState(false);
  const [view, render] = useState<FollowState>();
  const [observation, observe] = useState<EditorObservation>();
  useEffect(() => {
    const port = mountGuidedBeam(window, {
      render, open: () => setShown(true), editor: () => {
        if (!editor.current) throw Error("beam:editor_unavailable");
        return editor.current.editor;
      },
      invalidateSelection: reason => editor.current?.invalidateSelection(reason),
      revealInspector: result => editor.current?.revealInspector(result),
    });
    link.current = port;
    return () => { port?.dispose(); link.current = undefined; };
  }, []);

  if (!view) return null;
  const t = guidedCopy(view.language);
  const p = view.progress;
  const active = view.mode === "checking" || view.mode === "live";
  const current = !view.superseded && p && observation && currentBeamReadout(p.projectId, observation);
  const solved = current && "jobId" in current ? current : null;
  const verified = view.mode === "done" && solved && solved.jobId === p?.readings[1]?.jobId;
  const title = view.expired ? t.expired : view.superseded ? t.superseded : active ? p ? t[p.step] : "Workbench" : view.mode === "failed"
    ? [p && t[p.step], t.failed].filter(Boolean).join(" · ") : verified ? t.done : t.manual;

  return <div className={css.root} data-editor-mode={view.mode}>
    <section data-beam-follow="" data-step={p?.step} data-index={p?.index} data-phase={p?.phase}
      data-paused={view.paused || undefined} className={css.bar} lang={view.language}>
      <div className={css.current} role="status">
        <bdi>{p ? String(p.index + 1).padStart(2, "0") + " / " + guidedBeam.stages.length : "FEM"}</bdi>
        <strong data-superseded={view.superseded} data-grant-expired={view.expired || undefined}>{title}</strong>
        {!active && view.pending && <small data-write-unconfirmed={view.pending}>{t.pending}</small>}
        {view.paused && <small>{p?.phase === "working" ? t.pausing : t.paused}</small>}
      </div>
      <div className={css.values}>
        {active && p && p.index > 0 && !p.readings.length && <bdi>
          {p.index === 1 ? "12 × 4 mm" : "200 × 12 × 4 mm · 69 GPa"}
          {(p.index > 4 || (p.step === "load" && p.phase === "confirmed")) && " · " + p.forceN + " N"}
        </bdi>}
        {(active || verified) && p?.readings.map((r,i) => <bdi key={r.jobId} data-verified-version={i + 1}
          data-passing={Math.abs(r.tipMm) <= guidedBeam.tipLimit && r.peakStressMPa <= guidedBeam.stressLimit}
          title={r.workerId + " · " + r.jobId}>
          V{i + 1} · h = {r.depthMm} mm · Uy = {r.tipMm.toFixed(4)} mm · σ = {r.peakStressMPa.toFixed(2)} MPa
        </bdi>)}
        {active && p && p.readings.length === 1 && p.depthMm !== 4 && <bdi>→ {p.depthMm} mm</bdi>}
        {!active && !verified && current && <bdi data-live-beam="">
          h = {Number(current.depthMm.toPrecision(7))} mm · Fy = {current.forceN} N
          {solved && <span data-live-job={solved.jobId}>
            {" · Uy = "}{solved.tipMm.toFixed(4)} mm · σ = {solved.peakStressMPa.toFixed(2)} MPa
          </span>}
        </bdi>}
      </div>
      {active && <div className={css.buttons}>
        <button type="button" data-follow-pause="" aria-pressed={!!view.paused}
          onClick={() => link.current?.pause()}>{view.paused ? t.resume : t.pause}</button>
        <button type="button" data-follow-take="" onClick={() => link.current?.take()}>{t.take}</button>
      </div>}
      <progress value={p ? p.index + Number(p.phase === "confirmed") : 0} aria-label={title} max={guidedBeam.stages.length}/>
    </section>
    {shown && <div className={css.editor}><Editor follow={editor} observe={observe} /></div>}
  </div>;
}
