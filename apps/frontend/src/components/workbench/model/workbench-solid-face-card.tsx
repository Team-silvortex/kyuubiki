"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { solidSides, type FaceVector, type SolidSide } from "@/lib/models/solid-face-case";
import type { WorkbenchProjectContext } from "@/lib/workbench/project-context";
import { solidFaceAction, solidFaceSlot, prepareCurrentSolidWorkflow } from "@/lib/workbench/solid-face-workspace";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { submitWorkflowGraphJob } from "@/lib/api/runtime-client";
import { solidMeshSession, checkSolidMeshes } from "@/lib/workbench/solid-mesh-check";

type Props = {ctx:WorkbenchProjectContext; id:string | null; language:string; mode:string};
const copy = {
  en:{title:"3D solid · face loads",select:"Select a project to edit its solid case.",view:"Opposite view",
    hint:"Reference box · 2 × 1 × 0.5 m · 6 tetrahedra. Global force per face (N), not pressure.",
    face:"Face",apply:"Apply force",remove:"Remove",run:"Submit solid workflow",saved:"Export the project (.kyuubiki) to keep these declarations.",
    check:"Check three mesh levels", running:"Checking maximum displacement", stable:"Displacement stable: both changes ≤ 2%.",
    unstable:"Displacement not stable: a change exceeds 2%. Do not treat the finest value as converged.", failed:"Mesh check incomplete.",
    grid:"Nodes / tetrahedra", peak:"Peak |u| (m)", change:"Change",
    none:"No faces loaded",discard:"Discard edit",editing:"Apply or discard this edit before switching faces or submitting.",
    queued:"Submitted job",direct:"Switch to orchestrated mode to submit this workflow.", submitError:"Check job history before retrying."},
  zh:{title:"三维实体 · 面载荷",select:"请先选择项目，再编辑实体工况。",view:"查看对侧",
    hint:"基准块 · 2 × 1 × 0.5 m · 6 个四面体。输入每个面在全局坐标下的总力（N），不是压力。",
    face:"受力面",apply:"应用载荷",remove:"移除",run:"提交实体工作流",saved:"导出项目（.kyuubiki）即可保留这些声明。",
    check:"检查三档网格",running:"正在核对最大位移",stable:"最大位移已稳定：两次变化均不超过 2%。",
    unstable:"最大位移尚未稳定：至少一次变化超过 2%。不要把最细网格的结果当成收敛值。",failed:"网格检查未完成。",
    grid:"节点 / 四面体",peak:"最大位移 (m)",change:"变化",
    none:"尚无面载荷",discard:"放弃修改",editing:"请先应用或放弃本次修改，再切换受力面或提交。",
    queued:"已提交任务",direct:"请切换到编排模式再提交此工作流。",submitError:"重试前请先检查任务历史。"},
};

export function SolidFaceCard(props:Props) {
  const c = props.language.startsWith("zh") ? copy.zh : copy.en;
  return <details className="panel" data-solid-face-card><summary>{c.title}</summary>
    {props.id ? <Editor key={props.id} {...props} id={props.id} c={c}/> : <p>{c.select}</p>}</details>;
}

