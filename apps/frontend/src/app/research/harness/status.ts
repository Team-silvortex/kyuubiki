import type { JobState } from "../../../lib/api/fem-shared";
import type { WorkflowRunStatus } from "../../../lib/api/job-status";
import type { SolveRevision } from "../../../lib/scripting/harness-editor-session";

const stages:Record<WorkflowRunStatus,[string,string]>={
  queued:["Queued","排队中"],
  preprocessing:["Preprocessing","预处理中"],
  partitioning:["Partitioning","分区中"],
  solving:["Solving","求解中"],
  paused:["Paused","已暂停"],
  postprocessing:["Postprocessing","后处理中"],
  completed:["Checking solve receipt","核对求解回执"],
  failed:["Solve failed","求解失败"],
  cancelled:["Solve cancelled","求解已取消"],
};

type Observation = { [K in keyof SolveRevision]:string|null } & {job:JobState|null};

// The editor may still have a previous observation when the next phase begins.
// Only the saved revision being dispatched can own the live progress label.
export function solveStatus(revision:SolveRevision, editor:Observation|undefined, zh:boolean) {
  const job=editor?.job;
  if (!job || !editor || revision.projectId!==editor.projectId || revision.modelId!==editor.modelId ||
      revision.versionId!==editor.versionId || job.project_id!==revision.projectId ||
      job.model_version_id!==revision.versionId || !job.job_id || !Object.hasOwn(stages,job.status)) return;
  const {status,progress}=job;
  const terminal=status==="completed" || status==="failed" || status==="cancelled";
  const percent=!terminal && Number.isFinite(progress) && progress>=0 && progress<1
    ? Math.min(99,Math.round(progress*100)) : null;
  return {stage:status,label:stages[status][Number(zh)],percent};
}
