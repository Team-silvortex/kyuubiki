"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Workbench, type EditorFollowHandle, type EditorObservation } from "@/components/workbench/workbench";
import type { EditorStudyState } from "@/lib/scripting/editor-study-port";
import { mountLeseStand, type StandProgress } from "@/lib/scripting/lese-stand-run";
import { instrumentStand, standTitle } from "../../../../../desktop-shared/src/stand-mission";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import { SavedCasePreview } from "@/components/workbench/model/workbench-case-viewport";
import type { ReviewTarget } from "@/lib/models/study-review";
import { studyPreview } from "../study-preview";
import css from "../beam/guided.module.css";
import styles from "./stand.module.css";

const Editor=memo(Workbench);
const b=instrumentStand();
const jobs=b.loadsN.length*b.designs;
const units=(load:number[])=>"["+load.join(", ")+"] N";

function SocketPlan({zh,areas}:{zh:boolean;areas?:number[]}) {
  return <section className={css.brief} style={{gridArea:"2 / 1"}}>
    <header>
      <strong>{zh?"安装位 · 俯视":"Mounting points · top view"}</strong>
      <span>{zh?"目标：最小杆件体积":"Objective: minimum leg volume"}</span>
    </header>
    <svg viewBox="-240 -155 480 310" role="img" aria-label={zh?"四个底部安装位与顶部仪器接点":"Four sockets and instrument apex"}>
      <path d="M -120 -90 H 120 V 90 H -120 Z M -156 0 H 156 M 0 -124 V 120" stroke="#67829a" strokeDasharray="4 6" fill="none"/>
      {[[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y],i)=>
        <g key={i} transform={"translate("+x*b.widthMm/2+" "+y*b.depthMm/2+")"}>
          <circle r="9" stroke="#86caff" fill="#1d384c" strokeWidth="2"/>
          <text x={x*20} y={5} textAnchor={x<0?"end":"start"} fill="#dce9f3">P{i}</text>
          {areas && <text y={y*29+4} fontSize="14" textAnchor="middle" fill="#92dbc3">{areas[i]?areas[i]+" mm²":"×"}</text>}
        </g>)}
      <circle r="7" fill="#f7bf7a"/>
      <text textAnchor="middle" fill="#f7bf7a" y="-19" fontSize="15">T · Z +{b.heightMm} mm</text>
      <text textAnchor="middle" fill="#b9d2ea" y="33" fontSize="14">{b.widthMm} × {b.depthMm} mm</text>
    </svg>
    <footer>
      <span>{zh?"载荷":"Loads"} · [Fx, Fy, Fz]</span>
      {b.loadsN.map(load=><bdi key={units(load)}>{units(load)}</bdi>)}
      <span>|u| ≤ {b.limitMm} mm · |σ| ≤ {b.limitMPa} MPa</span>
    </footer>
  </section>;
}

