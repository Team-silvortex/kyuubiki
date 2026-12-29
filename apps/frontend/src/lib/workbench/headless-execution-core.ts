import {
  isWorkflowJobStatusContractValid,
  isWorkflowRunTerminalStatus,
  resolveJobStatusDetailLabel,
} from "../api/job-status.ts";
import type { DirectMeshSelectionMode } from "../api/runtime-types";
import type { WorkflowGraphDefinition } from "../api/workflow-types";
import { compactWorkflowResponseOptions } from "../api/workflow-response.ts";
import type { HeadlessExecutionValue, HeadlessWorkflowExecutionBatch } from "../api/headless-handoff-types";
import type { HeadlessResultsApiClient } from "../api/headless-results-client";
import type { ProjectApiClient } from "../api/project-client";
import type { DirectMeshStudyKind, RuntimeApiClient } from "../api/runtime-client";

export type HeadlessExecutionEvent = {
  message: string;
};

type HeadlessExecutionStepResult = {
  index: number;
  action: string;
  result: Record<string, unknown>;
};

export type HeadlessExecutionRunResult = {
  steps: HeadlessExecutionStepResult[];
};

export type HeadlessExecutionBackendClients = {
  headlessResultsClient?: Partial<HeadlessResultsApiClient>;
  projectClient?: Partial<Pick<ProjectApiClient, "createProject" | "createModel" | "createModelVersion" | "fetchModelVersion">>;
  runtimeClient?: Partial<Pick<RuntimeApiClient, "fetchHealth" | "fetchJobStatus" | "submitWorkflowGraphJob" |
    "submitWorkflowCatalogJob" | "createDirectMeshSolve">>;
  captureAuthority?(): () => boolean;
};

