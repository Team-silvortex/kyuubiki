"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { boxFaceResultant, clampBoundary, clampForSide, solidSides, type SolidClamp, type SolidSide } from "@/lib/models/solid-face-case";
import type { WorkbenchProjectContext } from "@/lib/workbench/project-context";
import { solidFaceAction, solidFaceSlot, prepareCurrentSolidWorkflow } from "@/lib/workbench/solid-face-workspace";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { submitWorkflowGraphJob } from "@/lib/api/runtime-client";
import { solidMeshSession, checkSolidMeshes, type SolidReference, type SolidStudy } from "@/lib/workbench/solid-mesh-check";
import { modelingActive,solidAutomation } from "@/lib/workbench/solid-modeling-automation";
import { SolidAutomationControls } from "./solid-automation-controls";
import { SolidBackgroundStudy } from "./solid-background-study";
import styles from "./workbench-solid-face-card.module.css";

type Props = {ctx:WorkbenchProjectContext; id:string | null; language:string; mode:string};
const copy = {
  en:{title:"3D solid · face loads",select:"Select a project to edit its solid case.",view:"Opposite view",
    hint:"Reference box · 2 × 1 × 0.5 m · 6 tetrahedra. Positive pressure acts inward; negative pressure acts outward.",
    loadKind:"Load type",totalForce:"Total force (N)",pressure:"Normal pressure (Pa)",applyPressure:"Apply pressure",
    face:"Face",apply:"Apply force",remove:"Remove",run:"Submit solid workflow",saved:"Export the project (.kyuubiki) to keep these declarations.",
    check:"Check three mesh levels", running:"Checking peak and center displacements", stable:"Peak displacement stable: both changes ≤ 2%.",
    reference:"Solver references · tension and shear",axialTitle:"Uniaxial tension",referenceRun:"Verify analytical solution (3 jobs)",
    shearTitle:"Pure XY shear",shearRun:"Verify pure shear (3 jobs)",shearHint:"Four balanced face loads. Expected: 700 Pa shear stress, engineering shear strain 2.6 × 10⁻⁸ and 13 nm center displacement along +X.",
    bend:"Cantilever bending · mesh study",bendRun:"Check cantilever bending (3 jobs)",
    axisDone:"Directional comparison complete, not a convergence verdict.",
    axisHint:"Same node and element counts per pair. Row changes use the previous grid on that axis.",
    axisSummary:"Larger change from the common baseline at the final budget",tip:"Tip deflection",stored:"Energy",
    length:"length (X)",thickness:"thickness (Z)",tie:"indistinguishable",
    bendHint:"Clamped at x_min, −350 N along Z at x_max. Compare the same end-face center and total strain energy. Project loads are unchanged.",
    tipZ:"End-center Z (µm)",energy:"Strain energy (µJ)",bendStable:"Both refinement steps changed tip deflection and energy by at most 2%. This is not an exact-solution check.",
    bendUnstable:"Mesh not stable: tip deflection or energy changed by more than 2%. Do not use the finest result as converged.",
    referenceHint:"Independent 350 N tension case, zero Poisson ratio. Expected: 20 nm at the tip, 700 Pa axial stress. Does not change project loads.",
    poissonRun:"Verify free contraction (3 jobs)",poissonTitle:"Free lateral contraction · ν = 0.30",
    poissonHint:"Symmetry planes restrain only their normal direction. Expected center (X, Y, Z): (10, −1.5, −0.75) nm.",
    centerVector:"Center (X, Y, Z) in nm", strainError:"Max strain error",
    verified:"All three grids match the analytical reference.",outside_tolerance:"At least one grid missed the analytical tolerance.",
    uError:"Max |Δu| (m)",sError:"Max |Δσ| (Pa)",eError:"|Δenergy| (J)",
    support:"Project support",compare:"Compare supports (6 jobs)",point:"Three point supports",area:"Clamped",
    fixedOnly:"To check displacement changes, apply a nonzero load outside the clamped face.",
    compareHint:"Same loads and material; different boundary conditions. Compare changes within each series.",
    compared:"Both peak and center met the 2% criterion in both series.",notComparedStable:"Not all four displacement checks met the 2% criterion.",
    peakBrief:"Peak",centerBrief:"Center",fixed:"support nodes",passed:"stable",notPassed:"not stable",
    unstable:"Peak displacement not stable: a change exceeds 2%. Do not treat the finest value as converged.", failed:"Mesh check incomplete.",
    grid:"Nodes / tetrahedra", peak:"Peak |u| (m)", probe:"Center |u| (m)", probeHint:"Fixed center (1, 0.5, 0.25) m · changes compare displacement vectors.",
    interpolated:"Edge midpoint",node:"Mesh node",ties:"nodes share the peak",probeStable:"Center stable",probeUnstable:"Center not stable",
    probeUnknown:"Center stability indeterminate", unavailable:"not measurable",
    none:"No faces loaded",discard:"Discard edit",editing:"Apply or discard this edit before switching faces or submitting.",
    queued:"Submitted job",direct:"Switch to orchestrated mode to submit this workflow.", submitError:"Check job history before retrying."},
  zh:{title:"三维实体 · 面载荷",select:"请先选择项目，再编辑实体工况。",view:"查看对侧",
    hint:"基准块 · 2 × 1 × 0.5 m · 6 个四面体。法向压力取正时朝内，取负时朝外。",
    loadKind:"载荷类型",totalForce:"总力（N）",pressure:"法向压力（Pa）",applyPressure:"应用压力",
    face:"受力面",apply:"应用载荷",remove:"移除",run:"提交实体工作流",saved:"导出项目（.kyuubiki）即可保留这些声明。",
    check:"检查三档网格",running:"正在核对最大位移",stable:"最大位移已稳定：两次变化均不超过 2%。",
    reference:"求解器基准 · 拉伸与剪切",axialTitle:"单轴拉伸",referenceRun:"核验解析解（3 个任务）",
    shearTitle:"XY 纯剪切",shearRun:"核验纯剪切（3 个任务）",shearHint:"四个面的切向力自平衡。理论剪应力为 700 Pa，工程剪应变为 2.6 × 10⁻⁸，中心沿 +X 移动 13 nm。",
    bend:"悬臂弯曲 · 网格加密",bendRun:"检查悬臂弯曲（3 个任务）",
    axisDone:"已完成分方向对照；这不是收敛判定。",
    axisHint:"每对网格的节点数和单元数相同。表内变化率以同方向的上一档网格为对照。",
    axisSummary:"在最后一档规模下，相对共同基线变化更大的方向",tip:"端部挠度",stored:"应变能",
    length:"长度（X）",thickness:"厚度（Z）",tie:"无可区分的差异",
    bendHint:"x_min 面固支，x_max 面沿 Z 方向受 −350 N 总力。比较同一端面中心的挠度和总应变能，不修改项目载荷。",
    tipZ:"端面中心 Z 位移（µm）",energy:"应变能（µJ）",bendStable:"两次加密的端部挠度和应变能变化均不超过 2%。这不是解析解验证。",
    bendUnstable:"网格尚未稳定：端部挠度或应变能的加密变化超过 2%。不要将最细档结果视为已收敛。",
    referenceHint:"独立的 350 N 拉伸工况，泊松比为零。理论端面位移 20 nm，轴向应力 700 Pa；不修改项目载荷。",
    poissonRun:"核验自由横向收缩（3 个任务）",poissonTitle:"自由横向收缩 · ν = 0.30",
    poissonHint:"三个对称面只约束各自的法向位移。理论中心位移 (X, Y, Z) 为 (10, −1.5, −0.75) nm。",
    centerVector:"中心位移 (X, Y, Z)，nm",strainError:"最大应变误差",
    verified:"三档网格均符合解析解。",outside_tolerance:"至少一档网格的误差超过解析基准容限。",
    uError:"最大位移误差 (m)",sError:"最大应力误差 (Pa)",eError:"应变能误差 (J)",
    support:"项目支承",compare:"对照两种支承（6 个任务）",point:"三点支承",area:"整面固支",
    fixedOnly:"要检查位移随网格的变化，请在固支面以外施加非零载荷。",
    compareHint:"载荷和材料相同，边界条件不同。请比较各组内部的加密变化率。",
    compared:"两组的峰值和中心位移均达到 2% 判据。",notComparedStable:"两组的四项位移检查未全部达到 2% 判据。",
    peakBrief:"峰值",centerBrief:"中心",fixed:"个支承节点",passed:"已稳定",notPassed:"未稳定",
    unstable:"最大位移尚未稳定：至少一次变化超过 2%。不要把最细网格的结果当成收敛值。",failed:"网格检查未完成。",
    grid:"节点 / 四面体",peak:"最大位移 (m)",probe:"中心位移模长 (m)",probeHint:"固定中心 (1, 0.5, 0.25) m；测点变化率比较位移向量。",
    interpolated:"边中点插值",node:"网格节点",ties:"个节点并列峰值",probeStable:"中心位移已稳定",probeUnstable:"中心位移尚未稳定",
    probeUnknown:"中心位移稳定性无法判定",unavailable:"无法计算",
    none:"尚无面载荷",discard:"放弃修改",editing:"请先应用或放弃本次修改，再切换受力面或提交。",
    queued:"已提交任务",direct:"请切换到编排模式再提交此工作流。",submitError:"重试前请先检查任务历史。"},
};

