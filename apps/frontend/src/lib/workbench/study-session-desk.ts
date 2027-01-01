import { saveWorkbenchFile, type WorkbenchDocuments, type WorkbenchSaveNotice } from "./documents.ts";
import { createStudySessionClient, type StudySessionPort } from "./study-session.ts";
import {
  isStudySessionId, parseStudySession, parseStudyWorkflow,
  type SessionIssue, type SessionResult, type StudySession, type StudyWorkflow,
} from "./study-session-receipt.ts";

type ErrorKind = "invalid" | "changed" | "unknown" | "result" | "context" | "denied" | "export";
export type SessionView = {
  id: string;
  busy?: boolean;
  error?: ErrorKind;
  save?: WorkbenchSaveNotice;
  draft?: StudyWorkflow;
  snapshot?: StudySession;
  result?: SessionResult;
  issue?: SessionIssue;
};
type Action = "load" | "read" | "submit" | "receipt" | "result";
const maxBytes = 16 * 1024 * 1024;

export function sessionFilename(id: string, action: "receipt" | "result") {
  return id + (action === "receipt" ? ".study-session.json" : ".result.json");
}

function reason(error: unknown, fallback: ErrorKind): ErrorKind {
  if (error instanceof Error) {
    if (error.message === "study_session:context") return "context";
    if (error.message === "study_session:changed") return "changed";
    if (error.message === "study_session:result") return "result";
    if ("statusCode" in error) {
      if (error.statusCode === 409) return "changed";
      if (error.statusCode === 401 || error.statusCode === 403) return "denied";
      if (error.statusCode === 422) return "invalid";
    }
  }
  return fallback;
}

// One view owns at most one action. Disposing the view stops observation,
// never the underlying research. There is no automatic retry of a write.
export function createStudySessionDesk(
  port: StudySessionPort, documents: WorkbenchDocuments,
  capture: () => () => boolean, projectId: string | null, publish: (s: SessionView) => void,
) {
  const abort = new AbortController();
  const signal = abort.signal;
  let current = capture();
  let state: SessionView = { id: "" };
  const set = (next: SessionView) => {
    if (!signal.aborted) publish(state = next);
  };
  function guard() {
    if (signal.aborted || !current()) throw Error("study_session:context");
  }
  function enter(id: string) {
    if (state.busy || signal.aborted) return;
    set({ id });
  }
  function reopen() {
    try {
      const recent = port.lastId();
      enter(isStudySessionId(recent) ? recent : "");
    } catch { enter(""); }
  }

  function stage(input: unknown) {
    if (signal.aborted || state.busy) return;
    try {
      current = capture();
      guard();
      // Staging is a review boundary, not a live link to the editor.
      const draft = structuredClone(parseStudyWorkflow(input));
      set({ id: port.newId(), draft });
    } catch (e) {
      set({ id: "", error: reason(e, "invalid") });
    }
  }

  async function run(action: Action, stop = 0) {
    if (state.busy || signal.aborted) return;
    const before = state;
    set({ ...before, error: undefined, save: undefined, busy: true });
    let id = before.id;
    let fallback: ErrorKind = "unknown";
    try {
      // A picker can be cancelled. It must not rebind the existing review to
      // a different workspace just because the user opened it.
      if (action === "read" || (action === "load" && !before.snapshot && !before.draft)) current = capture();
      guard();
      const client = createStudySessionClient(port, signal, current, projectId);
      let snapshot: StudySession;
      if (action === "load") {
        fallback = "invalid";
        const doc = await documents.choose?.(signal);
        guard();
        if (!doc) return set(before);
        if (!Number.isSafeInteger(doc.size) || doc.size <= 0 || doc.size > maxBytes) throw Error();
        const text = await doc.text();
        guard();
        if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) throw Error();
        const input: unknown = JSON.parse(text);
        if (input && typeof input === "object" && "graph" in input) {
          const draft = parseStudyWorkflow(input);
          return set({ id: port.newId(), draft });
        }
        const receipt = parseStudySession(input);
        id = receipt.session_id;
        fallback = "unknown";
        snapshot = await client.reconcile(receipt);
      } else if (action === "read") {
        snapshot = await client.read(id);
      } else if (action === "submit") {
        if (before.draft) snapshot = await client.start(id, before.draft, stop);
        else if (before.snapshot) snapshot = await client.advance(before.snapshot, stop);
        else throw Error();
      } else {
        const data = action === "receipt" ? before.snapshot : before.result;
        if (!documents.save || !data || !before.snapshot) throw Error();
        // Save only a reviewed, unmodified boundary. An old recipient still
        // has to check it against its own connection before it can advance.
        const reviewed = before.snapshot;
        const notice = await saveWorkbenchFile(documents, sessionFilename(id, action), signal, async () => {
          await client.reconcile(reviewed);
          fallback = "export";
          return JSON.stringify(data) + "\n";
        }, guard);
        guard();
        return set(notice ? { ...before, error: undefined, save: notice } : before);
      }
      guard();
      // A running v1 segment has no new receipts until the boundary changes.
      if (snapshot.phase === "running") {
        set({ id, snapshot, busy: true });
        snapshot = await client.waitForBoundary(snapshot);
        guard();
      }
      if (snapshot.phase === "failed") {
        const issue = await client.issue(snapshot);
        guard();
        return set({ id, snapshot, issue });
      }
      if (snapshot.phase !== "completed") return set({ id, snapshot });
      fallback = "result";
      const result = await client.result(snapshot);
      guard();
      set({ id, snapshot, result });
    } catch (e) {
      if (signal.aborted) return;
      const error = current() ? reason(e, fallback) : "context";
      // Only a local file failure may keep a reviewed boundary. Once we have
      // asked the service about a receipt, a mismatch must retire it.
      const localFailure = action === "load" && fallback === "invalid" && error === "invalid";
      set(error === "export" || localFailure ? { ...before, error, save: undefined } : { id, error });
    }
  }
  return { run, enter, reopen, stage, close: () => abort.abort() };
}
