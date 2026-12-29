"use client";

import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { ModelVersionRecord, ProjectRecord } from "@/lib/api/project-types";
import { createWorkbenchProjectContext } from "@/lib/workbench/project-context";
import { withWorkbenchFeedbackInvalidation, type WorkbenchFeedback } from "./workbench-feedback";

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
