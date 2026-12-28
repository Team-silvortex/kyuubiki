import { requestJsonWithContext } from "./core";
import { captureWorkbenchApiAuthority } from "./auth-context";
import { createProjectScriptService } from "../workbench/project-script-service";
import type { JobEnvelope } from "./fem-shared";
import type { Beam1dResult } from "./fem-1d";
import type { ModelEnvelope, ModelVersionEnvelope } from "./project-types";

// The installed editor's same-origin loopback proxy is the entire authority of this
// demo. Never pick up a remote Workbench target, stored project or model credential.
const local = { resolveUrl: (path: string) => path, buildAuthHeaders: () => ({}) };
function request<T>(path: string, options: RequestInit = {}) {
  return requestJsonWithContext<T>(local, path, {
    ...options, credentials: "omit", mode: "same-origin", redirect: "error", cache: "no-store",
  }, 12_000);
}

export function guidedReads(signal: AbortSignal) {
  return {
    readModel: (id: string) => request<ModelEnvelope>("/api/v1/models/" + id, { signal }),
    readVersion: (id: string) => request<ModelVersionEnvelope>("/api/v1/model-versions/" + id, { signal }),
    readJob: (id: string) => readMissionJob(id, signal),
  };
}

export function readStudyBundle(projectId: string) {
  if (!/^[\w-]{1,128}$/.test(projectId)) throw Error("harness:identity");
  return request<unknown>("/api/v1/projects/" + projectId + "/bundle");
}

export function localStudyScripts() {
  return createProjectScriptService(request, captureWorkbenchApiAuthority);
}

export async function checkMissionRuntime(signal: AbortSignal) {
  await readStudyPool(signal);
}

export async function readStudyPool(signal: AbortSignal) {
  const health = await request<{ service: string; status: string; transport?: { solver_agents?: unknown[] } }>(
    "/api/health", { signal });
  if (health.service !== "kyuubiki-orchestrator" || health.status !== "ok" ||
      !Array.isArray(health.transport?.solver_agents) || !health.transport.solver_agents.length) {
    throw Error("beam_mission:runtime");
  }
  return health.transport.solver_agents;
}

export function readMissionJob(id: string, signal?: AbortSignal) {
  return request<JobEnvelope<Beam1dResult>>("/api/v1/jobs/" + id, { method: "GET", signal });
}

export function submitMissionJob(input: object) {
  return request<JobEnvelope>("/api/v1/fem/beam-1d/jobs", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
}
