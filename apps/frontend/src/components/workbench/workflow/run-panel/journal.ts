import type { WorkflowResultPanel } from "@/lib/api/workflow-types";
import { captureWorkbenchDocumentAuthority } from "@/lib/api/authority-document-lifecycle";
import { executionGraph } from "@/lib/workbench/workflow-executable";
import type { WorkflowDraftRunner, WorkflowRunRecord } from "../workbench-workflow-types";
import type { PanelAttempt, RunSource } from "./model";
import { runInputs } from "./inputs";

export type RunCheckpoint = {
  key: symbol;
  source: RunSource;
  group?: string;
  layout?: WorkflowResultPanel;
  attempt: PanelAttempt;
  current(): boolean;
};

export type RunSubmission = Pick<RunCheckpoint, "source" | "group" | "layout" | "current">;
export type RunJournal = ReturnType<typeof createRunJournal>;

// One submission per workspace, never per modal. Result payloads stay in the
// controller's run history; the journal holds only the accepted inputs and ID.
export function createRunJournal(captureBinding: () => () => boolean) {
  let entry: RunCheckpoint | null = null;
  const listeners = new Set<() => void>();
  const snapshot = () => entry?.current() ? entry : null;
  const publish = (next: RunCheckpoint | null) => {
    entry = next;
    listeners.forEach(listener => listener());
  };
  function capture() {
    const binding = captureBinding(), document = captureWorkbenchDocumentAuthority();
    return () => binding() && document();
  }

  function submit(
    frame: RunSubmission,
    runs: WorkflowRunRecord[], run: WorkflowDraftRunner,
  ) {
    const previous = snapshot();
    if (!frame.current() || (previous && !previous.attempt.settled)) return;
    const key = Symbol();
    const { source: { workflow, graph } } = frame;
    // The sent body and the retained inputs have one source of truth. No
    // independently supplied wire payload can disagree with the visible draft.
    const { inputArtifacts, missing } = runInputs(graph, frame.source.texts);
    if (missing !== undefined) return;
    const texts = Object.freeze(Object.fromEntries(Object.keys(inputArtifacts)
      .map(id => [id, frame.source.texts[id]])));
    publish({ ...frame, source: { ...frame.source, texts }, key, attempt: { graph, settled: false } });
    const live = () => {
      const last = snapshot();
      return last?.key === key && !last.attempt.settled ? last : null;
    };
    const ids = new Set(runs.map(item => item.jobId));
    function accept(id: string) {
      const pending = live();
      if (!pending || pending.attempt.id || typeof id !== "string" || !id.trim() || ids.has(id))
        throw Error("workflow:unconfirmed");
      publish({ ...pending, attempt: { graph, id, settled: false } });
    }
    async function dispatch() {
      try {
        if (live()) await run(workflow.id, executionGraph(graph), inputArtifacts, accept);
      } catch {
        // Losing the acknowledgement is not proof of non-execution. Preserve
        // the ID, if any, and never submit again as part of recovery.
      } finally {
        const pending = live();
        if (pending) publish({ ...pending, attempt: { ...pending.attempt, settled: true } });
      }
    }
    void dispatch();
    return key;
  }

  return {
    capture, snapshot, submit,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    present(key: symbol, layout?: WorkflowResultPanel) {
      const last = snapshot();
      if (last?.key === key && last.attempt.settled) publish({ ...last, layout });
    },
    retire() { if (entry && !entry.current()) publish(null); },
  };
}
