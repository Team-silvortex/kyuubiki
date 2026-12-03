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
    idle:"",preparing:"Preparing the case",selecting:"Selecting face",applied:"Load applied",observed:"Load confirmed",
    checking:"Checking 3 grids",completed:"Run complete",failed:"Run stopped",stable:"peak stable",unstable:"peak not stable"},
  zh:{title:"自动化建模",live:"逐步演示",quiet:"静默运行",example:"应用两个示例面载荷，运行三档网格",
    current:"核对当前面载荷，运行三档网格",export:"导出三档任务供无头 SDK 使用",
    idle:"",preparing:"准备工况",selecting:"正在选择受力面",applied:"面载荷已应用",observed:"已核对面载荷",
    checking:"正在求解三档网格",completed:"运行完成",failed:"运行中断",stable:"峰值已稳定",unstable:"峰值未稳定"},
};
export function SolidAutomationControls({ctx,id,language,frame,empty,locked,orchestrated}:{
  ctx:WorkbenchProjectContext;id:string;language:string;frame:Frame;empty:boolean;locked:boolean;orchestrated:boolean;
}) {
  const c=language.startsWith("zh")?words.zh:words.en, active=modelingActive(frame);
  const [mode,choose]=useState<"live"|"quiet">("live"), [error,setError]=useState("");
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
        const plan=await prepareSolidAutomationJobs(ctx,id,payload);
        if (owns()) downloadBlobFile("solid-refinement-jobs.json",new Blob([JSON.stringify(plan)],{type:"application/json"}));
      } else await runSolidAutomation(ctx,id,{...payload,mode});
    } catch(e) {if (owns()) setError(e instanceof Error?e.message:String(e));}
  }
  const detail=frame.detail==="stable" || frame.detail==="unstable"?c[frame.detail]:frame.detail;
  return <details ref={panel} data-solid-automation={frame.phase}><summary>{c.title}</summary>
    <fieldset disabled={locked || active}><legend>{c.title}</legend>
      {(["live","quiet"] as const).map(m=><label key={m}><input type="radio" name="solid-automation-mode"
        checked={(active?frame.mode:mode)===m} onChange={()=>choose(m)}/>{c[m]} </label>)}</fieldset>
    <div className="button-row">
      <button type="button" disabled={locked || active || !orchestrated} onClick={()=>void start(false)}>{empty?c.example:c.current}</button>
      <button type="button" disabled={locked || active} onClick={()=>void start(true)}>{c.export}</button>
    </div>
    <span aria-live="polite">{c[frame.phase]} {frame.side} {frame.levelsDone!==undefined && `(${frame.levelsDone}/3)`} {detail} {frame.jobId}</span>
    {error && !(frame.phase==="failed" && error===frame.detail) && <p role="alert">{error}</p>}
  </details>;
}