export function SolidFaceCard(props:Props) {
  const c = props.language.startsWith("zh") ? copy.zh : copy.en;
  return <details className={`panel ${styles.card}`} data-solid-face-card><summary>{c.title}</summary>
    {props.id ? <Editor key={props.id} {...props} id={props.id} c={c}/> : <p>{c.select}</p>}</details>;
}

const noUpdates=()=>()=>{};
function Editor({ctx,id,mode,c,language}:Props & {id:string;c:typeof copy.en}) {
  const slot = solidFaceSlot(ctx,id);
  const owns=ctx.capture();
  const editorCurrent=()=>owns() && ctx.current().projectId===id && slot.currentAuthority();
  const automation=solidAutomation(ctx,id);
  const frame=useSyncExternalStore(automation.subscribe,automation.snapshot,automation.snapshot);
  const active=modelingActive(frame), quiet=active && frame.mode==="quiet";
  const data = useSyncExternalStore(quiet?noUpdates:slot.subscribe,slot.snapshot,() => null);
  const draft = useSyncExternalStore(slot.subscribe,slot.draft,() => null);
  const session = solidMeshSession(ctx,id);
  const check = useSyncExternalStore(quiet?noUpdates:session.subscribe,session.snapshot,session.snapshot);
  const [manualSide,select] = useState<SolidSide>("x_max");
  const [order,setOrder]=useState<"P1"|"P2">("P1");
  const side=draft?.side ?? (active && frame.side ? frame.side : manualSide);
  const opposite = side.endsWith("_min");
  const [message,report] = useState(""), [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const faces = data?.faces ?? [];
  const support=data?.support ?? "three_points";
  const comparedFace=clampBoundary(support==="three_points" ? "clamp_x_min" : support).side;
  const loaded=faces.filter(f=>boxFaceResultant(f).some(v=>v!==0));
  const offClamp=loaded.some(f=>f.side!==comparedFace);
  function clampLabel(clamp:SolidClamp) {
    const {side,areaM2}=clampBoundary(clamp);
    return `${c.area} ${side} · ${areaM2} m²`;
  }
  const face=faces.find(f=>f.side===side);
  const force=face?boxFaceResultant(face):null;
  const pressure=draft?!!draft.pressure:!!face && "pressure_pa" in face;
  const values=draft?.values ?? (face && "pressure_pa" in face?[face.pressure_pa]:force??[0,0,0]).map(String);
  const dirty = draft!==null;
  const solving = busy || check.status==="running" || active;
  const locked = dirty || solving;
  // The pilot solid has six axis-aligned faces. Draw only the three facing the camera.
  const polygons = ["190,98 126,124 126,82 190,56","36,92 126,124 126,82 36,50","100,24 190,56 126,82 36,50"];
  const read = () => solidFaceAction(ctx,id,"model/inspectSolidFace",{side});
  const canCheck=!locked && mode==="orchestrated_gui";
  function checkMeshes(compare:boolean,reference?:SolidReference|SolidStudy) {
    report(""); const owns=ctx.capture(),revision=slot.revision();
    void checkSolidMeshes(ctx,id,{side,faceToken:read().faceToken,...(compare && {compareSupports:true}),
      ...(reference==="cantilever_bending" || reference==="cantilever_axes"?{study:reference}:reference && {reference})}).catch(e=>{
      if (owns() && slot.currentAuthority() && revision===slot.revision()) report(String(e));
    });
  }
  async function submit() {
    if (dirty || !faces.length || pending.current || mode !== "orchestrated_gui") return;
    pending.current = true; setBusy(true); report("");
    const owns = ctx.capture(), authority = captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs");
    try {
      const scope = slot.controlScope(ctx);
      const input = await prepareCurrentSolidWorkflow(ctx,id,{side,faceToken:read().faceToken});
      if (!owns() || !authority() || slot.draft() || scope !== slot.controlScope(ctx)) return;
      const {job} = await submitWorkflowGraphJob(input.graph,input.input_artifacts);
      if (!job?.job_id) throw new Error(c.submitError);
      if (owns() && authority()) report(c.queued + ": " + job.job_id);
    } catch (err) {
      if (owns() && authority()) report(String(err) + " " + c.submitError);
    } finally { pending.current = false; setBusy(false); }
  }
  const controls=<SolidAutomationControls ctx={ctx} id={id} language={language} frame={frame} order={order} setOrder={setOrder}
    empty={!faces.length} locked={locked} orchestrated={mode==="orchestrated_gui"} clamped={support!=="three_points"}/>;
  return <div className={styles.body}>{controls}{!quiet && <><p>{c.hint}</p>
    {frame.preview ? <svg data-solid-mesh-preview={frame.preview.nodes} viewBox="16 2 172 110"
      style={{width:"100%",maxHeight:180}} aria-label={c.grid+": "+frame.preview.nodes+" / "+frame.preview.elements}>
      <path d={frame.preview.path} fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> :
    <svg viewBox="18 12 193 124" style={{width:"100%",maxHeight:180}} aria-label={c.face}>
      {polygons.map((points,i) => {
        const s = solidSides[2*i+(opposite ? 0 : 1)];
        return <polygon key={s} points={points} data-solid-side={s} aria-label={s} aria-pressed={side===s} role="button"
          aria-disabled={locked} tabIndex={locked ? -1 : 0} onClick={() => !locked && select(s)} onKeyDown={e => {if(e.key==="Enter" || e.key===" ") {e.preventDefault(); if (!locked) select(s);}}}
          style={{cursor:locked ? "default" : "pointer"}} fill={side===s ? "#d99646" : faces.some(f=>f.side===s) ? "#498a89" : ["#52616c","#667785","#8093a0"][i]}
          stroke="currentColor" strokeWidth="1"><title>{s}</title></polygon>;
      })}
    </svg>}
    <div className={styles.face}><button type="button" disabled={locked} onClick={()=>select(solidSides[solidSides.indexOf(side)^1])}>{c.view}</button>
      <label>{c.face} <select disabled={locked} value={side} onChange={e=>select(e.target.value as SolidSide)}>
        {solidSides.map(s=><option key={s}>{s}</option>)}</select></label></div>
    <label>{c.loadKind} <select value={pressure?"pressure":"force"} disabled={locked} onChange={e=>{
      if (!editorCurrent()) return;
      const next=e.target.value==="pressure";
      slot.editDraft(side,next?[""]:(force??[0,0,0]).map(String),next);
    }}><option value="force">{c.totalForce}</option><option value="pressure">{c.pressure}</option></select></label>
    <ForceForm c={c} pressure={pressure} values={values} set={values=>{if (editorCurrent()) slot.editDraft(side,values,pressure);}}
      discard={()=>{if (editorCurrent()) {select(side);slot.discardDraft();}}} dirty={dirty} busy={solving} applied={!!force}
      apply={value=>{try {
        if (!editorCurrent()) return;
        if (dirty && value!==null) {select(side);slot.applyDraft(side);}
        else solidFaceAction(ctx,id,"model/setSolidFace",{side,faceToken:read().faceToken,
          ...(pressure && value!==null ? {pressure_pa:value[0]}:{total_force_n:value})});
        report("");}
        catch(err){report(String(err));}}}/>
    <ul>{faces.map(f=><li key={f.side}>{f.side}: {"pressure_pa" in f && <>{f.pressure_pa} Pa · </>}({boxFaceResultant(f).join(", ")}) N</li>)}</ul>
    <label>{c.support} <select aria-label={c.support} disabled={locked} value={support} onChange={e=>{
          try {solidFaceAction(ctx,id,"model/setSolidSupport",{side,faceToken:read().faceToken,support:e.target.value});report("");}
          catch(err){report(String(err));}
        }}>
      <option value="three_points">{c.point}</option>
      {solidSides.map(s=><option key={s} value={clampForSide(s)}>{clampLabel(clampForSide(s))}</option>)}
    </select></label>
    <p>{faces.length ? c.saved : c.none}</p>
    <button type="button" disabled={locked || !faces.length || mode!=="orchestrated_gui"} onClick={()=>void submit()}>{c.run}</button>
    <SolidBackgroundStudy ctx={ctx} id={id} side={side} order={order} setOrder={setOrder} canStart={canCheck && !!loaded.length && (support==="three_points" || offClamp)}
      canCompare={canCheck} orchestrated={mode==="orchestrated_gui"} language={language}/>
    <button type="button" disabled={!canCheck || !offClamp}
      onClick={()=>checkMeshes(true)}>{c.compare}</button>
    {loaded.length>0 && !offClamp && <p>{c.fixedOnly} ({comparedFace})</p>}
    <details data-solid-reference-controls><summary>{c.reference}</summary><p>{c.referenceHint}</p>
      <button type="button" disabled={!canCheck} onClick={()=>checkMeshes(false,"uniaxial_tension")}>{c.referenceRun}</button>
      <p><strong>{c.poissonTitle}</strong> · {c.poissonHint}</p>
      <button type="button" disabled={!canCheck} onClick={()=>checkMeshes(false,"uniaxial_poisson")}>{c.poissonRun}</button>
      <p><strong>{c.shearTitle}</strong> · {c.shearHint}</p>
      <button type="button" disabled={!canCheck} onClick={()=>checkMeshes(false,"pure_shear_xy")}>{c.shearRun}</button></details>
    <details data-solid-bending-controls><summary>{c.bend}</summary><p>{c.bendHint}</p>
      <button type="button" disabled={!canCheck} onClick={()=>checkMeshes(false,"cantilever_bending")}>{c.bendRun}</button></details>
    {!dirty && check.status!=="idle" && <section aria-live="polite" data-solid-check={check.status} data-solid-reference={check.reference} data-solid-study={check.study}>
      <strong>{check.elementOrder==="P2"?"P2 · Tet10":"P1 · Tet4"}</strong>
      {check.study && <strong>{c.bend}</strong>}
      {check.reference && <strong>{check.reference==="pure_shear_xy"?c.shearTitle:check.reference==="uniaxial_poisson"?c.poissonTitle:c.axialTitle}</strong>}
      <p>{check.status==="compared"?c.axisDone:check.study && (check.status==="stable" || check.status==="unstable") ? (check.status==="stable"?c.bendStable:c.bendUnstable) :
        check.area && (check.status==="stable" || check.status==="unstable") ?
        (check.status==="stable"?c.compared:c.notComparedStable) : c[check.status]} {check.status==="running" &&
          `(${check.rows.length+(check.area?.rows.length??0)}/${check.area?6:check.study==="cantilever_axes"?5:3})`}</p>
      {check.area && <><p>{c.compareHint} {c.probeHint}</p>
        <table><thead><tr><th>{c.grid}</th><th>{c.point}</th><th>{clampLabel(check.area.support)}</th></tr></thead><tbody>
          {check.rows.map((r,i)=><tr key={r.jobId}><th>{r.nodes} / {r.elements}</th>{[r,check.area?.rows[i]].map((v,col)=>
            <td key={col}>{v ? <>{c.centerBrief}: {v.probe.magnitude.toExponential(3)} m {v.probe.change===null && i>0 ? c.unavailable : percent(v.probe.change)}
              <br/>{c.peakBrief}: {v.displacement.toExponential(3)} m {percent(v.change)}
              <br/><small>{v.balance?.supportedNodes} {c.fixed}</small></> : "–"}</td>)}</tr>)}
        </tbody>{check.area.peakStatus && <tfoot><tr><td>2%</td>{[check,check.area].map((s,i)=><td key={i}>
          {c.peakBrief}: {s.peakStatus==="stable"?c.passed:c.notPassed}<br/>{c.centerBrief}: {s.probeStatus==="stable"?c.passed:
            s.probeStatus==="unstable"?c.notPassed:c.unavailable}</td>)}</tr></tfoot>}</table></>}
      {check.reference && check.rows.length>0 && <table><thead><tr><th>{c.grid}</th><th>{c.uError}</th>
        <th>{c.sError}</th><th>{c.eError}</th></tr></thead><tbody>{check.rows.map(r=>
          <tr key={r.jobId}><td>{r.nodes} / {r.elements}</td><td>{(r.axial??r.shear)?.displacementErrorM.toExponential(2)}</td>
            <td>{(r.axial??r.shear)?.stressErrorPa.toExponential(2)}</td><td>{(r.axial??r.shear)?.energyErrorJ.toExponential(2)}</td></tr>)}</tbody></table>}
      {(check.reference==="uniaxial_poisson" || check.reference==="pure_shear_xy") && check.rows.length>0 && <table><thead><tr>
        <th>{c.grid}</th><th>{c.centerVector}</th><th>{c.strainError}</th></tr></thead><tbody>{check.rows.map(r=>
          <tr key={r.jobId}><td>{r.nodes} / {r.elements}</td><td>{r.probe.u.map(v=>(v*1e9).toFixed(3)).join(", ")}</td>
            <td>{(r.axial?.contraction??r.shear)?.strainError.toExponential(2)}</td></tr>)}</tbody></table>}
      {check.study==="cantilever_axes" && <p>{c.axisHint}</p>}
      {check.study && check.rows.length>0 && <table><thead><tr><th>{check.study==="cantilever_axes"?"X × Y × Z":c.grid}</th><th>{c.tipZ}</th><th>{c.energy}</th></tr></thead>
        <tbody>{check.rows.map(r=>r.bending && <tr key={r.jobId}><th>{r.grid?r.grid.join(" × "):r.nodes+" / "+r.elements}</th>
          <td>{(r.bending.tipZM*1e6).toPrecision(4)} {percent(r.bending.tipChange)}</td>
          <td>{(r.bending.energyJ*1e6).toPrecision(4)} {percent(r.bending.energyChange)}</td></tr>)}</tbody></table>}
      {check.axisComparison && <p>{c.axisSummary}: {c.tip}: {c[check.axisComparison.tip.larger]} · {c.stored}: {c[check.axisComparison.energy.larger]}.</p>}
      {!check.area && !check.reference && !check.study && check.rows.length>0 && <>
        <p>{c.probeHint} {check.probeStatus && <strong>{check.probeStatus==="stable" ? c.probeStable :
          check.probeStatus==="unstable" ? c.probeUnstable : c.probeUnknown}</strong>}</p>
        <table><thead><tr><th>{c.grid}</th><th>{c.peak}</th><th>{c.probe}</th>{check.elementOrder==="P2" && <th>{c.energy}</th>}</tr></thead>
          <tbody>{check.rows.map((r,i)=><tr key={r.jobId}><td>{r.nodes} / {r.elements}</td>
            <td>{r.displacement.toExponential(4)} {percent(r.change)}
              <br/><small>({r.peak.position.join(", ")}) m {r.peak.ties>1 && `· ${r.peak.ties} ${c.ties}`}</small></td>
            <td>{r.probe.magnitude.toExponential(4)} {i>0 && r.probe.change===null ? c.unavailable : percent(r.probe.change)}
              <br/><small>{r.probe.method==="node" ? c.node : c.interpolated}</small></td>
            {check.elementOrder==="P2" && <td>{r.energyJ!==undefined && (r.energyJ*1e6).toPrecision(4)}</td>}</tr>)}</tbody></table></>}
      {check.status==="failed" && <p>{check.error} {check.jobId} {c.submitError}</p>}
    </section>}
    {mode!=="orchestrated_gui" && <p>{c.direct}</p>}<p role="status">{message}</p>
  </>}</div>;
}

function percent(change:number|null) { return change===null ? "" : `(${(100*change).toFixed(2)}%)`; }

function ForceForm({c,values,set,discard,dirty,busy,applied,apply,pressure}:{c:typeof copy.en;values:string[];set:(v:string[])=>void;
  discard:()=>void;dirty:boolean;busy:boolean;applied:boolean;pressure:boolean;apply:(f:number[]|null)=>void}) {
  return <form onSubmit={e=>{e.preventDefault();apply(values.map(Number));}}>
    <div className={styles.components}>
      {values.map((v,i)=><label key={i}>{pressure?c.pressure:`F${"xyz"[i]} (N)`}<input type="number"
        required disabled={busy} step="any" value={v} onChange={e=>set(values.map((n,j)=>i===j?e.target.value:n))}/></label>)}</div>
    <div className="button-row"><button type="submit" disabled={busy}>{pressure?c.applyPressure:c.apply}</button>
      {dirty && <button type="button" onClick={discard}>{c.discard}</button>}
      <button type="button" disabled={busy || dirty || !applied} onClick={()=>apply(null)}>{c.remove}</button></div>
    {dirty && <p>{c.editing}</p>}
  </form>;
}
