"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Workbench, type EditorFollowHandle, type EditorObservation } from "@/components/workbench/workbench";
import type { EditorStudyState } from "@/lib/scripting/editor-study-port";
import { mountHarness, type HarnessProgress } from "@/lib/scripting/harness-run";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import { toolFor } from "../../../../../desktop-shared/src/harness-tools";
import css from "../beam/guided.module.css";

const Editor=memo(Workbench);
const phases={
  pair:["Inspecting available operators","核对可用算子"], planning:["Planning the next step","规划下一步"],
  prepare:["Checking input","检查输入"], project:["Creating a blank project","新建空白项目"],
  preview:["Building the model","建立模型"], save:["Saving a new model","保存新模型"],
  solve:["Solving","计算中"], verify:["Reading back the saved job","回读计算记录"],
  finish:["Verifying the handoff","核对交接"],
};

export default function HarnessStudy() {
  const editor=useRef<EditorFollowHandle|null>(null);
  const link=useRef<ReturnType<typeof mountHarness>>(undefined);
  const [shown,show]=useState(false);
  const [view,render]=useState<EditorStudyState<HarnessProgress>>();
  const [current,observe]=useState<EditorObservation>();
  useEffect(()=>{
    const port=mountHarness(window,{
      render, open:()=>show(true),
      editor(){
        if (!editor.current) throw Error("harness:editor");
        return editor.current.harnessEditor();
      },
      invalidateSelection:reason=>editor.current?.invalidateSelection(reason),
      revealInspector:result=>editor.current?.revealInspector(result),
    });
    link.current=port;
    return ()=>{port?.dispose();link.current=undefined;};
  },[]);
  if (!view) return null;
  const zh=view.language.startsWith("zh"), t=guidedCopy(view.language);
  const p=view.progress, row=p?.rows.at(-1);
  const verified=view.mode==="done" && p?.selected && row && current?.projectId===row.projectId &&
    current.versionId===row.versionId && current.job?.job_id===row.jobId && current.job.status==="completed";
  const running=view.mode==="checking" || view.mode==="live";
  const title=view.expired ? t.expired : view.superseded ? t.superseded :
    running ? phases[p?.phase??"pair"][Number(zh)] :
    verified ? (zh ? "已核对 · 正在显示最后一次试算" : "Verified · viewing the last trial") :
    view.mode==="failed" ? t.failed : t.manual;
  const units=row && toolFor(row.input.tool,[row.input.tool]).quantities;
  const source=(running ? p?.trial ?? row : verified ? row : undefined)?.temperatureFrom;
  return <div className={css.root} data-editor-mode={view.mode}>
    <section data-harness-follow="" data-phase={p?.phase} data-paused={view.paused || undefined}
      className={css.bar} lang={view.language}>
      <div className={css.current} role="status">
        <bdi>Harness · {p?.rows.length ?? 0}</bdi>
        <strong>{title}</strong>
        {source ? <small data-harness-temperature-from={source.trial}>
          {zh ? "温度场" : "Temperatures"} #{source.trial} · {zh ? "基准" : "Reference"} {source.referenceC} °C
        </small> : running && p?.trial && <small>{p.trial.label}</small>}
        {p?.issue && <small>{p.issue==="journal_unavailable"
          ? (zh ? "保存日志不可用，未创建工程。请重新连接工作台。" :
            "Save journal unavailable. No project created. Reconnect Workbench.")
          : p.issue}</small>}
        {!running && view.pending && <small data-write-unconfirmed={view.pending}>{t.pending}</small>}
        {view.paused && <small>{view.pending ? t.pausing : t.paused}</small>}
      </div>
      <div className={css.values}>
        {(running || verified) && row && units && <>
          <bdi title={row.jobId}>#{row.trial} · {row.input.tool.slice(6)}</bdi>
          {Object.entries(row.metrics).slice(0,2).map(([key,value])=>
            <bdi key={key} data-harness-metric={key} title={key}>{Number(value.toPrecision(6))} {units[key]}</bdi>)}
        </>}
      </div>
      {running && <div className={css.buttons}>
        <button type="button" data-follow-pause="" aria-pressed={!!view.paused}
          onClick={()=>link.current?.pause()}>{view.paused ? t.resume : t.pause}</button>
        <button type="button" data-follow-take="" onClick={()=>link.current?.take()}>{t.take}</button>
      </div>}
    </section>
    {shown && <div className={css.editor}><Editor follow={editor} observe={observe}/></div>}
  </div>;
}
