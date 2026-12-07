"use client";

import {useEffect,useRef,useState} from "react";
import type {WorkbenchProjectContext} from "@/lib/workbench/project-context";
import {solidFaceAction} from "@/lib/workbench/solid-face-workspace";
import type {SolidSide} from "@/lib/models/solid-face-case";
import type {readSolidStudy} from "@/lib/workbench/durable-solid-study";
import {captureWorkbenchApiAuthority} from "@/lib/api/auth-context";

type View=Awaited<ReturnType<typeof readSolidStudy>>;
export function SolidBackgroundStudy({ctx,id,side,canStart,canCompare,orchestrated,language,order,setOrder}:{
  ctx:WorkbenchProjectContext;id:string;side:SolidSide;canStart:boolean;canCompare:boolean;orchestrated:boolean;language:string;
  order:"P1"|"P2";setOrder:(order:"P1"|"P2")=>void;
}) {
  const zh=language.startsWith("zh");
  const [input,setInput]=useState(""),[watch,setWatch]=useState<{id:string;current:()=>boolean}|null>(null);
  const [result,setResult]=useState<View|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const pending=useRef(false),mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    if (!watch || !orchestrated) return;
    let active=true,timer:ReturnType<typeof setTimeout>|undefined;
    const owns=ctx.capture();
    async function refresh(runId:string) {
      try {
        const {readSolidStudy}=await import("@/lib/workbench/durable-solid-study");
        if (!active || !owns()) return;
        if (!watch?.current()) throw new Error(zh?"连接已切换，请在原 Orchestra 中重新读取。":"Connection changed. Read the study from its original Orchestra.");
        const study=await readSolidStudy(ctx,id,{runId});
        if (!active || !owns()) return;
        setResult(study);
        if (study.status==="running") timer=setTimeout(()=>void refresh(runId),1000);
      } catch(e) {if (active && owns()) {setResult(null);setError(String(e));}}
    }
    void refresh(watch.id);
    return ()=>{active=false;clearTimeout(timer);};
  },[watch,ctx,id,orchestrated,zh]);
  function inspect(runId:string) {setError("");setResult(null);setWatch({id:runId,current:captureWorkbenchApiAuthority("/api/v1/jobs")});}
  const percent=(change:number|null)=>change===null?"—":(change*100).toFixed(2)+"%";
  const waiting=busy || (!!watch && !error && (!result || result.status==="running"));
  async function start(directional=false,resumeFrom?:string) {
    if (pending.current || !(directional?canCompare:canStart)) return;
    pending.current=true;setBusy(true);setError("");setWatch(null);setResult(null);
    const owns=ctx.capture();
    try {
      const {faceToken}=solidFaceAction(ctx,id,"model/inspectSolidFace",{side});
      const {startSolidStudy}=await import("@/lib/workbench/durable-solid-study");
      if (!mounted.current || !owns()) return;
      const {runId}=await startSolidStudy(ctx,id,{side,faceToken,...(directional?{study:"cantilever_axes"}:{elementOrder:resumeFrom?"P2":order}),...(resumeFrom && {resumeFrom})});
      if (mounted.current && owns()) {setInput(runId);inspect(runId);}
    } catch(e) {if (mounted.current && owns()) setError(input.trim()
      ? (zh?"没有确认新的研究 ID，保留原 ID。请先核对任务历史。":"No new study ID confirmed. The previous ID was kept; check job history before retrying.")+" "+String(e)
      : String(e));}
    finally {pending.current=false;if (mounted.current) setBusy(false);}
  }
  return <section data-solid-background-study>
    <label>{zh?"后台研究阶次":"Background element order"} <select value={order} disabled={waiting}
      onChange={e=>setOrder(e.target.value==="P2"?"P2":"P1")}><option value="P1">P1 · Tet4</option><option value="P2">P2 · Tet10</option></select></label>
    <button type="button" disabled={!canStart || waiting}
      onClick={()=>void start()}>{zh?"后台检查三档网格":"Check three grids in background"}</button>
    <button type="button" disabled={!canCompare || waiting} onClick={()=>void start(true)}>
      {zh?"后台对照悬臂梁长度与厚度加密":"Compare cantilever length vs thickness in background"}</button>
    <small>{zh?"悬臂梁对照固定使用 P1 基准工况，不修改项目载荷。":"The cantilever comparison always uses the P1 reference case, not your project loads."}</small>
    <p>{zh?"保存研究 ID，关闭窗口不会停止求解。":"Keep the study ID. Closing this window does not stop the solve."}</p>
    <label>{zh?"研究 ID":"Study ID"} <input value={input} maxLength={256} disabled={busy} onChange={e=>{
      setWatch(null);setResult(null);setError("");setInput(e.target.value);
    }}/></label>
    <button type="button" disabled={busy || !orchestrated || !input.trim()} onClick={()=>inspect(input.trim())}>
      {zh?"读取研究":"Read study"}</button>
    {error && <p role="alert">{error}</p>}
    {result && <div data-solid-study-status={result.status} aria-live="polite">
      {result.status==="failed"?<><strong>{zh?"研究未完成，没有收敛报告。":"Study did not complete. No convergence report is available."}</strong>
        <p>{result.solverBuildMismatch
          ? (zh?"Agent 的求解器构建与原研究不一致或无法验证。请换回同一构建再续算，或从头重算三档网格。":"Agent solver build differs or could not be verified. Restore the original build to resume, or start all three grids from scratch.")
          : (zh?"读取此 ID 不会重算。检查 Agent 和工况后，可手动提交一项新研究。":"Reading this ID will not restart the solve. Check the Agent and case before submitting a new study.")}</p>
        {result.resumableGrids && <button type="button" disabled={!canStart || waiting}
          onClick={()=>void start(false,result.runId)}>{zh?`复用已完成的 ${result.resumableGrids} 档，继续 Tet10 研究`:`Resume Tet10 using ${result.resumableGrids} completed ${result.resumableGrids===1?"grid":"grids"}`}</button>}
        <details><summary>{zh?"运行时原因":"Runtime details"}</summary>{result.error}</details></>:result.status==="running"?(zh?"计算中":"Running"):
        result.status==="compared"?(zh?"分方向对照完成；不代表网格已收敛。":"Directional comparison complete; not a convergence verdict."):
        result.status==="stable"?(zh?"峰值变化已稳定":"Peak change stable"):(zh?"网格尚未稳定":"Mesh not stable")}
      {result.status==="compared" && <><table><thead><tr>
        <th>X × Y × Z</th><th>{zh?"端部挠度 (µm)":"Tip Z (µm)"}</th><th>{zh?"应变能 (µJ)":"Energy (µJ)"}</th>
      </tr></thead><tbody>{result.rows.map(r=><tr key={r.grid.join("x")}><th>{r.grid.join(" × ")}</th>
        <td>{(r.bending.tipZM*1e6).toPrecision(4)} ({percent(r.bending.tipChange)})</td>
        <td>{(r.bending.energyJ*1e6).toPrecision(4)} ({percent(r.bending.energyChange)})</td></tr>)}</tbody></table>
        <small>{zh?"行内变化率只与本方向上一档比较。":"Row changes compare to the previous grid on the same axis."}</small>
        <p>{zh?"相对共用基准的末档变化（长度 / 厚度）：":"Final change from the shared baseline (length / thickness): "}
          {zh?"挠度 ":"tip "}{percent(result.axisComparison.tip.length)} / {percent(result.axisComparison.tip.thickness)}; {" "}
          {zh?"应变能 ":"energy "}{percent(result.axisComparison.energy.length)} / {percent(result.axisComparison.energy.thickness)}</p></>}
      {(result.status==="stable" || result.status==="unstable") && <><p>{zh?"中心探针：":"Center probe: "}{zh?({stable:"稳定",unstable:"尚未稳定",indeterminate:"无法判定"}[result.probeStatus??"indeterminate"]):result.probeStatus}</p>
        <strong>{result.elementOrder==="P2"?"P2 · Tet10":"P1 · Tet4"}</strong><table><thead><tr>
        <th>{zh?"节点":"Nodes"}</th><th>{zh?"最大位移 (m)":"Peak (m)"}</th>
      </tr></thead><tbody>{result.rows.map(r=><tr key={r.output}><td>{r.nodes}</td><td>{r.displacement.toExponential(4)}
        {r.change!==null && <><br/><small>Δ {percent(r.change)}</small></>}</td></tr>)}</tbody></table>
        <details><summary>{zh?"中心探针和峰值位置":"Center probe and peak location"}</summary>
          <ul>{result.rows.map(r=><li key={r.output}>{r.nodes} {zh?"节点":"nodes"}: {r.probe.magnitude.toExponential(4)} m
            {" ("+percent(r.probe.change)+"); "}{zh?"峰值坐标":"peak at"} ({r.peak.position.join(", ")}) m</li>)}</ul>
        </details><details><summary>{zh?"存档工况":"Archived case"}</summary><p>{result.support}</p>
          <ul>{result.faces.map(f=><li key={f.side}>{f.side}: {"pressure_pa" in f?f.pressure_pa+" Pa":"("+f.total_force_n.join(", ")+") N"}</li>)}</ul>
        </details><details><summary>{zh?"支反力和能量":"Balance and energy"}</summary>
          <ul>{result.rows.map(r=><li key={r.output}>{r.nodes} {zh?"节点":"nodes"}
            <br/>{zh?"支反力":"Reaction"}: ({r.reaction.map(v=>v.toPrecision(4)).join(", ")}) N
            <br/>{zh?"力矩":"Moment"}: ({r.reactionMoment.map(v=>v.toPrecision(4)).join(", ")}) N·m
            {r.energyJ!==undefined && <><br/>{zh?"应变能":"Energy"}: {r.energyJ.toExponential(5)} J</>}</li>)}</ul>
        </details></>}
    </div>}
  </section>;
}
