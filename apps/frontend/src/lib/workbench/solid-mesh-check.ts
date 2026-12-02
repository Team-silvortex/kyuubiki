import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "../api/auth-context";
import { fetchJobStatus, submitWorkflowGraphJob } from "../api/runtime-client";
import type { JobEnvelope } from "../api/fem-shared";
import { isWorkflowRunActiveStatus } from "../api/job-status";
import type { WorkbenchProjectContext } from "./project-context";
import { solidFaceAction, solidFaceSlot } from "./solid-face-workspace";

type Row = {nodes:number; elements:number; jobId:string; displacement:number; change:number|null};
type Report = {status:"idle"|"running"|"unstable"|"stable"|"failed"; rows:Row[]; jobId:string|null; error?:string};
type Result = {artifacts?:{"output.result"?:{max_displacement?:number; nodes?:{id:string; displacement_magnitude:number}[];
  elements?:unknown[]}}};
const idle:Report = {status:"idle",rows:[],jobId:null};

function makeSession(scope:string) {
  let report = idle;
  const listeners = new Set<()=>void>();
  return {scope, snapshot:()=>report, subscribe(fn:()=>void) {
    listeners.add(fn); return ()=>{listeners.delete(fn);};
  }, publish(next:Report) { report=next; listeners.forEach(fn=>fn()); }};
}
const sessions = new WeakMap<ReturnType<typeof solidFaceSlot>, ReturnType<typeof makeSession>>();
export function solidMeshSession(ctx:WorkbenchProjectContext,id:string) {
  const slot=solidFaceSlot(ctx,id), scope=slot.scope(ctx);
  let session=sessions.get(slot);
  if (session?.scope !== scope) sessions.set(slot,session=makeSession(scope));
  return session;
}

export async function checkSolidMeshes(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>) {
  if (!id || Object.keys(p).length!==2 || readFrontendRuntimeModeFromWindow()!=="orchestrated_gui")
    throw new Error("Expected an orchestrated project and a current solid face observation.");
  const state=solidFaceAction(ctx,id,"model/inspectSolidFace",{side:p.side});
  if (state.faceToken!==p.faceToken) throw new Error("Solid face observation is stale.");
  if (!state.faces.some(f=>f.total_force_n.some(value=>value!==0))) throw new Error("Declare a nonzero face load first.");
  const session=solidMeshSession(ctx,id);
  if (session.snapshot().status==="running") throw new Error("Solid mesh check is already running.");
  const slot=solidFaceSlot(ctx,id), rev=slot.revision(), owns=ctx.capture();
  const authority=captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs","/api/v1/jobs");
  function guard() {
    if (!owns() || slot.revision()!==rev || !authority()) throw new Error("Solid mesh check superseded.");
  }
  let rows:Row[]=[], jobId:string|null=null;
  session.publish({status:"running",rows,jobId});
  try {
    const {prepareSolidWorkflow,solidLevels}=await import("../models/solid-face-workflow");
    for (const level of solidLevels) {
      guard();
      const {graph,input_artifacts}=prepareSolidWorkflow(state.faces,level);
      const mesh=input_artifacts.seed;
      jobId=null;
      const {job}=await submitWorkflowGraphJob(graph,input_artifacts);
      if (typeof job?.job_id!=="string" || !/^[A-Za-z0-9_-]{1,256}$/.test(job.job_id))
        throw new Error("Invalid submission receipt; inspect job history before retrying.");
      jobId=job.job_id;
      guard(); session.publish({status:"running",rows,jobId});
      const deadline=Date.now()+60_000;
      for (;;) {
        guard();
        const response:JobEnvelope<Result>=await fetchJobStatus<Result>(jobId);
        guard();
        if (response.job?.job_id!==jobId) throw new Error("Mismatched solid job receipt.");
        if (response.job.status==="completed") {
          const result=response.result?.artifacts?.["output.result"];
          const d=result?.max_displacement;
          if (typeof d!=="number" || !Number.isFinite(d) || d<=0 ||
              result?.elements?.length!==mesh.elements.length || result.nodes?.length!==mesh.nodes.length)
            throw new Error("Incomplete solid result for this mesh level.");
          const magnitudes=new Map(result.nodes.map(n=>[n.id,n.displacement_magnitude]));
          const values=mesh.nodes.map(n=>magnitudes.get(n.id));
          if (!values.every((v):v is number=>typeof v==="number" && Number.isFinite(v) && v>=0) ||
              Math.abs(Math.max(...values)-d)>d*1e-10) throw new Error("Inconsistent solid nodal displacement.");
          const prev=rows.at(-1)?.displacement;
          const change=prev===undefined ? null : Math.abs(d-prev)/d;
          if (change!==null && !Number.isFinite(change)) throw new Error("Unrepresentable displacement change.");
          rows=[...rows,{nodes:mesh.nodes.length,elements:mesh.elements.length,jobId,displacement:d,change}];
          session.publish({status:"running",rows,jobId});
          break;
        }
        if (!isWorkflowRunActiveStatus(response.job.status)) throw new Error(response.job.message || response.job.status);
        if (Date.now()>=deadline) throw new Error("Stopped waiting; the submitted job may still be running.");
        await new Promise(resolve=>setTimeout(resolve,300));
      }
    }
    const stable=rows.slice(1).every(r=>r.change!==null && r.change<=0.02);
    session.publish({status:stable?"stable":"unstable",rows,jobId});
    return structuredClone(session.snapshot());
  } catch (e) {
    session.publish({status:"failed",rows,jobId,error:e instanceof Error ? e.message : String(e)});
    throw e;
  }
}
