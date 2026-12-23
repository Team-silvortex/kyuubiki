"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Workbench, type EditorFollowHandle, type EditorObservation } from "@/components/workbench/workbench";
import { PendingViewport } from "@/components/workbench/workbench-viewport-panel";
import { SavedCasePreview } from "@/components/workbench/model/workbench-case-viewport";
import { caseViewCopy } from "@/components/workbench/model/load-case-view-copy";
import type { ReviewTarget } from "@/lib/models/study-review";
import { studyPreview } from "../study-preview";
import { RackBrief } from "./rack-brief";
import { mountEditorStudy, type EditorStudyState, type EditorStudyView } from "@/lib/scripting/editor-study-port";
import { mountTrussLese } from "@/lib/scripting/leselang-truss-session";
import { driveTrussStudy, type TrussProgress, type TrussEditor } from "@/lib/scripting/truss-study-run";
import { caseLoads, checkLeseTrussBrief, checkTrussBrief, instrumentRack, trussLeseStudy, trussStudy, trussSummary,
  trussEnvelopeLabel, volumeCm3, type TrussBrief } from "../../../../../desktop-shared/src/truss-study";
import { isEditorStudy, listenForStudyTakeover } from "@/lib/scripting/editor-study-port";
import { trussCopy, trussRejection } from "../../../../../desktop-shared/src/truss-study-copy";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import css from "../beam/guided.module.css";

const Editor = memo(Workbench);

