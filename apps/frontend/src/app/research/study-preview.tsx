"use client";

import type { KeyboardEvent, PointerEvent } from "react";
import { buildCaseLayer, stressRamp } from "@/components/workbench/model/load-case-view";
import { caseViewCopy } from "@/components/workbench/model/load-case-view-copy";
import { reviewFrame, reviewTarget, type ReviewFrame, type ReviewScope, type ReviewTarget } from "@/lib/models/study-review";
import type { TrussProof } from "../../../../desktop-shared/src/truss-study";
import styles from "@/components/workbench/model/workbench-case-viewport.module.css";

type Props = {
  language:string; scope:ReviewScope; rows:readonly TrussProof[];
  frames?:ReadonlyMap<string,ReviewFrame>;
  best:number|null; target:ReviewTarget|null|undefined; pick:(target:ReviewTarget|null)=>void;
  loadLabel:(design:number,load:number)=>string;
};

// Undefined follows the accepted recommendation once. Null is a deliberate
// return to the editable head, not a request to auto-select again.
export function studyPreview({language,scope,rows,frames,best,target,pick,loadLabel}:Props) {
  if (!frames || target===null || (!target && !best) || rows.length!==scope.designs*scope.loads) return null;
  const selection=reviewTarget(scope,rows,target ?? {design:best!});
  const {field,design,load,index}=selection;
  const row=rows[index], source=reviewFrame(row,frames.get(row.jobId));
  if (!source) return null;
  const stress=field==="stress";
  const maxU=Math.max(...rows.map(r=>r.maxMm));
  const maxS=Math.max(...rows.map(r=>r.peakMPa));
  const view=buildCaseLayer(source.kind,source.model,source.fields,stress,maxU/1000,maxS*1e6);
  const c=caseViewCopy(language);
  const revision="#"+design+" · V"+row.version;
  const title=revision+" · "+(stress?c.axial:c.deformation);
  const exit=()=>pick(null);
  const bar=<div className={styles.bar} data-study-preview={row.version} data-review-design={design}
    data-review-job={row.jobId} data-review-field={field} data-case-layout="single"
    role="group" aria-label={c.title}>
    <label className={styles.picker}>
      <span>{c.title}</span>
      <select value={design} onChange={e=>pick({design:Number(e.currentTarget.value)})} style={{width:"10ch"}}>
        {Array.from({length:scope.designs},(_,i)=><option key={i} value={i+1}>#{i+1}{best===i+1?" *":""}</option>)}
      </select>
    </label>
    <select data-review-load="" value={load} title={loadLabel(design,load)} aria-label={loadLabel(design,load)}
      onChange={e=>pick({design,field,load:Number(e.currentTarget.value)})} style={{flex:"1 1 16ch"}}>
      {Array.from({length:scope.loads},(_,i)=>{
        const item=rows[(design-1)*scope.loads+i];
        return <option key={item.jobId} value={i+1} disabled={!reviewFrame(item,frames.get(item.jobId))}>
          V{item.version} · {loadLabel(design,i+1)}
        </option>;
      })}
    </select>
    <div className={styles.switches}>
      {(["deformation","stress"] as const).map(metric=>{
        const peak=reviewTarget(scope,rows,{design,field:metric});
        const item=rows[peak.index];
        const caption=metric==="stress"?"max |σ|":"max |u|";
        return <button type="button" key={metric} id={"study-peak-"+metric}
          title={(metric==="stress"?c.axial:c.deformation)+" · V"+item.version}
          disabled={!reviewFrame(item,frames.get(item.jobId))}
          aria-pressed={metric===field && peak.index===index}
          onClick={()=>pick({design,field:metric})}>{caption}</button>;
      })}
    </div>
    <output className={styles.readout} dir="ltr">
      {stress?<span className={styles.ramp}>−<i style={{background:"linear-gradient(to right,"+stressRamp.join(",")+")"}}/>
        +{Number(maxS.toPrecision(4))} MPa</span>:<span>{c.deformation} ×{Number(view.scale.toPrecision(4))}</span>}
    </output>
    <button type="button" id="study-return-head" onClick={exit}>{c.model} · V{rows.at(-1)!.version}</button>
  </div>;
  // A manual handoff must never route a new edit to an earlier trial.
  const onPointerDownCapture=(event:PointerEvent)=>{
    if (!(event.target instanceof Element && event.target.closest("[data-study-preview],.canvas-stage"))) exit();
  };
  const onKeyDownCapture=(event:KeyboardEvent)=>{
    if (event.key==="Escape") {
      event.stopPropagation();
      exit();
    } else if (!(event.target instanceof Element && event.target.closest("[data-study-preview]")) &&
        (event.key.length===1 || ["Delete","Backspace","Enter"].includes(event.key))) exit();
  };
  return {selection,row,layer:{bar,overrides:{...view.overrides,trussTitle:title,truss3dTitle:title,
    hiddenTrussMaterialIds:[],hiddenTruss3dMaterialIds:[]}},handoff:{onPointerDownCapture,onKeyDownCapture}};
}
