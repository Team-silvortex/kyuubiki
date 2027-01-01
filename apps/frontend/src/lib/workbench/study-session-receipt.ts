import { isJobStatusDetailConsistent, type JobStatusDetail } from "../api/job-status.ts";

export const studySessionSchema = "kyuubiki.study-session/v1";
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

const workflowFields = ["graph", "input_artifacts"];
const sessionFields = [
  "schema_version", "session_id", "workflow_id", "project_id", "model_version_id", "envelope_sha256",
  "revision", "phase", "total_nodes", "node_ids", "receipts", "segments",
];
const rowFields = ["node_id", "status"];
const segmentFields = ["controller", "from", "stop_after"];

function fields(obj: unknown, keys: string[]): obj is Record<string, unknown> {
  return record(obj) && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
}

const name = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;
const graphId = (s: unknown) => name(s) && /^[A-Za-z0-9_.-]{1,128}$/.test(s);
const nodeId = (s: unknown): s is string => name(s) && /^[A-Za-z0-9_-]{1,128}$/.test(s);
export const isStudySessionId = (s: unknown): s is string => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
export const isStudyIndex = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

export function checkStudySession(valid: unknown, reason = "invalid"): asserts valid {
  if (!valid) throw Error("study_session:" + reason);
}

export function parseStudyWorkflow(value: unknown): StudyWorkflow {
  checkStudySession(fields(value, workflowFields) && record(value.input_artifacts) && record(value.graph));
  const { id, nodes } = value.graph;
  checkStudySession(graphId(id) && Array.isArray(nodes) && isStudyIndex(nodes.length, 1, 2048));
  const ids = new Set<string>();
  for (const node of nodes) {
    checkStudySession(record(node) && nodeId(node.id) && !ids.has(node.id));
    ids.add(node.id);
  }
  return value as StudyWorkflow;
}

export function parseStudySession(value: unknown): StudySession {
  checkStudySession(fields(value, sessionFields));
  const { node_ids, receipts, segments, total_nodes: n, phase } = value;
  checkStudySession(value.schema_version === studySessionSchema && isStudySessionId(value.session_id)
    && graphId(value.workflow_id) && name(value.project_id) && (value.model_version_id === null || name(value.model_version_id))
    && typeof value.envelope_sha256 === "string" && /^[a-f0-9]{64}$/.test(value.envelope_sha256)
    && phases.some(p => p === phase) && isStudyIndex(n, 1, 2048)
    && Array.isArray(node_ids) && node_ids.length === n
    && Array.isArray(segments) && isStudyIndex(value.revision, 1, n) && segments.length === value.revision
    && Array.isArray(receipts) && receipts.length <= n);
  const remaining = new Set<string>();
  for (const id of node_ids) {
    checkStudySession(nodeId(id) && !remaining.has(id));
    remaining.add(id);
  }
  for (const row of receipts) {
    checkStudySession(fields(row, rowFields) && name(row.node_id) && remaining.delete(row.node_id)
      && (row.status === "completed" || row.status === "skipped" || row.status === "failed"));
  }
  let target = 0, from = 0;
  for (const segment of segments) {
    checkStudySession(fields(segment, segmentFields)
      && (segment.controller === "workbench" || segment.controller === "headless")
      && isStudyIndex(segment.from, target, target ? receipts.length : 0)
      && isStudyIndex(segment.stop_after, segment.from + 1, n));
    from = segment.from;
    target = segment.stop_after;
  }
  const drained = receipts.length >= target && receipts.length < n;
  const pending = receipts.length === from;
  checkStudySession(phase === "completed" ? receipts.length === n : phase === "paused" ? drained
    : phase === "running" ? pending : pending || drained);
  return value as StudySession;
}

