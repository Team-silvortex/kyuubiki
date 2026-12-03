"use client";

import {useEffect,useRef,useState} from "react";
import {modelingActive,prepareSolidAutomationJobs,runSolidAutomation,type solidAutomation} from "@/lib/workbench/solid-modeling-automation";
import type { WorkbenchProjectContext } from "@/lib/workbench/project-context";
import { solidFaceAction } from "@/lib/workbench/solid-face-workspace";
import { downloadBlobFile } from "../workbench-file-helpers";

type Frame=ReturnType<ReturnType<typeof solidAutomation>["snapshot"]>;
const words={
  en:{title:"Automated modeling",live:"Show each step",quiet:"Quiet run",example:"Apply two example loads and run 3 grids",
    current:"Inspect current loads and run 3 grids",export:"Export 3 jobs for the headless SDK",
    rotation:"SDK export",order:"Export element order",original:"As modeled",axis:"Rotation axis",angle:"Angle (degrees)",
    note:"Export only. The specimen, clamp and loads rotate together; the project stays unchanged.",
    clamp:"A rotated export requires a fully clamped face.",
    idle:"",preparing:"Preparing the case",selecting:"Selecting face",applied:"Load applied",observed:"Load confirmed",
    checking:"Checking 3 grids",completed:"Run complete",failed:"Run stopped",stable:"peak stable",unstable:"peak not stable"},
  zh:{title:"自动化建模",live:"逐步演示",quiet:"静默运行",example:"应用两个示例面载荷，运行三档网格",
    current:"核对当前面载荷，运行三档网格",export:"导出三档任务供无头 SDK 使用",
    rotation:"SDK 导出",order:"导出单元阶次",original:"按建模姿态",axis:"旋转轴",angle:"角度（度）",
    note:"仅影响导出：试件、固支和载荷一起旋转，不修改当前项目。",
    clamp:"要导出旋转姿态，请先将一个整面设为固支。",
    idle:"",preparing:"准备工况",selecting:"正在选择受力面",applied:"面载荷已应用",observed:"已核对面载荷",
    checking:"正在求解三档网格",completed:"运行完成",failed:"运行中断",stable:"峰值已稳定",unstable:"峰值未稳定"},
};
export function SolidAutomationControls({ctx,id,language,frame,empty,locked,orchestrated,clamped}:{
  ctx:WorkbenchProjectContext;id:string;language:string;frame:Frame;empty:boolean;locked:boolean;orchestrated:boolean;clamped:boolean;
}) {
  const c=language.startsWith("zh")?words.zh:words.en, active=modelingActive(frame);
  const [mode,choose]=useState<"live"|"quiet">("live"), [error,setError]=useState("");
  const [axis,setAxis]=useState(""), [angle,setAngle]=useState("30");
  const [order,setOrder]=useState("P1");
  const invalidRotation=!!axis && (!clamped || angle.trim()==="" || !Number.isFinite(Number(angle)));
  const panel=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    if (!active || !panel.current) return;
    panel.current.open=true;
    if (frame.mode==="live") {
      const card=panel.current.closest<HTMLDetailsElement>("[data-solid-face-card]");
      if (card) card.open=true;
    }
  },[active,frame.mode]);
  async function start(exportOnly:boolean) {
    setError("");
    const owns=ctx.capture();
    try {
      const {faceToken}=solidFaceAction(ctx,id,"model/inspectSolidFace",{side:"x_max"});
      const payload={side:"x_max",faceToken,useExample:empty};
      if (exportOnly) {
        if (invalidRotation) return;
        const rotation=axis?{axis,angleDegrees:Number(angle)}:undefined;
        const plan=await prepareSolidAutomationJobs(ctx,id,{...payload,rotation,elementOrder:order});
        const name=`solid-refinement${order==="P2"?"-p2":""}-${rotation?`${axis}-${rotation.angleDegrees}deg`:"jobs"}.json`;
        if (owns()) downloadBlobFile(name,new Blob([JSON.stringify(plan)],{type:"application/json"}));
      } else await runSolidAutomation(ctx,id,{...payload,mode});
    } catch(e) {if (owns()) setError(e instanceof Error?e.message:String(e));}
  }
  const detail=frame.detail==="stable" || frame.detail==="unstable"?c[frame.detail]:frame.detail;
  return <details ref={panel} data-solid-automation={frame.phase}><summary>{c.title}</summary>
    <fieldset disabled={locked || active}><legend>{c.title}</legend>
      {(["live","quiet"] as const).map(m=><label key={m}><input type="radio" name="solid-automation-mode"
        checked={(active?frame.mode:mode)===m} onChange={()=>choose(m)}/>{c[m]} </label>)}
      <button type="button" disabled={!orchestrated} onClick={()=>void start(false)}>{empty?c.example:c.current}</button>
    </fieldset>
    <fieldset disabled={locked || active}><legend>{c.rotation}</legend>
      <div className="button-row"><label>{c.order} <select value={order} onChange={e=>setOrder(e.target.value)}>
        <option value="P1">P1 · Tet4</option><option value="P2">P2 · Tet10</option></select></label>
      <label>{c.axis} <select disabled={!clamped && !axis} value={axis} onChange={e=>setAxis(e.target.value)}>
        <option value="">{c.original}</option>
        {["x","y","z"].map(a=><option key={a} value={a} disabled={!clamped}>{a.toUpperCase()}</option>)}
      </select></label>
      {axis && <label>{c.angle} <input type="number" step="any" required value={angle} onChange={e=>setAngle(e.target.value)}/></label>}
      <button type="button" disabled={invalidRotation} onClick={()=>void start(true)}>{c.export}</button></div>
      {!clamped ? <small>{c.clamp}</small> : axis && <small>{c.note}</small>}
    </fieldset>
    <span aria-live="polite">{c[frame.phase]} {frame.side} {frame.levelsDone!==undefined && `(${frame.levelsDone}/3)`} {detail} {frame.jobId}</span>
    {error && !(frame.phase==="failed" && error===frame.detail) && <p role="alert">{error}</p>}
  </details>;
}
