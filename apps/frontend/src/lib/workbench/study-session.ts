import { sameRecords } from "./same-records.ts";
import { isJobStatusDetailConsistent, type JobStatusDetail } from "../api/job-status.ts";

// This port owns the service binding. Neither an imported workflow nor a
// handoff file supplies endpoints, credentials, artifacts to restore or code.
export type StudySessionPort = {
  newId(): string;
  rememberId(id: string): void;
  lastId(): string | null;
  request(path: string, signal: AbortSignal, body?: object): Promise<unknown>;
};
export const studySessionSchema = "kyuubiki.study-session/v1";
const root = "/api/v1/study-sessions";
type Row = { node_id: string; status: "completed" | "skipped" | "failed" };
type Segment = { controller: "workbench" | "headless"; from: number; stop_after: number };
const phases = ["paused", "running", "completed", "cancelled", "failed", "recovery_blocked"] as const;
export type StudySession = {
  schema_version: typeof studySessionSchema;
  session_id: string;
  workflow_id: string;
  project_id: string;
  model_version_id: string | null;
  envelope_sha256: string;
  revision: number;
  phase: typeof phases[number];
  total_nodes: number;
  node_ids: string[];
  receipts: Row[];
  segments: Segment[];
};
export type StudyWorkflow = {
  graph: { id: string; nodes: { id: string }[] };
  input_artifacts: Record<string, unknown>;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fields(obj: unknown, keys: string): obj is Record<string, unknown> {
  return record(obj) && Object.keys(obj).sort().join(" ") === keys;
}

const name = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;
const graphId = (s: unknown) => name(s) && /^[A-Za-z0-9_.-]{1,128}$/.test(s);
const nodeId = (s: unknown): s is string => name(s) && /^[A-Za-z0-9_-]{1,128}$/.test(s);
export const isStudySessionId = (s: unknown): s is string => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
const index = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

function check(valid: unknown, reason = "invalid"): asserts valid {
  if (!valid) throw Error("study_session:" + reason);
}

export function parseStudyWorkflow(value: unknown): StudyWorkflow {
  check(fields(value, "graph input_artifacts") && record(value.input_artifacts) && record(value.graph));
  const { id, nodes } = value.graph;
  check(graphId(id) && Array.isArray(nodes) && index(nodes.length, 1, 2048));
  const ids = new Set<string>();
  for (const node of nodes) {
    check(record(node) && nodeId(node.id) && !ids.has(node.id));
    ids.add(node.id);
  }
  return value as StudyWorkflow;
}

export function parseStudySession(value: unknown): StudySession {
  check(fields(value, "envelope_sha256 model_version_id node_ids phase project_id receipts revision schema_version segments session_id total_nodes workflow_id"));
  const { node_ids, receipts, segments, total_nodes: n, phase } = value;
  check(value.schema_version === studySessionSchema && isStudySessionId(value.session_id)
    && graphId(value.workflow_id) && name(value.project_id) && (value.model_version_id === null || name(value.model_version_id))
    && typeof value.envelope_sha256 === "string" && /^[a-f0-9]{64}$/.test(value.envelope_sha256)
    && phases.some(p => p === phase) && index(n, 1, 2048)
    && Array.isArray(node_ids) && node_ids.length === n && node_ids.every(nodeId)
    && Array.isArray(segments) && index(value.revision, 1, n) && segments.length === value.revision
    && Array.isArray(receipts) && receipts.length <= n);
  const remaining = new Set(node_ids);
  check(remaining.size === n);
  for (const row of receipts) {
    check(fields(row, "node_id status") && name(row.node_id) && remaining.delete(row.node_id)
      && (row.status === "completed" || row.status === "skipped" || row.status === "failed"));
  }
  let target = 0, from = 0;
  for (const segment of segments) {
    check(fields(segment, "controller from stop_after")
      && (segment.controller === "workbench" || segment.controller === "headless")
      && index(segment.from, target, target ? receipts.length : 0)
      && index(segment.stop_after, segment.from + 1, n));
    from = segment.from;
    target = segment.stop_after;
  }
  const drained = receipts.length >= target && receipts.length < n;
  const pending = receipts.length === from;
  check(phase === "completed" ? receipts.length === n : phase === "paused" ? drained
    : phase === "running" ? pending : pending || drained);
  return value as StudySession;
}

// Boundaries are cumulative resolved counts. A parallel wave may drain past
// the requested count, so a continuation starts at the actual receipt count.
function checkSegment(snapshot: StudySession, before: StudySession, segments: Segment[]) {
  check(snapshot.envelope_sha256 === before.envelope_sha256 && snapshot.session_id === before.session_id
    && snapshot.workflow_id === before.workflow_id && snapshot.project_id === before.project_id
    && snapshot.model_version_id === before.model_version_id && sameRecords(snapshot.node_ids, before.node_ids)
    && sameRecords(snapshot.segments, segments)
    && sameRecords(snapshot.receipts.slice(0, before.receipts.length), before.receipts), "changed");
}

export type SessionResult = { job: Record<string, unknown>; result: { artifacts: Record<string, unknown> } };
export type SessionIssue = { node: string; code: "no_matching_agent" | "invalid_params" };

function verifiedJob(payload: unknown, s: StudySession) {
  check(record(payload) && record(payload.job) && record(payload.result), "result");
  const { job, result } = payload;
  check(job.job_id === s.session_id && job.project_id === s.project_id && job.status === s.phase
    && job.model_version_id === s.model_version_id
    && isJobStatusDetailConsistent(s.phase, job.status_detail as JobStatusDetail)
    && result.workflow_id === s.workflow_id && record(result.recovery)
    && result.recovery.envelope_sha256 === s.envelope_sha256 && result.recovery.state === s.phase, "result");
  return { job, result, recovery: result.recovery };
}

function verifyResult(payload: unknown, s: StudySession): SessionResult {
  const { job, result } = verifiedJob(payload, s);
  check(job.progress === 1 && record(result.artifacts)
    && Array.isArray(result.node_runs) && result.node_runs.length === s.receipts.length
    && result.node_runs.every((row, i) => record(row) && row.node_id === s.receipts[i].node_id
      && row.status === s.receipts[i].status), "result");
  for (const kind of ["completed", "skipped", "failed"]) {
    check(sameRecords(result[kind + "_nodes"], s.receipts.filter(row => row.status === kind).map(row => row.node_id)), "result");
  }
  // Capture the reviewed output once, not again from a mutable host cache at export.
  return structuredClone(payload as SessionResult);
}

export function createStudySessionClient(
  port: StudySessionPort, signal: AbortSignal, current: () => boolean, projectId: string | null,
) {
  function guard() {
    check(!signal.aborted && current(), "context");
  }
  async function request(path: string, body?: object) {
    guard();
    const value = await port.request(path, signal, body);
    guard();
    return value;
  }
  async function receive(id: string, suffix = "", body?: object) {
    check(isStudySessionId(id));
    const s = parseStudySession(await request(root + suffix, body));
    check(s.session_id === id && (!projectId || s.project_id === projectId), "changed");
    // The host may reuse its response object when polling a newer revision.
    return structuredClone(s);
  }
  function read(id: string) {
    return receive(id, "/" + id);
  }
  async function reconcile(reviewed: StudySession) {
    const s = await read(parseStudySession(reviewed).session_id);
    check(sameRecords(s, reviewed), "changed");
    return s;
  }
  return {
    read, reconcile,
    async start(id: string, input: StudyWorkflow, stop: number) {
      const { graph, input_artifacts } = parseStudyWorkflow(input);
      check(isStudySessionId(id) && index(stop, 1, graph.nodes.length));
      guard();
      port.rememberId(id);
      const s = await receive(id, "", {
        schema_version: studySessionSchema, session_id: id, controller: "workbench", stop_after: stop,
        graph, input_artifacts, ...(projectId ? { project_id: projectId } : {}),
      });
      check(s.workflow_id === graph.id && s.model_version_id === null
        && sameRecords(s.node_ids, graph.nodes.map(node => node.id))
        && sameRecords(s.segments, [{ controller: "workbench", from: 0, stop_after: stop }]), "changed");
      return s;
    },
    async advance(reviewed: StudySession, stop: number) {
      check(reviewed.phase === "paused" && index(stop, reviewed.receipts.length + 1, reviewed.total_nodes));
      const before = await reconcile(reviewed);
      guard();
      // A receiving host may never have started this workflow locally.
      port.rememberId(before.session_id);
      const next = await receive(before.session_id, "/" + before.session_id + "/advance", {
        schema_version: studySessionSchema, expected_revision: before.revision,
        envelope_sha256: before.envelope_sha256, controller: "workbench", stop_after: stop,
      });
      checkSegment(next, before, [...before.segments, { controller: "workbench", from: before.receipts.length, stop_after: stop }]);
      return next;
    },
    async observe(accepted: StudySession) {
      const s = await read(accepted.session_id);
      checkSegment(s, accepted, accepted.segments);
      return s;
    },
    async issue(snapshot: StudySession): Promise<SessionIssue | undefined> {
      check(snapshot.phase === "failed");
      const { recovery } = verifiedJob(await request("/api/v1/jobs/" + snapshot.session_id), snapshot);
      const f = recovery.failure;
      if (record(f) && nodeId(f.node_id) && snapshot.node_ids.includes(f.node_id)
        && (f.reason_code === "no_matching_agent" || f.reason_code === "invalid_params")) {
        return { node: f.node_id, code: f.reason_code };
      }
    },
    async result(snapshot: StudySession) {
      check(snapshot.phase === "completed", "result");
      await reconcile(snapshot);
      return verifyResult(await request("/api/v1/jobs/" + snapshot.session_id), snapshot);
    },
  };
}
