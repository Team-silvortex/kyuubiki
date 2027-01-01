"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ModelVersionRecord, ProjectRecord } from "@/lib/api/project-types";
import { createWorkbenchProjectContext } from "@/lib/workbench/project-context";
import { withWorkbenchFeedbackInvalidation, type WorkbenchFeedback } from "./workbench-feedback";
import { workbenchLibraryRecordSources } from "./workbench-library-record-source";

export function useWorkbenchProjectState(
  feedback: WorkbenchFeedback,
  { defaultProjectLabel, defaultLoadedModelName }: { defaultProjectLabel: string; defaultLoadedModelName: string },
) {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [modelVersions, setModelVersions] = useState<ModelVersionRecord[]>([]);
  const [projectNameDraft, setProjectNameDraft] = useState(defaultProjectLabel);
  const [projectDescriptionDraft, setProjectDescriptionDraft] = useState("");
  const [loadedModelName, setRawLoadedModelName] = useState(defaultLoadedModelName);
  const [setLoadedModelName] = useState(() => withWorkbenchFeedbackInvalidation(feedback, setRawLoadedModelName));

  const [projectContext] = useState(() => createWorkbenchProjectContext({
    projectId: null, modelId: null, versionId: null,
  }));
  const { current, subscribe, setSelectedProjectId, setSelectedModelId, setSelectedVersionId } = projectContext.selection;
  const { projectId: selectedProjectId, modelId: selectedModelId, versionId: selectedVersionId } =
    useSyncExternalStore(subscribe, current, current);
  useLayoutEffect(() => {
    projectContext.mount();
    return () => projectContext.dispose();
  }, [projectContext]);

  return {
    projectContext,
    projects, setProjects,
    selectedProjectId, setSelectedProjectId,
    selectedModelId, setSelectedModelId,
    selectedVersionId, setSelectedVersionId,
    modelVersions, setModelVersions,
    projectNameDraft, setProjectNameDraft,
    projectDescriptionDraft, setProjectDescriptionDraft,
    loadedModelName, setLoadedModelName,
  };
}

export function useWorkbenchProjectFields({
  projects, selectedProjectId, projectNameDraft, projectDescriptionDraft, setProjectNameDraft, setProjectDescriptionDraft,
}: ReturnType<typeof useWorkbenchProjectState>, defaultLabel: string) {
  const baseline = useRef<{
    id: string | null; name: string; description: string; source: ReturnType<typeof workbenchLibraryRecordSources.sourceOf>;
  } | null>(null);

  useLayoutEffect(() => {
    const selected = projects.find(row => row.project_id === selectedProjectId);
    if (selectedProjectId !== null && !selected) return;
    const source = workbenchLibraryRecordSources.sourceOf(projects);
    const name = selected?.name ?? defaultLabel;
    const description = selected?.description ?? "";
    const previous = baseline.current;
    baseline.current = { id: selectedProjectId, name, description, source };

    // Selection can detach before the post-delete catalog arrives. Retire the
    // saved pair, but keep both fields if the user edited either one.
    const sameProject = previous?.id === selectedProjectId && previous.source === source;
    if (previous && (selectedProjectId === null || sameProject) &&
        (projectNameDraft !== previous.name || projectDescriptionDraft !== previous.description)) return;
    if (projectNameDraft !== name) setProjectNameDraft(name);
    if (projectDescriptionDraft !== description) setProjectDescriptionDraft(description);
  }, [projects, selectedProjectId, defaultLabel, projectNameDraft, projectDescriptionDraft,
    setProjectNameDraft, setProjectDescriptionDraft]);
}
