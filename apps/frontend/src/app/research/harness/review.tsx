import { useState } from "react";
import type { HarnessProgress, LimitReview } from "@/lib/scripting/harness-run";
import { assess, changedGoal, requirements } from "../../../../../desktop-shared/src/harness-assessment";
import { comparisonReading, limitName } from "../../../../../desktop-shared/src/harness-readout";
import { harness } from "../../../../../desktop-shared/src/harness-tools";
import css from "./review.module.css";

export function ReviewLimit({review,rows,paused,language}:{
  review:LimitReview; rows:HarnessProgress["rows"]; paused:boolean; language:string;
}) {
  const zh=language.startsWith("zh");
  const [index,select]=useState(0);
  const [text,edit]=useState("");
  const original=requirements(review.goal);
  const bound=original.upper[index];
  const patch=bound && { ...bound,next:Number(text) };
  let revised:string|undefined;
  if (patch && text) {
    try { revised=changedGoal(review.goal,patch); }
    catch { /* A partial number or an unchanged limit is not a revision. */ }
  }
  const invalid=!!text && !revised;
  const within=(ok:boolean)=>ok ? (zh?"限内":"Within") : (zh?"超限":"Over");
  // The study frame intentionally does not allow HTML form submissions.
  function apply() {
    if (!paused && revised) review.confirm(patch);
  }
  return <div data-harness-review="" className={css.review} role="group" aria-label={zh?"接续条件":"Resume conditions"}>
    <div className={css.line}>
      {bound ? <>
        <label>{zh?"原上限":"Current limit"}
          <select value={index} onChange={e=>{ select(Number(e.target.value));edit(""); }}>
            {original.upper.map((item,i)=><option key={item.metric} value={i}>
              {limitName(item,language)} ≤ {item.limit} {item.unit}
            </option>)}
          </select>
        </label>
        <label>{zh?"新上限":"New limit"}
          <input type="number" step="any" min="0" value={text} autoComplete="off" aria-invalid={invalid}
            aria-describedby="review-status" onChange={e=>edit(e.target.value)}
            onKeyDown={e=>{
              if (e.key==="Enter" && !e.repeat && !e.nativeEvent.isComposing) {
                e.preventDefault();
                apply();
              }
            }}/> {bound.unit}
        </label>
      </> : <span>{zh?"原需求中没有可单独调整的明确上限。":"No single, explicit upper limit found in this request."}</span>}
      <details>
        <summary>{zh?"查看需求":"View request"}</summary>
        <bdi>{revised ?? review.goal}</bdi>
      </details>
    </div>
    {bound && <ol aria-live="polite">
      {rows.map(row=>{
        const check=assess(row,original).checks?.find(item=>item.metric===bound.metric);
        const next=check && revised ? check.value<=patch.next : check?.within;
        const reading=check && comparisonReading(check.value,bound.limit,revised?patch.next:bound.limit);
        return <li key={row.trial} data-limit-trial={row.trial} data-changed={check?.within!==next || undefined}>
          <strong>#{row.trial}</strong>
          {!check ? (zh?"未测此项":"Not measured") : <>
            <bdi>{reading} {bound.unit}</bdi>
            <span>{within(check.within)}{check.within!==next && <> → {within(!!next)}</>}</span>
          </>}
        </li>;
      })}
    </ol>}
    <div className={css.line}>
      <div id="review-status" role="status">
        <strong>{zh?"剩余":"Remaining"} · API × {harness.maxCalls-review.calls} · {zh?"求解":"Solves"} × {harness.maxSolves-rows.length}</strong>
        <span>{invalid ? (zh?"请输入不同于原值的正数。":"Enter a positive number different from the current limit.") :
          (zh?"沿用已核对的读数，不修改已有输入。确认后模型继续。":"Reuses verified readings. Saved inputs stay unchanged. Confirm to resume the model.")}</span>
      </div>
      <button type="button" data-keep-limit="" disabled={paused} onClick={()=>review.confirm(null)}>
        {zh?"按原条件继续":"Resume unchanged"}
      </button>
      {bound && <button type="button" data-apply-limit="" disabled={paused || !revised} onClick={apply}>
        {zh?"应用并交回模型":"Apply & resume"}
      </button>}
    </div>
  </div>;
}
