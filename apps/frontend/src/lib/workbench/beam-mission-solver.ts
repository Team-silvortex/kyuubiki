import { readMissionJob, submitMissionJob } from "../api/beam-mission-client";
import { isWorkflowJobStatusContractValid, resolveWorkflowRunPollDisposition } from "../api/job-status";
import type { WithCaseSolver } from "./load-case-series";
import { loadCaseResult } from "./load-case-result";
import type { BeamMissionRecord } from "./beam-mission-run";
import { governingJob, verifyGoverningJob } from "./beam-mission-receipt";

export async function readGoverningJob(record: BeamMissionRecord, sample: unknown, signal: AbortSignal) {
  const { jobId } = governingJob(record);
  const reply = await readMissionJob(jobId, signal);
  return verifyGoverningJob(record, sample, reply);
}

export function missionSolver(admit: () => boolean): WithCaseSolver {
  return (current, run) => run(async model => {
    if (!current() || !admit()) throw Error("beam_mission:closed");
    if (!("project_id" in model)) throw Error("beam_mission:scope");
    const group = model.project_id;
    if (!group || !/^beam-study-[0-9a-f-]{36}$/.test(group) || model.model_version_id) throw Error("beam_mission:scope");
    // A submission timeout is ambiguous. Only reads for an acknowledged job may repeat.
    let reply = await submitMissionJob(model);
    const id = reply?.job?.job_id;
    const until = Date.now() + 60_000;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,192}$/.test(id)) throw Error("beam_mission:unconfirmed");
    for (let attempt = 0; ; attempt++) {
      const job = reply?.job;
      if (!current() || job?.job_id !== id || job.project_id !== group || job.model_version_id != null || attempt > 120 ||
          !isWorkflowJobStatusContractValid({ status: job.status, progress: job.progress, statusDetail: job.status_detail }) ||
          Date.now() >= until) throw Error("beam_mission:unconfirmed");
      const disposition = resolveWorkflowRunPollDisposition(job.status, job.status_detail, !!reply.result);
      if (disposition === "completed") {
        if (typeof job.worker_id !== "string" || !job.worker_id.trim() || job.has_result === false) {
          throw Error("beam_mission:unconfirmed");
        }
        return { ...loadCaseResult("beam_1d", model, id, reply.result), workerId: job.worker_id };
      }
      if (disposition !== "continue") throw Error("beam_mission:unconfirmed");
      await new Promise(resolve => setTimeout(resolve, Math.min(100 + attempt * 75, 600)));
      reply = await readMissionJob(id);
    }
  });
}