// Session v1 rows and segments have only scalar fields. Always validate the
// complete response; a revision alone does not identify the accepted history.
export function captureStudySession(value: unknown, id: string, projectId: string | null,
  before?: StudySession, stop?: number): StudySession {
  const s = parseStudySession(value);
  checkStudySession(s.session_id === id && (!projectId || s.project_id === projectId), "changed");
  if (before) {
    checkStudySession(s.envelope_sha256 === before.envelope_sha256 && s.session_id === before.session_id
      && s.workflow_id === before.workflow_id && s.project_id === before.project_id
      && s.model_version_id === before.model_version_id && s.total_nodes === before.total_nodes
      && s.node_ids.every((node, i) => node === before.node_ids[i])
      && s.segments.length === before.segments.length + (stop === undefined ? 0 : 1)
      && before.segments.every((segment, i) => segment.from === s.segments[i].from
        && segment.controller === s.segments[i].controller && segment.stop_after === s.segments[i].stop_after)
      && s.receipts.length >= before.receipts.length
      && before.receipts.every((row, i) => row.node_id === s.receipts[i].node_id && row.status === s.receipts[i].status),
    "changed");
    if (stop !== undefined) {
      // A parallel wave may drain past the target. Continue from the actual count.
      const segment = s.segments[before.segments.length];
      checkStudySession(segment.controller === "workbench" && segment.from === before.receipts.length
        && segment.stop_after === stop, "changed");
    } else if (s.phase === before.phase && s.receipts.length === before.receipts.length) {
      return before;
    }
  }
  // The host can reuse its response storage, even for a later revision.
  return { ...s, node_ids: s.node_ids.slice(), receipts: s.receipts.map(row => ({ ...row })),
    segments: s.segments.map(segment => ({ ...segment })) };
}

export type SessionResult = { job: Record<string, unknown>; result: { artifacts: Record<string, unknown> } };
export type SessionIssue = { node: string; code: "no_matching_agent" | "invalid_params" };

function verifiedJob(payload: unknown, s: StudySession) {
  checkStudySession(record(payload) && record(payload.job) && record(payload.result), "result");
  const { job, result } = payload;
  checkStudySession(job.job_id === s.session_id && job.project_id === s.project_id && job.status === s.phase
    && job.model_version_id === s.model_version_id
    && isJobStatusDetailConsistent(s.phase, job.status_detail as JobStatusDetail)
    && result.workflow_id === s.workflow_id && record(result.recovery)
    && result.recovery.envelope_sha256 === s.envelope_sha256 && result.recovery.state === s.phase, "result");
  return { job, result, recovery: result.recovery };
}

export function verifyIssue(payload: unknown, s: StudySession): SessionIssue | undefined {
  const { recovery } = verifiedJob(payload, s);
  const f = recovery.failure;
  if (record(f) && nodeId(f.node_id) && s.node_ids.includes(f.node_id)
    && (f.reason_code === "no_matching_agent" || f.reason_code === "invalid_params")) {
    return { node: f.node_id, code: f.reason_code };
  }
}

export function verifyResult(payload: unknown, s: StudySession): SessionResult {
  const { job, result } = verifiedJob(payload, s);
  checkStudySession(job.progress === 1 && record(result.artifacts)
    && Array.isArray(result.node_runs) && result.node_runs.length === s.receipts.length
    && Array.isArray(result.completed_nodes) && Array.isArray(result.skipped_nodes)
    && Array.isArray(result.failed_nodes), "result");
  const groups = { completed: result.completed_nodes, skipped: result.skipped_nodes, failed: result.failed_nodes };
  const seen = { completed: 0, skipped: 0, failed: 0 };
  for (let i = 0; i < s.receipts.length; i++) {
    const { node_id, status } = s.receipts[i];
    const row = result.node_runs[i];
    checkStudySession(record(row) && row.node_id === node_id && row.status === status
      && groups[status][seen[status]++] === node_id, "result");
  }
  checkStudySession(seen.completed === groups.completed.length && seen.skipped === groups.skipped.length
    && seen.failed === groups.failed.length, "result");
  // Capture the reviewed output once, not again from a mutable host cache at export.
  return structuredClone(payload as SessionResult);
}
