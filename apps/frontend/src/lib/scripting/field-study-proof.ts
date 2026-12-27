import type { guidedReads } from "../api/beam-mission-client";
import { resolveSurfaceInput } from "../api/fem-2d-surface-input.ts";
import { sameRecords } from "../workbench/same-records.ts";
import { sameFieldInput } from "../models/field-input.ts";

export type FieldReads = ReturnType<typeof guidedReads>;
export type FieldVersion = {
  projectId:string;
  modelId:string;
  versionId:string;
  kind:string;
  input:unknown;
};
function requireEvidence(value: unknown, code: string): asserts value {
  if (!value) throw Error("field:"+code);
}


// The saved mesh retains material IDs. The wire format carries resolved
// physical coefficients instead. Use exactly the Workbench submit resolvers.
export async function verifyFieldVersion(ref:FieldVersion, reads:FieldReads, guard:()=>void) {
  const {projectId,modelId,versionId,kind,input}=ref;
  guard();
  const {version}=await reads.readVersion(versionId);
  guard();
  requireEvidence(version?.project_id===projectId && version.model_id===modelId && version.kind===kind &&
    version.version_id===versionId && version.version_number===1 && sameFieldInput(input,version.payload),"save_mismatch");
  const {model}=await reads.readModel(modelId);
  guard();
  requireEvidence(model?.project_id===projectId && model.model_id===modelId && model.kind===kind &&
    model.latest_version_id===versionId,"superseded");
}

export async function verifyFieldResult(ref:FieldVersion, jobId:string, displayed:unknown, reads:FieldReads, guard:()=>void) {
  guard();
  const {job,result}=await reads.readJob(jobId);
  guard();
  requireEvidence(job?.status==="completed" && job.job_id===jobId && job.project_id===ref.projectId &&
    job.model_version_id===ref.versionId && job.has_result!==false && job.worker_id,"wrong_job");
  const r=result as unknown as Record<string,unknown>;
  requireEvidence(sameFieldInput(resolveSurfaceInput(ref.kind,ref.input),r?.input),"solver_input_mismatch");
  requireEvidence(sameRecords(displayed,r),"result_mismatch");
  const metric=ref.kind.startsWith("electrostatic_") ? "max_electric_field" :
    ref.kind.startsWith("heat_") ? "max_temperature" : "max_stress";
  const peak=r[metric];
  requireEvidence(typeof peak==="number" && Number.isFinite(peak),"incomplete_result");
  await verifyFieldVersion(ref,reads,guard);
  return {workerId:job.worker_id,reading:{metric,peak}};
}
