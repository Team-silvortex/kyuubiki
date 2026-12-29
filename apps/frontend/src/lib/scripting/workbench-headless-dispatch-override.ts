import type {
  HeadlessDispatchOverrideDocument, HeadlessDispatchOverrideReference, HeadlessHandoffSnapshot,
} from "../api/headless-handoff-types";

export type { HeadlessDispatchOverrideDocument, HeadlessDispatchOverrideReference };

export function buildHeadlessDispatchOverrideDocument(input: {
  localOverrides: Record<string, string>;
  snapshot: HeadlessHandoffSnapshot;
}) {
  const overrides = input.snapshot.envelope.dispatch_plan.steps.flatMap((step) => {
    const stepKey = `${step.index}:${step.action}`;
    const selectedAgentId = input.localOverrides[stepKey];
    if (!selectedAgentId || selectedAgentId === step.chosen_agent_id) return [];
    return [
      {
        step_key: stepKey,
        index: step.index,
        action: step.action,
        original_agent_id: step.chosen_agent_id,
        selected_agent_id: selectedAgentId,
        reason: "local_preferred_candidate" as const,
      },
    ];
  });

  return {
    schema_version: "kyuubiki.headless-dispatch-override/v1",
    generated_at: new Date().toISOString(),
    handoff_id: input.snapshot.handoff_id,
    workflow_id: input.snapshot.workflow_id,
    overrides,
  } satisfies HeadlessDispatchOverrideDocument;
}

export function asHeadlessDispatchOverrideDocument(
  value: unknown, snapshot: HeadlessHandoffSnapshot,
): HeadlessDispatchOverrideDocument | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.schema_version !== "kyuubiki.headless-dispatch-override/v1") return null;
  if (candidate.handoff_id !== snapshot.handoff_id || candidate.workflow_id !== snapshot.workflow_id ||
      typeof candidate.generated_at !== "string" || !Array.isArray(candidate.overrides)) return null;
  // A step key is local to one plan. Reject the whole draft if a step was
  // reassigned, is duplicated or no longer offers the selected candidate.
  const steps = new Map(snapshot.envelope.dispatch_plan.steps.map(step => [`${step.index}:${step.action}`, step]));
  for (const entry of candidate.overrides) {
    if (!entry || typeof entry !== "object" || entry.reason !== "local_preferred_candidate") return null;
    const step = steps.get(entry.step_key);
    if (!step || step.index !== entry.index || step.action !== entry.action ||
        step.chosen_agent_id !== entry.original_agent_id ||
        !step.candidates.some(agent => agent.agent_id === entry.selected_agent_id)) return null;
    steps.delete(entry.step_key);
  }
  return candidate as HeadlessDispatchOverrideDocument;
}

export function toLocalDispatchOverrides(document: HeadlessDispatchOverrideDocument) {
  return Object.fromEntries(document.overrides.map((entry) => [entry.step_key, entry.selected_agent_id]));
}

export function buildHeadlessDispatchOverrideReference(document: HeadlessDispatchOverrideDocument) {
  return {
    schema_version: "kyuubiki.headless-dispatch-override-ref/v1",
    handoff_id: document.handoff_id,
    workflow_id: document.workflow_id,
    override_count: document.overrides.length,
  } satisfies HeadlessDispatchOverrideReference;
}
