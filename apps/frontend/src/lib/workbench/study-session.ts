import { sameRecords } from "./same-records.ts";
import {
  captureStudySession, checkStudySession as check, isStudyIndex, isStudySessionId, parseStudySession,
  parseStudyWorkflow, studySessionSchema, verifyIssue, verifyResult, type StudySession, type StudyWorkflow,
} from "./study-session-receipt.ts";

// This port owns the service binding. Neither an imported workflow nor a
// handoff file supplies endpoints, credentials, artifacts to restore or code.
export type StudySessionPort = {
  newId(): string;
  rememberId(id: string): void;
  lastId(): string | null;
  request(path: string, signal: AbortSignal, body?: object): Promise<unknown>;
};

const root = "/api/v1/study-sessions";

function waitForPoll(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    const timer = setTimeout(finish, 200);
    signal.addEventListener("abort", finish, { once: true });
  });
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
  async function receive(id: string, suffix: string, body?: object, before?: StudySession, stop?: number) {
    check(isStudySessionId(id));
    return captureStudySession(await request(root + suffix, body), id, projectId, before, stop);
  }
  function read(id: string) {
    return receive(id, "/" + id);
  }
  function observe(accepted: StudySession) {
    return receive(accepted.session_id, "/" + accepted.session_id, undefined, accepted);
  }
  async function reconcile(reviewed: StudySession) {
    const s = await read(parseStudySession(reviewed).session_id);
    check(sameRecords(s, reviewed), "changed");
    return s;
  }
  return {
    read, reconcile, observe,
    async waitForBoundary(snapshot: StudySession) {
      for (let i = 0; snapshot.phase === "running" && i < 100; i++) {
        guard();
        await waitForPoll(signal);
        snapshot = await observe(snapshot);
      }
      return snapshot;
    },
    async start(id: string, input: StudyWorkflow, stop: number) {
      const { graph, input_artifacts } = parseStudyWorkflow(input);
      check(isStudySessionId(id) && isStudyIndex(stop, 1, graph.nodes.length));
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
      check(reviewed.phase === "paused" && isStudyIndex(stop, reviewed.receipts.length + 1, reviewed.total_nodes));
      const before = await reconcile(reviewed);
      guard();
      // A receiving host may never have started this workflow locally.
      port.rememberId(before.session_id);
      return receive(before.session_id, "/" + before.session_id + "/advance", {
        schema_version: studySessionSchema, expected_revision: before.revision,
        envelope_sha256: before.envelope_sha256, controller: "workbench", stop_after: stop,
      }, before, stop);
    },
    async issue(snapshot: StudySession) {
      check(snapshot.phase === "failed");
      return verifyIssue(await request("/api/v1/jobs/" + snapshot.session_id), snapshot);
    },
    async result(snapshot: StudySession) {
      check(snapshot.phase === "completed", "result");
      await reconcile(snapshot);
      return verifyResult(await request("/api/v1/jobs/" + snapshot.session_id), snapshot);
    },
  };
}
