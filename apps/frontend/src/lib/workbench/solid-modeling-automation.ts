import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "../api/auth-context";
import { boxFaceResultant, type FaceDeclaration, type SolidSide } from "../models/solid-face-case";
import { solidMeshPreview } from "../models/solid-mesh-preview";
import { elementOrder } from "../models/solid-element-order";
import type { WorkbenchProjectContext } from "./project-context";
import { observeSolidForWork, solidFaceAction, solidFaceSlot } from "./solid-face-workspace";
import { checkSolidMeshes, solidMeshSession } from "./solid-mesh-check";

type Mode = "live" | "quiet";
type Phase = "idle" | "preparing" | "selecting" | "observed" | "applied" | "checking" | "completed" | "failed";
type Frame = {phase:Phase; mode?:Mode; elementOrder?:ReturnType<typeof elementOrder>; side?:SolidSide; detail?:string; jobId?:string|null; levelsDone?:number; preview?:ReturnType<typeof solidMeshPreview>};
export const modelingActive = (f:Frame) => !["idle","completed","failed"].includes(f.phase);
const example:FaceDeclaration[] = [
  {side:"x_max",total_force_n:[2,-4,3]}, {side:"z_max",total_force_n:[6,1,-2]},
];
function session(current:()=>boolean) {
  let frame:Frame={phase:"idle"};
  const listeners=new Set<()=>void>();
  return {current, snapshot:()=>frame, subscribe(fn:()=>void) {
    listeners.add(fn);return ()=>{listeners.delete(fn);};
  }, publish(next:Frame) {frame=next;listeners.forEach(fn=>fn());}};
}
const sessions=new WeakMap<ReturnType<typeof solidFaceSlot>,ReturnType<typeof session>>();
export function solidAutomation(ctx:WorkbenchProjectContext,id:string) {
  const slot=solidFaceSlot(ctx,id);
  let s=sessions.get(slot);
  if (!s?.current()) sessions.set(slot,s=session(ctx.capture()));
  return s;
}
function observe(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>) {
  const state=observeSolidForWork(ctx,id,p);
  if (p.useExample!==undefined && typeof p.useExample!=="boolean") throw new Error("Invalid example option.");
  if (!state.faces.length && p.useExample!==true) throw new Error("Declare a face load or explicitly select the example.");
  const faces=state.faces.length ? state.faces : example;
  if (!faces.some(f=>boxFaceResultant(f).some(n=>n!==0))) throw new Error("Declare a nonzero face load first.");
  return {state,faces};
}

export async function prepareSolidAutomationJobs(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>) {
  if (Object.keys(p).some(k=>!["side","faceToken","useExample","rotation","elementOrder"].includes(k))) throw new Error("Invalid plan options.");
  const {prepareSolidWorkflow,solidLevels}=await import("../models/solid-face-workflow");
  const {specimenRotation}=await import("../models/solid-reference-rotation");
  const {state,faces}=observe(ctx,id,p);
  const rotate=specimenRotation(p.rotation);
  return {format:"kyuubiki.solid-refinement-jobs/v1",jobs:solidLevels.map(level=>prepareSolidWorkflow(faces,level,state.support,rotate,"reference",elementOrder(p.elementOrder)))};
}

export async function runSolidAutomation(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>) {
  const mode=p.mode;
  const order=elementOrder(p.elementOrder);
  if (!id || (mode!=="live" && mode!=="quiet") || Object.keys(p).some(k=>!["side","faceToken","useExample","mode","elementOrder"].includes(k))
    || readFrontendRuntimeModeFromWindow()!=="orchestrated_gui") throw new Error("Expected an orchestrated project and live or quiet presentation.");
  const {state,faces}=observe(ctx,id,p);
  const s=solidAutomation(ctx,id), slot=solidFaceSlot(ctx,id);
  const publish=(f:Frame)=>s.publish({...f,elementOrder:order,mode});
  if (modelingActive(s.snapshot()) || solidMeshSession(ctx,id).snapshot().status==="running") throw new Error("Solid modeling is already running.");
  const authority=captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs","/api/v1/jobs");
  let scope=state.scope;
  const guard=()=>{
    if (!s.current() || !slot.currentAuthority() || !authority() || slot.draft() || slot.controlScope(ctx)!==scope) throw new Error("Solid modeling superseded.");
  };
  async function show(phase:Phase,side:SolidSide) {
    if (mode==="live") {
      publish({phase,side});
      await new Promise(resolve=>setTimeout(resolve,450));
    }
    guard();
  }
  publish({phase:"preparing"});
  let mesh:ReturnType<typeof solidMeshSession>|undefined;
  let unsubscribe:(()=>void)|undefined;
  try {
    for (const face of faces) {
      await show("selecting",face.side);
      const at=solidFaceAction(ctx,id,"model/inspectSolidFace",{side:face.side});
      if (!state.faces.length) {
        solidFaceAction(ctx,id,"model/setSolidFace",{...face,faceToken:at.faceToken});
        scope=slot.controlScope(ctx);
      }
      await show(state.faces.length?"observed":"applied",face.side);
    }
    const at=solidFaceAction(ctx,id,"model/inspectSolidFace",{side:p.side});
    mesh=solidMeshSession(ctx,id);
    publish({phase:"checking",levelsDone:0});
    if (mode==="quiet") {
      const results=mesh;
      let completed=0;
      unsubscribe=results.subscribe(()=>{
        const {rows,jobId,status}=results.snapshot();
        if (status==="running" && rows.length>completed) {
          completed=rows.length;
          publish({phase:"checking",levelsDone:completed,jobId});
        }
      });
    }
    const check=await checkSolidMeshes(ctx,id,{side:p.side,faceToken:at.faceToken,elementOrder:order},mode==="live"?
      (mesh,jobId)=>publish({phase:"checking",jobId,preview:solidMeshPreview(mesh)}):undefined);
    guard();
    publish({phase:"completed",detail:check.status,jobId:check.jobId});
    return check;
  } catch(error) {
    publish({phase:"failed",detail:error instanceof Error?error.message:String(error),jobId:mesh?.snapshot().jobId});
    throw error;
  } finally {unsubscribe?.();}
}
