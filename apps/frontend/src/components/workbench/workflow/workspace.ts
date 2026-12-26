import type { WorkflowCatalogEntry, WorkflowGraphDefinition } from "@/lib/api/workflow-types";
import { createRunJournal } from "./run-panel/journal";
import type { WorkflowPackage } from "./workbench-workflow-package";
import type { WorkflowPackageImportDiagnostic } from "./workbench-workflow-package-adapter";

type Draft = {
  graph: WorkflowGraphDefinition;
  texts: Record<string, string>;
  importedPackage: WorkflowPackage | null;
  diagnostics: WorkflowPackageImportDiagnostic[];
};

// Unlike a submitted checkpoint, this slot belongs to the selected catalog
// entry. Keep only the last immutable edit references, never a mounted editor.
export function createWorkflowSession(captureBinding: () => () => boolean) {
  const journal = createRunJournal(captureBinding);
  let copy: { owner: WorkflowCatalogEntry; current(): boolean; draft?: Draft } | null = null;

  function openDraft(owner: WorkflowCatalogEntry, fromCatalog?: () => {
    graph: WorkflowGraphDefinition | null; texts: Draft["texts"];
  }) {
    const previous = copy?.owner === owner && copy.current() ? copy.draft : undefined;
    let clean = previous ? undefined : fromCatalog?.();
    const slot = { owner, current: journal.capture(), draft: previous };
    copy = slot;
    const current = () => slot === copy && slot.current();
    return {
      current,
      initial: previous ?? (clean && { ...clean, importedPackage: null, diagnostics: [] }),
      save(draft: Draft) {
        if (!current()) return;
        // Opening Builder is not an edit. Drop the seed references on the first change.
        if (clean && clean.graph === draft.graph && clean.texts === draft.texts &&
            !draft.importedPackage && !draft.diagnostics.length) return;
        clean = undefined;
        slot.draft = draft;
      },
    };
  }

  function hasDraft() {
    return !!copy?.draft && copy.current();
  }

  function retire(selected: WorkflowCatalogEntry | null) {
    journal.retire();
    if (!copy) return false;
    const expired = !copy.current();
    if (expired || selected !== copy.owner) copy = null;
    return expired;
  }

  return { journal, openDraft, hasDraft, retire };
}

export type WorkflowSession = ReturnType<typeof createWorkflowSession>;
