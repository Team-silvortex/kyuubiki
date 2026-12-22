import { WORKBENCH_SCRIPT_ACTIONS, type WorkbenchScriptSnapshot } from "@/lib/scripting/workbench-script-runtime";
import { AssistantConnectionError, type AssistantConnection } from "./model-connection";

export type AssistantSuggestedAction = {
  action: string;
  payload?: Record<string, unknown>;
  reason: string;
};

export type AssistantPlan = {
  summary: string;
  rationale: string;
  suggested_actions: AssistantSuggestedAction[];
};

type PlanInput = AssistantConnection & {
  model: string;
  prompt: string;
  snapshot: WorkbenchScriptSnapshot;
  localHints: Array<{ id: string; title: string; summary: string; actionLabel: string }>;
};

const allowed = new Set<string>(WORKBENCH_SCRIPT_ACTIONS.map(entry => entry.id));
const catalog = WORKBENCH_SCRIPT_ACTIONS.map(entry => ({
  id: entry.id, category: entry.category, summary: entry.summary.en, payloadExample: entry.payloadExample ?? {},
}));

// Adapters decode their own envelope. None of them can bypass Workbench's action
// catalog or convert model output into an approved edit.
export type AssistantPlanProvider = (input: PlanInput, actions: Readonly<typeof catalog>) => Promise<unknown>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validText(value: unknown): value is string {
  return typeof value === "string" && value.length <= 8000;
}

export async function requestWorkbenchAssistantPlan(input: PlanInput, provider: AssistantPlanProvider): Promise<AssistantPlan> {
  if (!input.model.trim() || input.model.length > 256) throw new AssistantConnectionError("credentials");
  if (input.signal?.aborted) throw new AssistantConnectionError("cancelled");
  const candidate = await provider(input, catalog);
  if (input.signal?.aborted) throw new AssistantConnectionError("cancelled");
  if (!record(candidate) || !validText(candidate.summary) || !validText(candidate.rationale) ||
      !Array.isArray(candidate.suggested_actions) || candidate.suggested_actions.length > 32) {
    throw new AssistantConnectionError("invalid_response");
  }
  const actions: AssistantSuggestedAction[] = [];
  for (const step of candidate.suggested_actions) {
    if (!record(step) || typeof step.action !== "string" || !allowed.has(step.action) || !validText(step.reason) ||
        (step.payload !== undefined && !record(step.payload))) {
      throw new AssistantConnectionError("invalid_response");
    }
    actions.push({ action: step.action, reason: step.reason, payload: step.payload ?? {} });
  }
  return { summary: candidate.summary, rationale: candidate.rationale, suggested_actions: actions };
}
