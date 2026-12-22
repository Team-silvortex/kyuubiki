import type { WorkbenchGovernanceConfig, WorkbenchGovernanceRuntimeDiagnostics } from "./runtime-types";

// The wire contract is shared by the HTTP client and the workflow compiler.
// It must not depend on the editor, its scripting engine or live dispatch services.
export type HeadlessActionRisk = "normal" | "sensitive" | "destructive";
export type HeadlessLocalizedText = Record<string, string>;

export type HeadlessActionGuidanceNote = {
  label: HeadlessLocalizedText;
  value: HeadlessLocalizedText;
};

export type HeadlessExecutionBinding = {
  kind: "step_result";
  step: number;
  output: string;
};

export type HeadlessExecutionValue =
  | { kind: "literal"; value: unknown }
  | { kind: "binding"; source: HeadlessExecutionBinding }
  | { kind: "object"; fields: Record<string, HeadlessExecutionValue> }
  | { kind: "array"; items: HeadlessExecutionValue[] };

export type HeadlessWorkflowExecutionBatch = {
  schema_version: "kyuubiki.headless-execution-batch/v1";
  exported_at: string;
  language: string;
  workflow_id: string;
  steps: Array<{
    index: number;
    action: string;
    risk: HeadlessActionRisk;
    payload: HeadlessExecutionValue;
    guidanceNotes: HeadlessActionGuidanceNote[];
  }>;
  warnings: string[];
};

export type DispatchLane = "orchestrator_service" | "direct_mesh_solver" | "frontend_bridge";

export type DispatchCapability = "service_api" | "solver_rpc" | "stable_builtin_ui";

export type HeadlessAgentDispatchCandidate = {
  agent_id: string;
  endpoint: string;
  cluster_id: string | null;
  runtime_mode: string;
  score: number;
  score_breakdown: {
    health: number;
    headless_bonus: number;
    runtime_match_bonus: number;
    total: number;
  };
};

export type HeadlessAgentDispatchPlan = {
  schema_version: "kyuubiki.headless-agent-dispatch/v1";
  generated_at: string;
  workflow_id: string;
  warnings: string[];
  steps: Array<{
    index: number;
    action: string;
    lane: DispatchLane;
    required_capabilities: DispatchCapability[];
    chosen_agent_id: string | null;
    candidates: HeadlessAgentDispatchCandidate[];
    note: string;
    winner_reason_summary: string;
  }>;
};

export type HeadlessDispatchOverrideDocument = {
  schema_version: "kyuubiki.headless-dispatch-override/v1";
  generated_at: string;
  handoff_id: string;
  workflow_id: string;
  overrides: Array<{
    step_key: string;
    index: number;
    action: string;
    original_agent_id: string | null;
    selected_agent_id: string;
    reason: "local_preferred_candidate";
  }>;
};

export type HeadlessDispatchOverrideReference = {
  schema_version: "kyuubiki.headless-dispatch-override-ref/v1";
  handoff_id: string;
  workflow_id: string;
  override_count: number;
};

export type HeadlessOrchestraHandoffEnvelope = {
  schema_version: "kyuubiki.headless-orchestra-handoff/v1";
  generated_at: string;
  workflow_id: string;
  execution_batch: HeadlessWorkflowExecutionBatch;
  dispatch_plan: HeadlessAgentDispatchPlan;
  governance: {
    config: WorkbenchGovernanceConfig;
    diagnostics: WorkbenchGovernanceRuntimeDiagnostics;
  };
  runtime_manifest: {
    authority_mode: "single_orchestrator" | "offline_mesh";
    source_of_truth: "central_orchestrator_library";
    agent_library_replication: "forbidden";
    target_clusters: string[];
    target_runtime_modes: string[];
  };
  dispatch_override_ref?: HeadlessDispatchOverrideReference;
  dispatch_overrides?: HeadlessDispatchOverrideDocument["overrides"];
};

export type HeadlessHandoffReceipt = {
  accepted: boolean;
  handoff_id: string;
  workflow_id: string;
  received_at: string;
  authority_mode: string;
  step_count: number;
  chosen_agent_count: number;
  warning_count: number;
  target_clusters: string[];
  has_dispatch_override: boolean;
  dispatch_override_count: number;
  override_acknowledged: boolean;
  override_note: string | null;
  override_step_keys: string[];
  override_summary: string | null;
  stage: string;
  status_message: string;
};

export type HeadlessHandoffHistoryPayload = {
  handoffs: HeadlessHandoffReceipt[];
};

export type HeadlessHandoffSnapshot = HeadlessHandoffReceipt & {
  envelope: HeadlessOrchestraHandoffEnvelope;
};
