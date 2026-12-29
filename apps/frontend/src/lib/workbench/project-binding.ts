export type WorkbenchProjectSelection = {
  projectId: string | null;
  modelId: string | null;
  versionId: string | null;
};

function identity({ projectId, modelId, versionId }: WorkbenchProjectSelection) {
  // No host, grant, transient opening or uncommitted draft travels with the IDs.
  return Object.freeze({ projectId, modelId, versionId });
}

export function createProjectBinding(initial: WorkbenchProjectSelection) {
  let selected = identity(initial);
  return {
    read: () => selected,
    replace(next: WorkbenchProjectSelection) {
      if (selected.projectId === next.projectId && selected.modelId === next.modelId &&
          selected.versionId === next.versionId) return false;
      // Each real transition has its own identity, including A -> B -> A.
      selected = identity(next);
      return true;
    },
  };
}

export function changeProjectSelection(current: WorkbenchProjectSelection,
  kind: keyof WorkbenchProjectSelection, id: string | null): WorkbenchProjectSelection {
  if (current[kind] === id) return current;
  if (kind === "projectId") return { projectId: id, modelId: null, versionId: null };
  if (kind === "modelId") return { ...current, modelId: id, versionId: null };
  return { ...current, versionId: id };
}