type Step = HeadlessWorkflowExecutionBatch["steps"][number];
type Execute = (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
type OnEvent = (event: HeadlessExecutionEvent) => void;

// Resolve every operation before the first write. Missing ports are never
// filled from another host. Keep the original receiver even across awaits.
function bind<C extends object, K extends keyof C>(client: C | undefined, key: K): NonNullable<C[K]> {
  const method = client?.[key];
  if (typeof method !== "function") throw Error("Headless backend does not provide " + String(key) + ".");
  return method.bind(client);
}

function flag(value: HeadlessExecutionValue, name: string): boolean | undefined {
  if (value.kind === "literal") return Boolean(asRecord(value.value)[name]);
  if (value.kind !== "object") return undefined;
  const field = value.fields[name];
  if (!field) return false;
  return field.kind === "literal" ? Boolean(field.value) : undefined;
}

function bindResultReader(clients: HeadlessExecutionBackendClients, step: Step) {
  const direct = flag(step.payload, "direct_mesh");
  // An output binding may decide the route at execution time. In this case
  // the host must be able to satisfy both possible branches up front.
  const mesh = direct === false ? undefined : bind(clients.headlessResultsClient, "fetchDirectMeshResultRecord");
  const stored = direct === true ? undefined : bind(clients.headlessResultsClient, "fetchResultRecord");
  return async (id: string, useMesh: unknown) => {
    const read = useMesh ? mesh : stored;
    if (!read) throw Error("Headless result route changed.");
    const response = await read(id);
    if (response.job_id !== id) throw Error("Headless result belongs to another job.");
    return response;
  };
}

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asStringList(value: unknown) {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function asSelectionMode(value: unknown): DirectMeshSelectionMode {
  return value === "healthiest" ? value : "first_reachable";
}

function resolveExecutionValue(value: HeadlessExecutionValue, results: Map<number, Record<string, unknown>>): unknown {
  if (value.kind === "literal") return value.value;
  if (value.kind === "array") return value.items.map((item) => resolveExecutionValue(item, results));
  if (value.kind === "object") {
    return Object.fromEntries(Object.entries(value.fields).map(([key, entry]) => [key, resolveExecutionValue(entry, results)]));
  }
  const stepResult = results.get(value.source.step);
  if (!stepResult) throw new Error(`Missing result for step ${value.source.step}.`);
  if (!(value.source.output in stepResult)) {
    throw new Error(`Step ${value.source.step} does not expose output ${value.source.output}.`);
  }
  return stepResult[value.source.output];
}

async function waitForJob(
  fetchJob: RuntimeApiClient["fetchJobStatus"],
  jobId: string,
  payload: Record<string, unknown>,
  check: () => void,
  onEvent?: OnEvent,
) {
  const intervalMs = typeof payload.interval_ms === "number" ? payload.interval_ms : 1000;
  const timeoutMs = typeof payload.timeout_ms === "number" ? payload.timeout_ms : 60_000;
  const startedAt = Date.now();
  while (Date.now() - startedAt <= timeoutMs) {
    check();
    const envelope = await fetchJob(jobId);
    check();
    if (envelope.job.job_id !== jobId) throw Error("Headless status belongs to another job.");
    const detailLabel = resolveJobStatusDetailLabel(envelope.job.status_detail);
    onEvent?.({ message: `[job_wait] ${jobId} -> ${envelope.job.status}${detailLabel ? ` (${detailLabel})` : ""}` });
    check();
    if (!isWorkflowJobStatusContractValid({
      status: envelope.job.status,
      progress: envelope.job.progress,
      statusDetail: envelope.job.status_detail,
    })) {
      throw new Error(`Unexpected job status contract for ${jobId}: ${String(envelope.job.status)}.`);
    }
    if (isWorkflowRunTerminalStatus(envelope.job.status)) return envelope;
    await new Promise((resolve) => globalThis.setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out while waiting for job ${jobId}.`);
}

function bindAction(
  clients: HeadlessExecutionBackendClients, step: Step, check: () => void, onEvent?: OnEvent,
): Execute {
  const { projectClient, runtimeClient } = clients;
  const { action } = step;
  switch (action) {
    case "service_health": {
      const health = bind(runtimeClient, "fetchHealth");
      return async () => {
        const response = await health();
        return {
          service: response.service,
          status: response.status,
          solver_endpoints: (response.solver_agents ?? []).map(agent => `${agent.host}:${agent.port}`),
        };
      };
    }
    case "project_create": {
      const create = bind(projectClient, "createProject");
      return async payload => {
        const { project } = await create({
          name: String(payload.name ?? "Headless Project"),
          ...(typeof payload.description === "string" ? { description: payload.description } : {}),
        });
        return { project_id: project.project_id, name: project.name };
      };
    }
    case "model_create": {
      const create = bind(projectClient, "createModel");
      return async payload => {
        const { model } = await create(String(payload.project_id ?? ""), {
          name: String(payload.name ?? "model"),
          kind: String(payload.kind ?? "truss_3d"),
          payload: asRecord(payload.payload),
          ...(typeof payload.material === "string" ? { material: payload.material } : {}),
          ...(typeof payload.model_schema_version === "string" ? { model_schema_version: payload.model_schema_version } : {}),
        });
        return { model_id: model.model_id, kind: model.kind, latest_version_id: model.latest_version_id ?? null };
      };
    }
    case "model_version_create": {
      const create = bind(projectClient, "createModelVersion");
      return async payload => {
        const { version } = await create(String(payload.model_id ?? ""), {
          payload: asRecord(payload.payload),
          ...(typeof payload.name === "string" ? { name: payload.name } : {}),
          ...(typeof payload.kind === "string" ? { kind: payload.kind } : {}),
          ...(typeof payload.material === "string" ? { material: payload.material } : {}),
          ...(typeof payload.model_schema_version === "string" ? { model_schema_version: payload.model_schema_version } : {}),
        });
        return { model_version_id: version.version_id, kind: version.kind };
      };
    }
    case "workflow_submit_catalog": {
      const submit = bind(runtimeClient, "submitWorkflowCatalogJob");
      return async payload => {
        const { job } = await submit(String(payload.workflow_id ?? ""),
          asRecord(payload.input_artifacts), compactWorkflowResponseOptions());
        return { job_id: job.job_id, status: job.status, status_detail: job.status_detail ?? null };
      };
    }
    case "workflow_submit_graph": {
      const submit = bind(runtimeClient, "submitWorkflowGraphJob");
      return async payload => {
        const { job } = await submit(payload.graph as WorkflowGraphDefinition,
          asRecord(payload.input_artifacts), compactWorkflowResponseOptions());
        return { job_id: job.job_id, status: job.status, status_detail: job.status_detail ?? null };
      };
    }
    case "job_fetch":
    case "job_wait": {
      const fetchJob = bind(runtimeClient, "fetchJobStatus");
      return async payload => {
        const id = String(payload.job_id ?? "");
        const { job } = action === "job_wait"
          ? await waitForJob(fetchJob, id, payload, check, onEvent)
          : await fetchJob(id);
        if (job.job_id !== id) throw Error("Headless status belongs to another job.");
        return { job_id: job.job_id, status: job.status, status_detail: job.status_detail ?? null, progress: job.progress };
      };
    }
    case "result_fetch": {
      const read = bindResultReader(clients, step);
      const fetchJob = flag(step.payload, "prefer_job_result") === false ? undefined : bind(runtimeClient, "fetchJobStatus");
      return async payload => {
        const id = String(payload.job_id ?? "");
        if (payload.prefer_job_result && fetchJob) {
          const { job, result } = await fetchJob(id);
          check();
          if (job.job_id !== id) throw Error("Headless status belongs to another job.");
          if (result && typeof result === "object") return { job_id: id, result };
        }
        const { result } = await read(id, payload.direct_mesh);
        return { job_id: id, result };
      };
    }
    case "direct_mesh_solve": {
      const solve = bind(runtimeClient, "createDirectMeshSolve");
      return async payload => {
        const {job, direct_mesh} = await solve(
          String(payload.study_kind ?? "truss_3d") as DirectMeshStudyKind,
          asRecord(payload.input && typeof payload.input === "object" ? payload.input : payload.model_payload),
          asStringList(payload.endpoints), asSelectionMode(payload.selection_mode),
        );
        return { job_id: job.job_id, status: job.status, status_detail: job.status_detail ?? null, endpoint: direct_mesh.endpoint };
      };
    }
    case "solve_from_model_version":
    case "solve_and_wait_from_model_version": {
      const versionFor = bind(projectClient, "fetchModelVersion");
      const solve = bind(runtimeClient, "createDirectMeshSolve");
      const wait = action === "solve_and_wait_from_model_version" ? {
        fetchJob: bind(runtimeClient, "fetchJobStatus"), read: bindResultReader(clients, step),
      } : null;
      return async payload => {
        const versionId = String(payload.model_version_id ?? "");
        const { version } = await versionFor(versionId);
        check();
        if (version.version_id !== versionId) throw Error("Headless model version changed.");
        const { job, direct_mesh } = await solve(version.kind as DirectMeshStudyKind, version.payload,
          asStringList(payload.endpoints), asSelectionMode(payload.selection_mode));
        const base = {
          job_id: job.job_id, status: job.status, status_detail: job.status_detail ?? null,
          model_version_id: version.version_id, endpoint: direct_mesh.endpoint,
        };
        if (!wait) return base;
        const waited = await waitForJob(wait.fetchJob, job.job_id, payload, check, onEvent);
        check();
        const { result } = await wait.read(job.job_id, payload.direct_mesh);
        return { ...base, status: waited.job.status, status_detail: waited.job.status_detail ?? null, result };
      };
    }
    default:
      throw Error("Unsupported headless execution action: " + action);
  }
}

export async function executeHeadlessBatch(
  batch: HeadlessWorkflowExecutionBatch, clients: HeadlessExecutionBackendClients, onEvent?: OnEvent,
): Promise<HeadlessExecutionRunResult> {
  const current = clients.captureAuthority?.();
  function check() {
    if (current && !current()) throw Error("Headless backend changed. Review submitted work before continuing.");
  }
  check();
  const plan = structuredClone(batch.steps).map(step => ({
    step, execute: bindAction(clients, step, check, onEvent),
  }));
  const results = new Map<number, Record<string, unknown>>();
  const completed: HeadlessExecutionStepResult[] = [];
  for (const { step, execute } of plan) {
    check();
    onEvent?.({ message: `[step ${step.index}] start ${step.action}` });
    check();
    const payload = asRecord(resolveExecutionValue(step.payload, results));
    const result = await execute(payload);
    check();
    results.set(step.index, result);
    completed.push({ index: step.index, action: step.action, result });
    onEvent?.({ message: `[step ${step.index}] done ${step.action}` });
  }
  check();
  return { steps: completed };
}
