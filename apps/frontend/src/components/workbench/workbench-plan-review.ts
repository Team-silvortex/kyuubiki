"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { AssistantConnectionError } from "@/lib/assistant/model-connection";
import type { AssistantPlan } from "@/lib/assistant/workbench-plan";
import { modelConnectionCopy, modelConnectionError } from "./workbench-model-connection-copy";

type Review =
  | { status: "idle" | "expired" }
  | { status: "pending"; revision: number }
  | { status: "ready"; revision: number; plan: AssistantPlan; approved: boolean }
  | { status: "failed"; message: string };

type PlanRequest = {
  workspaceRevision: number;
  language: string;
  mode: "local" | "llm";
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  prompt: string;
  onRequestPlan: (prompt: string, signal?: AbortSignal) => Promise<AssistantPlan>;
};

// Request and approval belong to the open panel. Only a reviewed action list
// and its workspace revision cross into the longer-lived execution session.
export function useWorkbenchPlanReview(
  { workspaceRevision, language, mode, llmBaseUrl, llmApiKey, llmModel, prompt, onRequestPlan }: PlanRequest,
  copy: { notConfigured: string; promptPlaceholder: string },
) {
  const [review, setReview] = useState<Review>({ status: "idle" });
  const request = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    setReview({ status: "idle" });
  }, [llmBaseUrl, llmApiKey, llmModel, mode, prompt]);

  useLayoutEffect(() => {
    setReview(prev => "revision" in prev && prev.revision !== workspaceRevision ? { status: "expired" } : prev);
  }, [workspaceRevision]);

  useLayoutEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, [llmBaseUrl, llmApiKey, llmModel, mode, prompt, workspaceRevision]);

  async function requestPlan() {
    if (request.current) return;
    if (!llmBaseUrl.trim() || !llmModel.trim()) {
      setReview({ status: "failed", message: copy.notConfigured });
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setReview({ status: "pending", revision: workspaceRevision });
    try {
      const plan = await onRequestPlan(prompt.trim() || copy.promptPlaceholder, controller.signal);
      if (request.current !== controller) return;
      setReview({ status: "ready", revision: workspaceRevision, plan, approved: false });
    } catch (error) {
      if (request.current === controller) setReview({ status: "failed", message: modelConnectionError(error, language) });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const ready = review.status === "ready" && review.revision === workspaceRevision ? review : null;
  return {
    requestPlan,
    cancelRequest() {
      if (!request.current) return;
      request.current.abort();
      request.current = null;
      setReview({ status: "failed", message: modelConnectionError(new AssistantConnectionError("cancelled"), language) });
    },
    plan: ready?.plan ?? null,
    pending: review.status === "pending",
    approvedExecution: ready?.approved ?? false,
    setApprovedExecution(approved: boolean) {
      setReview(current => ready && current === ready ? { ...ready, approved } : current);
    },
    error: review.status === "expired" ? modelConnectionCopy(language).expired
      : review.status === "failed" ? review.message : null,
  };
}
