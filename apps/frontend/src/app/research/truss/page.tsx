"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Workbench, type EditorFollowHandle, type EditorObservation } from "@/components/workbench/workbench";
import { mountEditorStudy, type EditorStudyState } from "@/lib/scripting/editor-study-port";
import { driveTrussStudy, type TrussProgress, type TrussEditor } from "@/lib/scripting/truss-study-run";
import { checkTrussBrief, trussStudy, trussSummary, volumeCm3 } from "../../../../../desktop-shared/src/truss-study";
import { trussCopy } from "../../../../../desktop-shared/src/truss-study-copy";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import css from "../beam/guided.module.css";

const Editor = memo(Workbench);

export default function BlankTrussStudy() {
  const handle = useRef<EditorFollowHandle | null>(null);
  const link = useRef<ReturnType<typeof mountEditorStudy>>(undefined);
  const [shown, setShown] = useState(false);
  const [view, render] = useState<EditorStudyState<TrussProgress>>();
  const [observed, observe] = useState<EditorObservation>();
  useEffect(() => {
    const port = mountEditorStudy(window, {
      render, open: () => setShown(true),
      editor(): TrussEditor {
        if (!handle.current) throw Error("truss:no_editor");
        return handle.current.editor;
      },
      invalidateSelection: reason => handle.current?.invalidateSelection(reason),
      revealInspector: result => handle.current?.revealInspector(result),
    }, {
      ...trussStudy,
      parse: grant => checkTrussBrief(grant.brief),
      drive: (brief, controls) => driveTrussStudy(brief, {
        ...controls,
        show(progress) {
          controls.show(progress);
          if (progress.phase !== "confirmed") return;
          if (progress.step === "geometry") handle.current?.revealInspector(false);
          if (progress.step === "readback") handle.current?.revealInspector(true);
        },
      }),
    });
    link.current = port;
    return () => { port?.dispose(); link.current = undefined; };
  }, []);

  if (!view) return null;
  const t = trussCopy(view.language), g = guidedCopy(view.language);
  const p = view.progress, active = view.mode === "checking" || view.mode === "live";
  const checked = p?.trials.flatMap(trial => trial.results).concat(p.results) ?? [];
  const last = checked.at(-1);
  const current = !view.superseded && last && observed?.job?.job_id === last.jobId &&
    observed.projectId === last.projectId && observed.versionId === last.versionId && !!observed.result;
  const done = view.mode === "done" && current;
  const summaries = p?.trials.map(trial => trussSummary(p.brief,trial)) ?? [];
  const best = summaries.filter(s => s.pass).sort((a,b) => a.volumeCm3 - b.volumeCm3)[0];
  const choosing = p?.step === "decision";
  const status = view.expired ? g.expired : view.superseded ? g.superseded : view.mode === "failed" ? g.failed :
    done ? t.complete : !active ? g.manual : !p ? t.title : choosing ? (last ? t.revision : t.proposal) :
    t[p.step as Exclude<TrussProgress["step"], "decision">];
  return <div className={css.root} data-editor-mode={view.mode}>
    <section data-truss-follow="" data-step={p?.step} data-phase={p?.phase}
      data-paused={view.paused || undefined} className={css.bar} lang={view.language}>
      <div className={css.current} role="status">
        <bdi>{t.jobs} · {checked.length}</bdi><strong>{status}</strong>
        {!active && view.pending && <small data-write-unconfirmed={view.pending}>{g.pending}</small>}
        {view.paused && <small>{p?.phase === "working" ? g.pausing : g.paused}</small>}
      </div>
      <div className={css.values}>
        {active && p && p.draft && !choosing && <bdi>
          {t.round} {p.trials.length + 1} · {t.load} {p.caseIndex + 1}/{p.brief.forcesN.length} ·
          F = ({p.brief.forcesN[p.caseIndex].join(", ")}) N · {volumeCm3(p.draft).toFixed(2)} cm³
        </bdi>}
        {(active || done) && current && <bdi data-live-job={last.jobId} title={last.workerId + " · " + last.jobId}>
          V{last.version} · |u| = {last.maxMm.toFixed(5)} mm · |σ| = {last.peakMPa.toFixed(3)} MPa
        </bdi>}
        {done && <bdi data-truss-best={best ? summaries.indexOf(best)+1 : "none"} data-passing={!!best}>
          {best ? t.best + " · #" + (summaries.indexOf(best)+1) + " · " + best.volumeCm3.toFixed(2) + " cm³" : t.noPass}
        </bdi>}
        {(active || done) && summaries.slice(-3).map((s,i) => <bdi key={i} data-passing={s.pass}>
          #{Math.max(0,summaries.length-3)+i+1} · {s.volumeCm3.toFixed(2)} cm³ · {s.maxMm.toFixed(4)} mm · {s.peakMPa.toFixed(2)} MPa
        </bdi>)}
      </div>
      {active && <div className={css.buttons}>
        <button type="button" data-follow-pause="" aria-pressed={!!view.paused}
          onClick={() => link.current?.pause()}>{view.paused ? g.resume : g.pause}</button>
        <button type="button" data-follow-take="" onClick={() => link.current?.take()}>{g.take}</button>
      </div>}
      {active && p && <progress aria-label={status} value={checked.length} max={p.brief.calls*p.brief.forcesN.length}/>}
    </section>
    {shown && <div className={css.editor}><Editor follow={handle} observe={observe}/></div>}
  </div>;
}
