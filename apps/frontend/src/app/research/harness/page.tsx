"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Workbench, type EditorFollowHandle, type EditorObservation } from "@/components/workbench/workbench";
import type { EditorStudyState } from "@/lib/scripting/editor-study-port";
import { mountHarness } from "@/lib/scripting/harness-host";
import type { HarnessProgress } from "@/lib/scripting/harness-run";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import { toolFor } from "../../../../../desktop-shared/src/harness-tools";
import { metricLabel, limitChangeText } from "../../../../../desktop-shared/src/harness-readout";
import { ReviewLimit } from "./review";
import { solveStatus } from "./status";
import css from "../beam/guided.module.css";

const Editor=memo(Workbench);
const phases={
  pair:["Inspecting available operators","核对可用算子"], planning:["Planning the next step","规划下一步"],
  prepare:["Checking input","检查输入"], project:["Creating a blank project","新建空白项目"],
  preview:["Building the model","建立模型"], save:["Saving a new model","保存新模型"],
  solve:["Preparing to solve","准备求解"], verify:["Reading back the saved job","回读计算记录"],
  inspect:["Inspecting the solved model","查看已求解模型"],
  restore:["Rechecking the project and saved jobs","核对原工程和已保存任务"],
  review:["Review before resuming","接续前核对条件"],
  archive:["Saving and verifying project scripts","保存并回读工程脚本"],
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
  const p=view.progress, row=p?.phase==="finish" ? (p.selected ? p.rows[p.selected-1] : undefined) : p?.rows.at(-1);
  const matchesEditor=(entry:HarnessProgress["rows"][number])=>current?.projectId===entry.projectId &&
    current.modelId===entry.modelId && current.versionId===entry.versionId && current.job?.job_id===entry.jobId &&
    current.job.status==="completed" && current.job.worker_id===entry.workerId && !!current.result;
  // Preparing the next trial can leave the previous verified geometry on screen,
  // but its measurements must not be attributed to the new input.
  const visible=p?.rows.find(matchesEditor);
  const displayed=row && (!p?.trial || p.trial.input===row.input) && visible===row;
  const parked=view.mode==="done" && p?.phase==="archive" && displayed;
  const verified=view.mode==="done" && (parked || (p?.selected && displayed));
  const ordinal=p?.trial ? (p.trial.input===row?.input ? row.trial : p.rows.length+1) : undefined;
  const running=view.mode==="checking" || view.mode==="live";
  const reviewSpatialResult=!!((running || verified) && visible);
  const switching=running && (p?.phase==="prepare" || p?.phase==="finish") && !displayed;
  const lostView=view.mode==="failed" && row && p?.phase==="inspect" && !view.pending && !view.superseded;
  const issue=p?.issue ?? (view.mode==="failed" && p?.phase==="finish" && !view.pending && !view.expired
    ? "selection_unconfirmed" : undefined);
  const superseded=view.superseded || issue==="superseded";
  // The editor knows it was awaiting the next plan, not why Hub stopped.
  const planInterrupted=view.mode==="failed" && p?.phase==="planning" && p.rows.length>0 &&
    !view.pending && !view.expired && !superseded && !issue;
  const solving=running && !superseded && !view.expired && p?.phase==="solve";
  const receipt=solving && p.solve ? solveStatus(p.solve,current,zh) : undefined;
  const waiting=solving && view.pending==="solve" ? (zh ? "等待求解回执" : "Awaiting solve receipt") : null;
  const title=view.expired ? t.expired : superseded ? t.superseded :
    running ? receipt?.label ?? waiting ?? phases[p?.phase??"pair"][Number(zh)] :
    parked ? (zh ? "已存档 · 回 Hub 选择模型接续" : "Saved · Resume with a model in Hub") :
    verified ? (zh ? "正在显示所选方案" : "Viewing the selected trial") :
    lostView ? (zh ? "结果已核对 · 三维检查中断" : "Result verified · 3D inspection interrupted") :
    planInterrupted ? (zh ? "下一步规划中断，未选定最终方案。请查看 Hub。" :
      "Planning interrupted. No final trial selected. Check Hub.") :
    view.mode==="failed" ? t.failed : t.manual;
  const units=row && toolFor(row.input.tool,[row.input.tool]).quantities;
  const source=(running ? p?.trial ?? row : verified ? row : undefined)?.temperatureFrom;
  return <div className={css.root} data-editor-mode={view.mode}>
    <section data-harness-follow="" data-phase={p?.phase} data-paused={view.paused || undefined}
      className={css.bar} lang={view.language}>
      <div className={css.current} role="status">
        {p?.mismatchTrial ? <bdi>Harness · {zh?"请复核记录":"Review saved results"}</bdi> :
          <bdi data-checked-trials={p?.rows.length ?? 0}>Harness · {zh ? "已核对 "+(p?.rows.length ?? 0)+" 组" : "Checked "+(p?.rows.length ?? 0)}</bdi>}
        <strong data-harness-solver={receipt?.stage}>{title}{receipt?.percent!=null &&
          <> · <span data-harness-percent="">{receipt.percent}%</span></>}</strong>
        {p?.change && (running || verified) && <small data-harness-change="">{limitChangeText(p.change,view.language)}</small>}
        {source ? <small data-harness-temperature-from={source.trial}>
          {zh ? "温度场" : "Temperatures"} #{source.trial} · {zh ? "基准" : "Reference"} {source.referenceC} °C
        </small> : running && p?.trial && <small data-trial-ordinal={ordinal}>#{ordinal} · {p.trial.label}</small>}
        {(switching || planInterrupted) && visible && <small data-harness-viewing={visible.trial}>
          {zh ? "画面显示" : "Viewing"} #{visible.trial}
        </small>}
        {lostView && <small>{zh ? "请查看已保存结果，勿重复提交。" : "Review the saved result; do not resubmit."}</small>}
        {issue==="result_mismatch" ? <small data-write-unconfirmed={view.pending ?? undefined}>
          {p?.mismatchTrial ? (zh
            ? "第 "+p.mismatchTrial+" 组结果与回读记录不一致。请核对版本和任务历史，勿重复提交。"
            : "Trial #"+p.mismatchTrial+" result mismatch. Check the saved version and job history; do not resubmit.")
            : zh ? "已隐藏无效或不一致的结果。请核对版本和任务历史，勿重复提交。" :
            "Invalid or inconsistent result hidden. Check the saved version and job history; do not resubmit."}
        </small> : issue && !superseded && <small>{issue==="journal_unavailable"
          ? (zh ? "保存日志不可用，未创建工程。请重新连接工作台。" :
            "Save journal unavailable. No project created. Reconnect Workbench.")
          : issue==="grant_unconfirmed"
            ? (zh ? "研究条件未能核对，未作更改。请检查 Hub 与配套运行时版本。" :
              "Study request not confirmed. No changes made. Check the Hub and runtime versions.")
          : issue==="checkpoint_unsupported"
            ? (zh ? "请更新配套运行时，再从原存档接续。尚未调用模型。" :
              "Update the runtime before resuming this checkpoint. No model call made.")
          : issue.startsWith("checkpoint_")
            ? (zh ? "存档、版本或回执未核对通过。请先检查工程记录，勿重复提交。" :
              "Checkpoint not confirmed. Check project versions and jobs before resubmitting.")
          : issue==="selection_unconfirmed"
            ? (zh ? "结果已保存，所选方案未确认。请核对记录，勿重复提交。" :
              "Selected trial not confirmed. Review the saved jobs; do not resubmit.")
          : issue==="viewport_unconfirmed"
            ? (zh ? "结果已核对，三维视图未确认。请查看已保存结果，勿重复提交。" :
              "Result verified; 3D view not confirmed. Review the saved result without resubmitting.")
            : issue}</small>}
        {!running && view.pending && issue!=="result_mismatch" && <small data-write-unconfirmed={view.pending}>{t.pending}</small>}
        {view.paused && <small>{view.pending ? t.pausing : t.paused}</small>}
      </div>
      <div className={css.values}>
        {(running || verified) && displayed && row && units && <>
          <bdi title={row.jobId}>#{row.trial} · {row.input.tool.slice(6)}</bdi>
          {Object.entries(row.metrics).slice(0,2).map(([key,value])=>{
            const [name,reading]=metricLabel(key,units[key],value,view.language);
            return <bdi key={key} data-harness-metric={key} title={key+" · "+value+" "+units[key]}>
              {name} <data value={value}>{reading}</data>
            </bdi>;
          })}
        </>}
      </div>
      {running && <div className={css.buttons}>
        <button type="button" data-follow-pause="" aria-pressed={!!view.paused}
          onClick={()=>link.current?.pause()}>{view.paused ? t.resume : t.pause}</button>
        <button type="button" data-follow-take="" onClick={()=>link.current?.take()}>{t.take}</button>
      </div>}
      {running && p?.review && <ReviewLimit rows={p.rows} review={p.review} language={view.language}
        paused={!!view.paused}/>}
    </section>
    {shown && <div className={css.editor}>
      <Editor follow={editor} observe={observe} reviewSpatialResult={reviewSpatialResult}/>
    </div>}
  </div>;
}
