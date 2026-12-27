import type { ProjectRecord } from "../api/project-types";

export type WorkbenchProjectSelection = {
  projectId: string | null;
  modelId: string | null;
  versionId: string | null;
};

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

export function createWorkbenchProjectContext(initial: WorkbenchProjectSelection) {
  let selection = { ...initial };
  let revision = 0;
  let bindingRevision = 0;
  let draftRevision = 0;
  let mounted = true;
  let opening: WorkbenchOpening | null = null;
  const listeners = new Set<() => void>();
  function setOpening(next: WorkbenchOpening | null) {
    if (opening === next) return;
    opening = next;
    listeners.forEach(listener => listener());
  }
  const capture = () => {
    const captured = mounted ? revision : -1;
    return () => mounted && captured === revision;
  };

  // An outstanding save/open can still describe the right project and the
  // wrong editor contents. Retire only its right to apply, not the receipt.
  const captureDraft = () => {
    const ownsIntent = capture();
    const atStart = draftRevision;
    return () => ownsIntent() && atStart === draftRevision;
  };
  const begin = () => {
    revision += 1;
    setOpening(null);
  };

  return {
    capture,
    draftChanged() { draftRevision += 1; },
    beginDraftAction() {
      begin();
      return captureDraft();
    },
    navigation: {
      current: () => opening,
      subscribe(notify: () => void) {
        listeners.add(notify);
        return () => { listeners.delete(notify); };
      },
    },
    // A pending read is not a committed model binding. Its target can be
    // superseded, including by a second read of exactly the same record.
    beginOpen(kind: WorkbenchOpening["kind"], id: string) {
      const target = { kind, id };
      revision += 1;
      const isCurrent = captureDraft();
      if (mounted) setOpening(target);
      return { isCurrent, finish: () => { if (opening === target) setOpening(null); } };
    },
    // Opening a picker or starting a save is not a change of the solver's input binding.
    captureBinding() {
      const bound = mounted ? bindingRevision : -1;
      return () => mounted && bound === bindingRevision;
    },
    current: () => ({ ...selection }),
    hasModel: (modelId: string) => mounted && selection.modelId === modelId,
    detachDeleted: (kind: keyof WorkbenchProjectSelection, id: string) => {
      if (!mounted || selection[kind] !== id) return null;
      selection = {
        projectId: kind === "projectId" ? null : selection.projectId,
        modelId: kind === "versionId" ? selection.modelId : null,
        versionId: null,
      };
      // Invalidate reads still in flight so they cannot reattach a deleted record.
      revision += 1;
      bindingRevision += 1;
      setOpening(null);
      return { ...selection };
    },
    begin: () => {
      // The latest load/save intent wins even before its selection has committed.
      begin();
      return capture();
    },
    update: (next: WorkbenchProjectSelection) => {
      const moved = selection.projectId !== next.projectId || selection.modelId !== next.modelId ||
        selection.versionId !== next.versionId;
      if (moved) {
        revision += 1;
        bindingRevision += 1;
      }
      selection = { ...next };
      if (moved && opening && opening.id !== (opening.kind === "model" ? next.modelId : next.versionId)) setOpening(null);
      // A caller applying its own selection can keep guarding subsequent awaits.
      return capture();
    },
    mount: () => { mounted = true; },
    dispose: () => { mounted = false; revision += 1; bindingRevision += 1; draftRevision += 1; setOpening(null); },
  };
}

export type WorkbenchProjectContext = ReturnType<typeof createWorkbenchProjectContext>;

export function workbenchProjectContextChangedError() {
  return new Error("WORKBENCH_CONTEXT_CHANGED: the workspace changed while the operation was pending; inspect its result before continuing.");
}