function Editor({ctx,id,mode,c}:Props & {id:string;c:typeof copy.en}) {
  const slot = solidFaceSlot(ctx,id);
  const data = useSyncExternalStore(slot.subscribe,slot.snapshot,() => null);
  const session = solidMeshSession(ctx,id);
  const check = useSyncExternalStore(session.subscribe,session.snapshot,session.snapshot);
  const [side,select] = useState<SolidSide>("x_max");
  const opposite = side.endsWith("_min");
  const [message,report] = useState(""), [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const faces = data?.faces ?? [];
  const force = faces.find(f=>f.side===side)?.total_force_n;
  const key = side + slot.revision();
  const [draft,setDraft] = useState<{key:string; values:string[]} | null>(null);
  const values = draft?.key === key ? draft.values : (force ?? [0,0,0]).map(String);
  const dirty = values.some((v,i)=>!v.trim() || Number(v)!==(force?.[i] ?? 0));
  const solving = busy || check.status==="running";
  const locked = dirty || solving;
  // The pilot solid has six axis-aligned faces. Draw only the three facing the camera.
  const polygons = ["190,98 126,124 126,82 190,56","36,92 126,124 126,82 36,50","100,24 190,56 126,82 36,50"];
  const read = () => solidFaceAction(ctx,id,"model/inspectSolidFace",{side});
  async function submit() {
    if (dirty || !faces.length || pending.current || mode !== "orchestrated_gui") return;
    pending.current = true; setBusy(true); report("");
    const owns = ctx.capture(), authority = captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs");
    try {
      const revision = slot.revision();
      const input = await prepareCurrentSolidWorkflow(ctx,id,{side,faceToken:read().faceToken});
      if (!owns() || !authority() || revision !== slot.revision()) return;
      const {job} = await submitWorkflowGraphJob(input.graph,input.input_artifacts);
      if (!job?.job_id) throw new Error(c.submitError);
      if (owns() && authority()) report(c.queued + ": " + job.job_id);
    } catch (err) {
      if (owns() && authority()) report(String(err) + " " + c.submitError);
    } finally { pending.current = false; setBusy(false); }
  }
  return <div><p>{c.hint}</p>
    <svg viewBox="18 12 193 124" style={{width:"100%",maxHeight:180}} aria-label={c.face}>
      {polygons.map((points,i) => {
        const s = solidSides[2*i+(opposite ? 0 : 1)];
        return <polygon key={s} points={points} data-solid-side={s} aria-label={s} aria-pressed={side===s} role="button"
          aria-disabled={locked} tabIndex={locked ? -1 : 0} onClick={() => !locked && select(s)} onKeyDown={e => {if(e.key==="Enter" || e.key===" ") {e.preventDefault(); if (!locked) select(s);}}}
          style={{cursor:locked ? "default" : "pointer"}} fill={side===s ? "#d99646" : faces.some(f=>f.side===s) ? "#498a89" : ["#52616c","#667785","#8093a0"][i]}
          stroke="currentColor" strokeWidth="1"><title>{s}</title></polygon>;
      })}
    </svg>
    <div className="button-row"><button type="button" disabled={locked} onClick={()=>select(solidSides[solidSides.indexOf(side)^1])}>{c.view}</button>
      <label>{c.face} <select disabled={locked} value={side} onChange={e=>select(e.target.value as SolidSide)}>
        {solidSides.map(s=><option key={s}>{s}</option>)}</select></label></div>
    <ForceForm c={c} values={values} set={values=>setDraft({key,values})} discard={()=>setDraft(null)} dirty={dirty} busy={solving} applied={!!force}
      apply={value=>{try {solidFaceAction(ctx,id,"model/setSolidFace",{side,faceToken:read().faceToken,total_force_n:value});report("");}
        catch(err){report(String(err));}}}/>
    <ul>{faces.map(f=><li key={f.side}>{f.side}: ({f.total_force_n.join(", ")}) N</li>)}</ul>
    <p>{faces.length ? c.saved : c.none}</p>
    <button type="button" disabled={locked || !faces.length || mode!=="orchestrated_gui"} onClick={()=>void submit()}>{c.run}</button>
    <button type="button" disabled={locked || !faces.some(f=>f.total_force_n.some(x=>x!==0)) || mode!=="orchestrated_gui"}
      onClick={()=>{report("");const owns=ctx.capture(),revision=slot.revision();
        void checkSolidMeshes(ctx,id,{side,faceToken:read().faceToken}).catch(e=>{
          if (owns() && slot.currentAuthority() && revision===slot.revision()) report(String(e));
        });}}>{c.check}</button>
    {!dirty && check.status!=="idle" && <section aria-live="polite" data-solid-check={check.status}>
      <p>{c[check.status]} {check.status==="running" && `(${check.rows.length}/3)`}</p>
      {check.rows.length>0 && <table><thead><tr><th>{c.grid}</th><th>{c.peak}</th><th>{c.change}</th></tr></thead>
        <tbody>{check.rows.map(r=><tr key={r.jobId}><td>{r.nodes} / {r.elements}</td><td>{r.displacement.toExponential(4)}</td>
          <td>{r.change===null ? "–" : (100*r.change).toFixed(2)+"%"}</td></tr>)}</tbody></table>}
      {check.status==="failed" && <p>{check.error} {check.jobId} {c.submitError}</p>}
    </section>}
    {mode!=="orchestrated_gui" && <p>{c.direct}</p>}<p role="status">{message}</p>
  </div>;
}

function ForceForm({c,values,set,discard,dirty,busy,applied,apply}:{c:typeof copy.en;values:string[];set:(v:string[])=>void;
  discard:()=>void;dirty:boolean;busy:boolean;applied:boolean;apply:(f:FaceVector|null)=>void}) {
  return <form onSubmit={e=>{e.preventDefault();apply(values.map(Number) as FaceVector);}}>
    <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:6}}>
      {values.map((v,i)=><label key={i}>F{"xyz"[i]} (N)<input style={{width:"100%",minWidth:0}} type="number"
        required disabled={busy} step="any" value={v} onChange={e=>set(values.map((n,j)=>i===j?e.target.value:n))}/></label>)}</div>
    <div className="button-row"><button type="submit" disabled={busy}>{c.apply}</button>
      {dirty && <button type="button" onClick={discard}>{c.discard}</button>}
      <button type="button" disabled={busy || dirty || !applied} onClick={()=>apply(null)}>{c.remove}</button></div>
    {dirty && <p>{c.editing}</p>}
  </form>;
}
