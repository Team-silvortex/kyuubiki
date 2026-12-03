import { captureWorkbenchApiAuthority,readFrontendRuntimeModeFromWindow } from "../api/auth-context";
import { fetchJobStatus,submitWorkflowGraphJob } from "../api/runtime-client";
import { isWorkflowRunActiveStatus,isWorkflowRunFailureStatus } from "../api/job-status";
import { prepareSolidStudy,recoverSolidStudy } from "../models/solid-study-graph";
import { directionalStudyId,prepareDirectionalStudy,recoverDirectionalStudy } from "../models/solid-directional-study";
import { observeSolidForWork } from "./solid-face-workspace";
import type { WorkbenchProjectContext } from "./project-context";

const validId=(id:unknown):id is string=>typeof id==="string" && /^[A-Za-z0-9_-]{1,256}$/.test(id);
function currentProject(ctx:WorkbenchProjectContext,id:string|null) {
  const owns=ctx.capture(),authority=captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs","/api/v1/jobs");
  const check=()=>{
    if (!id || ctx.current().projectId!==id || !owns() || !authority() || readFrontendRuntimeModeFromWindow()!=="orchestrated_gui")
      throw new Error("Select the original project and Orchestra to access this study.");
  };
  check();return check;
}
export async function startSolidStudy(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>) {
  const current=currentProject(ctx,id);
  const directional=p.study==="cantilever_axes";
  if (!Object.hasOwn(p,"side") || !Object.hasOwn(p,"faceToken") || Object.keys(p).length!==(directional?3:2))
    throw new Error("Expected an observed solid face and optionally study: cantilever_axes.");
  const face=observeSolidForWork(ctx,id,{side:p.side,faceToken:p.faceToken});
  const {graph,input_artifacts}=directional?prepareDirectionalStudy():prepareSolidStudy(face.faces,face.support);
  const {job}=await submitWorkflowGraphJob(graph,input_artifacts,{include_artifacts:true,include_node_runs:false,
    include_artifact_lineage:false,include_dataset_lineage:false,include_branch_decisions:false},id!).catch(e=>{
      throw new Error("Study admission not confirmed; check Orchestra job history before retrying. "+String(e));
    });
  current();
  if (!validId(job?.job_id) || job.project_id!==id) throw new Error("Unconfirmed submission; inspect Orchestra job history before retrying.");
  return {runId:job.job_id,status:"submitted" as const};
}

export async function readSolidStudy(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>) {
  const current=currentProject(ctx,id),runId=p.runId;
  if (Object.keys(p).length!==1 || !validId(runId)) throw new Error("Expected an Orchestra study ID.");
  const {job,result}=await fetchJobStatus<Parameters<typeof recoverSolidStudy>[1]>(runId);
  current();
  if (job?.job_id!==runId || job.project_id!==id) throw new Error("Study receipt or project does not match.");
  if (job.status==="completed") return result?.workflow_id===directionalStudyId?recoverDirectionalStudy(runId,result):recoverSolidStudy(runId,result);
  if (isWorkflowRunActiveStatus(job.status)) return {runId,status:"running" as const,progress:job.progress};
  if (isWorkflowRunFailureStatus(job.status)) return {runId,status:"failed" as const,error:(job.message||job.status).slice(0,1024)};
  throw new Error("Unknown Orchestra job status; no convergence result is available.");
}