export default function StandPage() {
  const editor=useRef<EditorFollowHandle|null>(null);
  const link=useRef<ReturnType<typeof mountLeseStand>>(undefined);
  const [shown,setShown]=useState(false);
  const [view,render]=useState<EditorStudyState<StandProgress>>();
  const [observed,observe]=useState<EditorObservation>();
  const [target,pick]=useState<ReviewTarget|null>();
  useEffect(()=>{
    const port=mountLeseStand(window,{
      render,open:()=>setShown(true),
      editor(){
        if (!editor.current) throw Error("stand:editor_unavailable");
        return editor.current.stand;
      },
      invalidateSelection:reason=>editor.current?.invalidateSelection(reason),
      revealInspector:result=>editor.current?.revealInspector(result),
    });
    link.current=port;
    return ()=>{port?.dispose();link.current=undefined;};
  },[]);
  if (!view) return null;
  const p=view.progress, zh=view.language.startsWith("zh"), t=guidedCopy(view.language);
  const active=view.mode==="live" || view.mode==="checking";
  const last=p?.rows.at(-1);
  const verified=view.mode==="done" && !view.superseded && !view.pending && !view.expired &&
    p?.rows.length===jobs && last && !!observed?.result && observed.projectId===last.projectId &&
    observed.versionId===last.versionId && observed.job?.job_id===last.jobId && observed.job.status==="completed";
  const review=verified ? studyPreview({language:view.language,scope:{...b,loads:b.loadsN.length},
    rows:p.rows,frames:p.frames,best:p.best??null,target,pick,loadLabel:(_,load)=>units(b.loadsN[load-1])}) : null;
  const displayed=review?.row??last;
  const choosing=active && (!p || p.index<2 || (p.index===2 && p.phase!=="confirmed"));
  const title=view.expired?t.expired:view.superseded?t.superseded:
    active?p?standTitle(p.stage,zh):(zh?"核对三维求解器":"Checking 3D solvers"):
    verified?p.best?(zh?"最轻达标方案":"Lightest passing trial")+" #"+p.best:(zh?"无达标设计":"No passing design"):
    view.mode==="failed"?t.failed:t.manual;
  const completed=p?.rows.length??0;
  const atResult=!!last && p?.stage==="solve" && p.phase==="confirmed";
  const index=review?.selection.index??Math.max(0,completed-Number(atResult));
  return <div className={css.root+" "+styles.stand} data-editor-mode={view.mode}>
    <section className={css.bar} lang={view.language} data-stand-follow="" data-step={p?.stage} data-phase={p?.phase} data-paused={view.paused||undefined}>
      <div className={css.current} role="status">
        <bdi>FEM {completed}/{jobs}</bdi><strong>{title}</strong>
        {p?.correction && active && <small>{zh?"修正脚本":"Correcting script"}</small>}
        {!active && view.pending && <small data-write-unconfirmed={view.pending}>{t.pending}</small>}
        {view.paused && <small>{p?.phase==="working"?t.pausing:t.paused}</small>}
      </div>
      <div className={css.values}>
        {(active || verified) && p && <>
          {p.stage==="design" && p.base>0 && <bdi>{zh?"修改基线":"Revise from"} #{p.base}</bdi>}
          {!choosing && p.stage!=="design" && <bdi>{p.stage==="geometry" && p.phase!=="confirmed"?(zh?"下一档":"Next"):(zh?"视口":"Viewport")} #{1+Math.floor(index/b.loadsN.length)} · {units(b.loadsN[index%b.loadsN.length])}</bdi>}
          {displayed && atResult && <bdi data-live-job={displayed.jobId} title={displayed.workerId+" · "+displayed.jobId}>
            V{displayed.version} · {displayed.maxMm.toFixed(5)} mm · {displayed.peakMPa.toFixed(3)} MPa</bdi>}
        </>}
      </div>
      {active && <div className={css.buttons}>
        <button type="button" data-follow-pause="" aria-pressed={!!view.paused}
          onClick={()=>link.current?.pause()}>{view.paused?t.resume:t.pause}</button>
        <button type="button" data-follow-take="" onClick={()=>link.current?.take()}>{t.take}</button>
      </div>}
      <progress value={p?p.index+Number(p.phase==="confirmed"):0} max={p?.total??1} aria-label={title}/>
    </section>
    {choosing && <SocketPlan zh={zh} areas={p?.areas}/>}
    {shown && <div className={css.editor} inert={choosing} {...review?.handoff} style={{gridArea:"2 / 1",visibility:choosing?"hidden":"visible"}}>
      <SavedCasePreview.Provider value={review?.layer??null}>
        <Editor follow={editor} observe={observe}/>
      </SavedCasePreview.Provider>
    </div>}
    {(active || verified) && p && p.designs.length>0 && <ol className={styles.trials}>
      {p.designs.map((d,i)=><li key={i} data-passing={d.passes} data-best={verified && p.best===i+1 || undefined}>
        <button type="button" id={"study-trial-"+(i+1)} data-review-trial={i+1} aria-pressed={review?.selection.design===i+1}
          aria-label={(zh?"查看方案":"Preview trial")+" #"+(i+1)+" · "+d.volumeCm3.toFixed(2)+" cm³ · "+
            d.maxMm.toFixed(5)+" mm · "+d.peakMPa.toFixed(3)+" MPa · "+(d.passes?(zh?"达标":"Pass"):(zh?"未达标":"Fail"))}
          disabled={!verified || p.frames?.size!==jobs} onClick={()=>pick({design:i+1})}>
          <span>#{i+1} · {d.volumeCm3.toFixed(2)} cm³</span>
          <bdi>{d.maxMm.toFixed(5)} mm · {d.peakMPa.toFixed(3)} MPa</bdi>
          <strong>{d.passes?(zh?"达标":"Pass"):(zh?"未达标":"Fail")}</strong>
        </button>
      </li>)}
    </ol>}
  </div>;
}
