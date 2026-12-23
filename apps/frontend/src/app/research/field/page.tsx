"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Workbench, type EditorFollowHandle, type EditorObservation } from "@/components/workbench/workbench";
import type { EditorStudyState } from "@/lib/scripting/editor-study-port";
import { mountLeseField, type FieldProgress } from "@/lib/scripting/lese-field-run";
import { fieldStepTitle, fieldValue } from "../../../../../desktop-shared/src/field-mission";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import { BoundaryBrief } from "./boundary-brief";
import css from "../beam/guided.module.css";

const Editor = memo(Workbench);

export default function FieldStudyPage() {
  const editor = useRef<EditorFollowHandle | null>(null);
  const link = useRef<ReturnType<typeof mountLeseField>>(undefined);
  const [shown, setShown] = useState(false);
  const [view, render] = useState<EditorStudyState<FieldProgress>>();
  const [current, observe] = useState<EditorObservation>();
  useEffect(() => {
    const port = mountLeseField(window, {
      render, open: () => setShown(true),
      editor() {
        if (!editor.current) throw Error("field:editor_unavailable");
        return editor.current.projectionWorkspace;
      },
      invalidateSelection: reason => editor.current?.invalidateSelection(reason),
      revealInspector: result => editor.current?.revealInspector(result),
    });
    link.current=port;
    return () => { port?.dispose(); link.current=undefined; };
  }, []);
  if (!view) return null;
  const p = view.progress;
  const t = guidedCopy(view.language);
  const zh = view.language.startsWith("zh");
  const active = view.mode==="checking" || view.mode==="live";
  const choosing = active && (!p || (p.stage==="entry" && p.phase!=="confirmed"));
  const last = p?.rows.at(-1);
  const verified = view.mode==="done" && p && last && p.rows.length===(p.held ? 2 : 3) &&
    current?.projectId===last.projectId &&
    current.versionId===last.versionId && current.job?.job_id===last.jobId && current.job.status==="completed";
  const reason = zh ? "全部给定温度，保留热场" : "All temperatures prescribed · heat retained";
  const done = zh ? "三个物理场均已核对" : "All three fields verified";
  const title = view.expired ? t.expired : view.superseded ? t.superseded :
    active ? p ? fieldStepTitle(p.stage,zh) : (zh ? "检查求解环境" : "Checking solvers") :
    verified ? p?.held ? reason : done : view.mode==="failed" ? t.failed : t.manual;
  const count = p ? p.index+Number(p.phase==="confirmed") : 0;
  return <div className={css.root} data-editor-mode={view.mode}>
    <section data-field-follow="" data-step={p?.stage} data-index={p?.index} data-phase={p?.phase}
      data-paused={view.paused || undefined} className={css.bar} lang={view.language}>
      <div className={css.current} role="status">
        <bdi>{p ? (p.index+1)+" / "+p.total : "Lese"}</bdi>
        <strong>{title}</strong>
        {p?.correction && active && <small>{zh ? "正在修正脚本" : "Correcting script"}</small>}
        {!active && view.pending && <small data-write-unconfirmed={view.pending}>{t.pending}</small>}
        {view.paused && <small>{p?.phase==="working" ? t.pausing : t.paused}</small>}
      </div>
      <div className={css.values}>
        {(active || verified) && p?.rows.map(row=>
          <bdi key={row.jobId} data-field-value={row.kind} title={row.workerId+" · "+row.jobId}>
            {fieldValue(row.reading)}
          </bdi>)}
      </div>
      {active && <div className={css.buttons}>
        <button type="button" data-follow-pause="" aria-pressed={!!view.paused}
          onClick={()=>link.current?.pause()}>{view.paused ? t.resume : t.pause}</button>
        <button type="button" data-follow-take="" onClick={()=>link.current?.take()}>{t.take}</button>
      </div>}
      <progress value={count} max={p?.total ?? 1} aria-label={title}/>
    </section>
    {choosing && <BoundaryBrief progress={p} zh={zh}/>}
    {shown && <div className={css.editor} inert={choosing}
      style={{gridArea:"2 / 1",visibility:choosing ? "hidden" : "visible"}}>
      <Editor follow={editor} observe={observe}/>
    </div>}
  </div>;
}
