import type { ProjectRecord } from "../api/project-types";
import { changeProjectSelection, createProjectBinding, type WorkbenchProjectSelection } from "./project-binding.ts";

export type { WorkbenchProjectSelection } from "./project-binding.ts";

export type WorkbenchOpening = { kind: "model" | "version"; id: string };

export type WorkbenchProjectRefresh = (
  bootstrap?: boolean,
  preferredProjectId?: string | null,
  options?: {
    preserveSelection?: boolean;
    accept?: (records: readonly ProjectRecord[]) => boolean;
    onValidated?: (records: ProjectRecord[]) => void;
  },
) => Promise<void>;

// This is an in-process attachment, not a cross-device lock. Reopening a
// stored study still requires a new grant and a verified project checkpoint.
export function createWorkbenchProjectSession(initial: WorkbenchProjectSelection) {
  const binding = createProjectBinding(initial);
  let owner: ReturnType<typeof attachProject> | undefined;
  return {
    current: binding.read,
    attach() {
      const previous = owner;
      const context = attachProject(binding, () => owner === context);
      owner = context;
      previous?.dispose();
      return context;
    },
  };
}

export function createWorkbenchProjectContext(initial: WorkbenchProjectSelection) {
  return createWorkbenchProjectSession(initial).attach();
}

function attachProject(binding: ReturnType<typeof createProjectBinding>, owns: () => boolean) {
  let revision = 0;
  let draftRevision = 0;
  let attachment: symbol | null = Symbol();
  const active = () => attachment !== null && owns();
  let opening: WorkbenchOpening | null = null;
  const selectionListeners = new Set<() => void>();
  const navigationListeners = new Set<() => void>();
  const subscribe = (listeners: Set<() => void>) => (notify: () => void) => {
    const listener = () => notify();
    if (active()) listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  function setOpening(next: WorkbenchOpening | null) {
    if (opening === next) return;
    opening = next;
    navigationListeners.forEach(listener => listener());
  }
  const captureBinding = () => {
    const atStart = attachment;
    const record = binding.read();
    return () => active() && atStart === attachment && record === binding.read();
  };
  const capture = () => {
    const sameBinding = captureBinding();
    const captured = revision;
    return () => sameBinding() && captured === revision;
  };

  // An outstanding save/open can still describe the right project and the
  // wrong editor contents. Retire only its right to apply, not the receipt.
  const captureDraft = () => {
    const ownsIntent = capture();
    const atStart = draftRevision;
    return () => ownsIntent() && atStart === draftRevision;
  };
  const begin = (ticket: typeof capture) => {
    if (!active()) return ticket();
    revision += 1;
    const current = ticket();
    setOpening(null);
    return current;
  };

  function replace(next: WorkbenchProjectSelection, clearOpening: boolean) {
    if (!active()) return capture();
    const changed = binding.replace(next);
    // A subscriber can start a different intent synchronously. Never capture
    // that newer intent as the caller's right to apply an old result.
    const current = capture();
    if (clearOpening || (changed && opening &&
        opening.id !== (opening.kind === "model" ? next.modelId : next.versionId))) setOpening(null);
    if (changed) selectionListeners.forEach(notify => notify());
    return current;
  }
  const update = (next: WorkbenchProjectSelection) => replace(next, false);
  const select = (kind: keyof WorkbenchProjectSelection) => (id: string | null) => {
    update(changeProjectSelection(binding.read(), kind, id));
  };

  return {
    capture,
    captureDraft,
    draftChanged() { if (active()) draftRevision += 1; },
    selection: {
      current: binding.read,
      subscribe: subscribe(selectionListeners),
      setSelectedProjectId: select("projectId"),
      setSelectedModelId: select("modelId"),
      setSelectedVersionId: select("versionId"),
    },
    beginDraftAction: () => begin(captureDraft),
    navigation: {
      current: () => opening,
      subscribe: subscribe(navigationListeners),
    },
    // A pending read is not a committed model binding. Its target can be
    // superseded, including by a second read of exactly the same record.
    beginOpen(kind: WorkbenchOpening["kind"], id: string) {
      const target = { kind, id };
      revision += 1;
      const isCurrent = captureDraft();
      if (active()) setOpening(target);
      return { isCurrent, finish: () => { if (opening === target) setOpening(null); } };
    },
    // Opening a picker or starting a save is not a change of the solver's input binding.
    captureBinding,
    current: () => ({ ...binding.read() }),
    hasModel: (modelId: string) => active() && binding.read().modelId === modelId,
    detachDeleted: (kind: keyof WorkbenchProjectSelection, id: string) => {
      if (!active() || binding.read()[kind] !== id) return null;
      const next = changeProjectSelection(binding.read(), kind, null);
      return replace(next, true)() ? next : null;
    },
    begin: () => {
      // The latest load/save intent wins even before its selection has committed.
      return begin(capture);
    },
    update,
    mount: () => { if (owns() && !attachment) attachment = Symbol(); },
    dispose: () => {
      if (!attachment) return;
      attachment = null;
      revision += 1;
      opening = null;
      navigationListeners.clear();
      selectionListeners.clear();
    },
  };
}

export type WorkbenchProjectContext = ReturnType<typeof createWorkbenchProjectContext>;

export function workbenchProjectContextChangedError() {
  return new Error("WORKBENCH_CONTEXT_CHANGED: the workspace changed while the operation was pending; inspect its result before continuing.");
}