export default function BlankTrussStudy() {
  const handle = useRef<EditorFollowHandle | null>(null);
  const link = useRef<ReturnType<typeof mountEditorStudy>>(undefined);
  const [shown, setShown] = useState(false);
  const [view, render] = useState<EditorStudyState<TrussProgress>>();
  const [observed, observe] = useState<EditorObservation>();
  const [target,pick]=useState<ReviewTarget|null>();
  const [mounts, showMounts] = useState<TrussBrief>();
  useEffect(() => {
    if (!mounts || view?.mode!=="failed") return;
    // Keep the rejected sketch visible until the user returns to editing.
    // This listener owns only the preview, never the study or its grant.
    const release=new AbortController();
    listenForStudyTakeover(window,release.signal,()=>showMounts(undefined));
    return ()=>release.abort();
  },[mounts,view?.mode]);
  useEffect(() => {
    const editor: EditorStudyView<TrussProgress,TrussEditor> = {
      render, open: () => setShown(true),
      editor(): TrussEditor {
        if (!handle.current) throw Error("truss:no_editor");
        return handle.current.editor;
      },
      invalidateSelection: reason => handle.current?.invalidateSelection(reason),
      revealInspector: result => handle.current?.revealInspector(result),
    };
    const authored = isEditorStudy(window,trussLeseStudy.path);
    const port = mountTrussLese(window, editor) ?? mountEditorStudy(window, editor, {
      ...authored ? trussLeseStudy : trussStudy,
      scriptBindings: authored,
      parse: grant => {
        if (grant.bindScripts!==undefined && (!authored || grant.bindScripts!==true)) throw Error("study:grant");
        const brief=(authored ? checkLeseTrussBrief : checkTrussBrief)(grant.brief);
        if (authored && JSON.stringify(brief)===JSON.stringify(instrumentRack(brief.forcesN.length===8))) showMounts(brief);
        return {brief,bind:grant.bindScripts===true};
      },
      drive: async ({brief,bind}, controls) => {
        const drive = authored ? (await import("@/lib/scripting/truss-lese-run")).driveTrussLese : driveTrussStudy;
        return drive(brief, {
          ...controls,
          show(progress) {
            controls.show(progress);
            if (progress.phase !== "confirmed") return;
            if (progress.step === "geometry") {
              showMounts(undefined);
              handle.current?.revealInspector(false);
            }
            if (progress.step === "readback") handle.current?.revealInspector(true);
          },
        },bind);
      },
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
  const done = view.mode === "done" && !view.pending && !view.expired && current && observed.job?.status==="completed";
  const summaries = p?.trials.map(trial => trussSummary(p.brief,trial)) ?? [];
  const best = summaries.filter(s => s.pass).sort((a,b) => a.volumeCm3 - b.volumeCm3)[0];
  const bestIndex = best ? summaries.indexOf(best) : -1;
  const review=done && p ? studyPreview({language:view.language,scope:{designs:summaries.length,
    loads:p.brief.forcesN.length,limitMm:p.brief.displacementMm,limitMPa:p.brief.stressMPa},
    rows:checked,frames:p.frames,best:best?bestIndex+1:null,target,pick,
    loadLabel:(design,load)=>caseLoads(p.brief,p.trials[design-1].design.loadNode,load-1)
      .map(([id,x,y])=>"N"+id+" ("+x+", "+y+") N").join(" · ")}) : null;
  const displayed=review?.row??last;
  const choosing = p?.step === "decision";
  const feedback = p?.script?.rejection;
  const rejection = feedback && trussRejection(view.language,feedback.issue,feedback.crossing,feedback.member,feedback.segments);
  const planning = p?.script?.stage === "read" ? t.readback : p?.script?.stage === "select" ? t.best :
    last ? t.revision : t.proposal;
  const status = view.expired ? g.expired : view.superseded ? g.superseded : view.mode === "failed" ? g.failed :
    done ? t.complete : !active ? g.manual : !p ? t.title : choosing ? (rejection ? t.repair : planning) :
    t[p.step as Exclude<TrussProgress["step"], "decision">];
  return <div className={css.root} data-editor-mode={view.mode}>
    <section data-truss-follow="" data-step={p?.step} data-phase={p?.phase}
      data-paused={view.paused || undefined} className={css.bar} lang={view.language}>
      <div className={css.current} role="status">
        <bdi>{t.jobs} · {checked.length}</bdi><strong>{status}</strong>
        {rejection && (active || view.mode==="failed") && !view.pending && !view.superseded &&
          <small data-script-rejection={rejection.code}>{rejection.label}</small>}
        {!active && view.pending && <small data-write-unconfirmed={view.pending}>{g.pending}</small>}
        {view.paused && <small>{p?.phase === "working" ? g.pausing : g.paused}</small>}
      </div>
      <div className={css.values}>
        {active && p && p.draft && !choosing && <bdi>
          {t.round} {p.trials.length + 1} · {t.load} {p.caseIndex + 1}/{p.brief.forcesN.length} ·
          {caseLoads(p.brief,p.draft.loadNode,p.caseIndex).map(([id,x,y]) =>
            <span key={id}>N{id} ({x}, {y}) N · </span>)}{volumeCm3(p.draft).toFixed(2)} cm³
        </bdi>}
        {(active || done) && current && displayed && <bdi data-live-job={displayed.jobId} title={displayed.workerId + " · " + displayed.jobId}>
          {done && <strong data-viewport-design={review?.selection.design??summaries.length}>
            {t.round} #{review?.selection.design??summaries.length} · {t.load} {review?.selection.load??p?.brief.forcesN.length} · </strong>}
          V{displayed.version} · |u| = {displayed.maxMm.toFixed(5)} mm · |σ| = {displayed.peakMPa.toFixed(3)} MPa
        </bdi>}
        {done && <bdi data-truss-best={best ? bestIndex+1 : "none"} data-passing={!!best}>
          {best && p ? t.best + " · #" + (bestIndex+1) + " · " + best.volumeCm3.toFixed(2) + " cm³ · " +
            trussEnvelopeLabel(p.trials[bestIndex]) : t.noPass}
        </bdi>}
        {active && summaries.slice(-3).map((s,i) => <bdi key={i} data-passing={s.pass}>
          #{Math.max(0,summaries.length-3)+i+1} · {s.volumeCm3.toFixed(2)} cm³ · {s.maxMm.toFixed(4)} mm · {s.peakMPa.toFixed(2)} MPa
        </bdi>)}
      </div>
      {done && !review && p?.frames?.size===checked.length && <div className={css.buttons}>
        <button type="button" data-review-open="" onClick={()=>pick({design:best?bestIndex+1:summaries.length})}>
          {caseViewCopy(view.language).title}</button>
      </div>}
      {active && <div className={css.buttons}>
        <button type="button" data-follow-pause="" aria-pressed={!!view.paused}
          onClick={() => link.current?.pause()}>{view.paused ? g.resume : g.pause}</button>
        <button type="button" data-follow-take="" onClick={() => link.current?.take()}>{g.take}</button>
      </div>}
      {active && p && <progress aria-label={status} value={checked.length} max={p.brief.calls*p.brief.forcesN.length}/>}
    </section>
    {shown && <div className={css.editor} {...review?.handoff}>
      <PendingViewport.Provider value={mounts && (active || (view.mode==="failed" && !observed?.projectId)) ? {
        title:t.open,content:<RackBrief brief={mounts} language={view.language} rejected={feedback}/>,
      } : null}>
        <SavedCasePreview.Provider value={review?.layer??null}>
          <Editor follow={handle} observe={observe}/>
        </SavedCasePreview.Provider>
      </PendingViewport.Provider>
    </div>}
  </div>;
}
