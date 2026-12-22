"use client";

import { useLayoutEffect, useState } from "react";
import type { ModelVersionRecord, ProjectRecord } from "@/lib/api/project-types";
import { createWorkbenchProjectContext } from "@/lib/workbench/project-context";
import { withWorkbenchFeedbackInvalidation, type WorkbenchFeedback } from "./workbench-feedback";

export function useWorkbenchProjectState(
  feedback: WorkbenchFeedback,
  { defaultProjectLabel, defaultLoadedModelName }: { defaultProjectLabel: string; defaultLoadedModelName: string },
) {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [modelVersions, setModelVersions] = useState<ModelVersionRecord[]>([]);
  const [projectNameDraft, setProjectNameDraft] = useState(defaultProjectLabel);
  const [projectDescriptionDraft, setProjectDescriptionDraft] = useState("");
  const [loadedModelName, setRawLoadedModelName] = useState(defaultLoadedModelName);
  const [setLoadedModelName] = useState(() => withWorkbenchFeedbackInvalidation(feedback, setRawLoadedModelName));

  const [projectContext] = useState(() => createWorkbenchProjectContext({
    projectId: selectedProjectId, modelId: selectedModelId, versionId: selectedVersionId,
  }));
  useLayoutEffect(() => {
    projectContext.update({ projectId: selectedProjectId, modelId: selectedModelId, versionId: selectedVersionId });
  }, [projectContext, selectedProjectId, selectedModelId, selectedVersionId]);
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
