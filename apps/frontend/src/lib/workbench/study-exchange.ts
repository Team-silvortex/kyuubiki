import type { JobEnvelope, JobResultRecord, JobState } from "../api/fem-shared";
import { isWorkflowJobStatusContractValid } from "../api/job-status.ts";
import type { WorkbenchProjectContext } from "./project-context";
import type { WorkbenchStudyObserver } from "./study-observation";
import type { WorkbenchStudyResult } from "./study-run-backend-service-core";
import { checkedStudyResult } from "./study-result-records.ts";
import { sameRecords } from "./same-records.ts";
import type { DraftStudy } from "./study-request";

export type StudyReadback = {
  captureAuthority(): () => boolean;
  fetchJob(id: string): Promise<JobEnvelope>;
  fetchResult(id: string): Promise<JobResultRecord>;
};

// A host port, not a solver client. In particular there is no submit, retry,
// select-project, save or cancel operation on the return path.
export type StudyExchangePort = {
  context: WorkbenchProjectContext;
  observer: WorkbenchStudyObserver;
  readback: StudyReadback;
  catalog: { isCurrent(): boolean } | null;
  kind: DraftStudy["solve_kind"] | null;
  draft(): DraftStudy;
  job: JobState | null;
  result: WorkbenchStudyResult | null;
  display(job: JobState, result: WorkbenchStudyResult): void;
};

type Receipt = {
  schema_version: "kyuubiki.study-receipt/v1";
  solve_kind: DraftStudy["solve_kind"];
  job_id: string;
  project_id: string;
  simulation_case_id: string;
  worker_id: string;
  result: Record<string, unknown>;
};

function requireStudy(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error("study:" + reason);
}

function token(id: unknown) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,256}$/.test(id);
}

function checkReceipt(id: string, value: unknown, draft: DraftStudy): asserts value is Receipt {
  const record = value as Partial<Receipt> | null;
  requireStudy(record && typeof record === "object" && Object.keys(record).length === 7 &&
    record.schema_version === "kyuubiki.study-receipt/v1" && record.solve_kind === draft.solve_kind &&
    token(id) && record.job_id === id && token(record.project_id) && token(record.simulation_case_id) &&
    typeof record.worker_id === "string" && record.worker_id.trim() && record.worker_id.length <= 256 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(record.worker_id), "wrong_receipt");
  requireStudy(sameRecords(draft.payload, record.result?.input), "input_mismatch");
}

function checkJob(receipt: Receipt, { job, result }: JobEnvelope) {
  requireStudy(job && !job.direct_execution && job.job_id === receipt.job_id &&
    job.project_id === receipt.project_id && job.simulation_case_id === receipt.simulation_case_id &&
    job.model_version_id === null && job.worker_id === receipt.worker_id &&
    job.status === "completed" && job.has_result === true && job.progress === 1 &&
    isWorkflowJobStatusContractValid({ status: job.status, progress: job.progress, statusDetail: job.status_detail }),
    "job_mismatch");
  requireStudy(sameRecords(receipt.result, result), "result_mismatch");
  const checked = checkedStudyResult(job, result as WorkbenchStudyResult);
  requireStudy(checked.kind === receipt.solve_kind && "max_displacement" in checked.result &&
    "max_stress" in checked.result, "kind_mismatch");
  return { job, result: checked.result };
}

export type StudyExchange = ReturnType<typeof createStudyExchange>;
export type OpenStudyExchange = (authorized: () => boolean) => StudyExchange;

export function createStudyExchange(
  current: () => StudyExchangePort,
  authorized: () => boolean,
) {
  const { context, observer, kind, readback, catalog } = current();
  requireStudy(kind && catalog && authorized(), "context_changed");
  const ownsBackend = readback.captureAuthority();
  const draftCurrent = context.captureDraft(), bindingCurrent = observer.captureBinding();
  let generation = observer.current;
  let shown: ReturnType<typeof checkJob> | undefined;
  let receipt: Receipt | undefined;
  let verified = false;
  let busy = false;
  let closed = false;

  const scope = () => !closed && authorized() && ownsBackend() && catalog.isCurrent() && draftCurrent() && bindingCurrent();
  function check() {
    const port = current();
    const { projectId, modelId, versionId } = context.current();
    requireStudy(scope() && port.context === context && port.observer === observer &&
      port.readback === readback && port.catalog === catalog && port.kind === kind &&
      observer.current === generation && !context.navigation.current() &&
      projectId === null && modelId === null && versionId === null &&
      port.job === (shown?.job ?? null) && port.result === (shown?.result ?? null), "context_changed");
    return port;
  }
  const request = check().draft();
  requireStudy(request.solve_kind === kind, "kind_mismatch");
  let taken = false;
  function unchanged() {
    const port = check();
    requireStudy(sameRecords(request, port.draft()), "draft_changed");
    return port;
  }

  async function read(display: boolean) {
    requireStudy(receipt && !busy && !shown && verified === display, "out_of_order");
    busy = true;
    try {
      const id = receipt.job_id;
      unchanged();
      const envelope = await readback.fetchJob(id);
      unchanged();
      const response = checkJob(receipt, envelope);
      const saved = await readback.fetchResult(id);
      const workspace = unchanged();
      requireStudy(saved?.job_id === id && sameRecords(receipt.result, saved.result), "result_mismatch");
      // Verification alone never claims the foreground. An active batch or
      // study wins even if it started between the two GETs.
      if (display) {
        const lease = observer.acquire(scope, "display");
        requireStudy(lease, "workspace_busy");
        generation = observer.current;
        try {
          requireStudy(lease.isCurrent(), "context_changed");
          shown = response;
          workspace.display(response.job, response.result);
          unchanged();
          requireStudy(lease.isCurrent(), "display_unconfirmed");
        } finally {
          lease.release();
        }
      }
      verified = true;
      return {
        maxDisplacementM: response.result.max_displacement,
        maxStressPa: response.result.max_stress,
        displayed: display,
      };
    } catch (error) {
      closed = true;
      throw error;
    } finally {
      busy = false;
    }
  }

  return {
    kind,
    check() { check(); },
    takeStudy() {
      unchanged();
      requireStudy(!taken, "already_taken");
      taken = true;
      return structuredClone(request);
    },
    // The host supplies the expected ID, never the VM. In the file path this
    // is a lookup hint, not evidence: only the current service can confirm it.
    offerResult(submittedId: string, record: unknown) {
      unchanged();
      requireStudy(taken && !receipt, "out_of_order");
      const copy = structuredClone(record);
      checkReceipt(submittedId, copy, request);
      receipt = copy;
    },
    verify: () => read(false),
    show: () => read(true),
    close() { closed = true; receipt = undefined; },
  };
}
