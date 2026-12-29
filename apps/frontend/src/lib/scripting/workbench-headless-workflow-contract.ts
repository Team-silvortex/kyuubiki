import type { HeadlessActionRisk, HeadlessActionGuidanceNote, HeadlessLocalizedText } from "../api/headless-handoff-types";
import type { WorkbenchScriptMacroStep } from "./workbench-script-runtime-types";

export type { HeadlessActionGuidanceNote, HeadlessLocalizedText };

export type PayloadObject = Record<string, unknown>;

export function readWorkflowStep(value: unknown): WorkbenchScriptMacroStep | "action" | "payload" {
  const row = value as { action?: unknown; payload?: unknown } | null;
  if (typeof row?.action !== "string" || !row.action.trim()) return "action";
  if (row.payload === undefined) return { action: row.action };
  if (!row.payload || typeof row.payload !== "object" || Array.isArray(row.payload)) return "payload";
  return { action: row.action, payload: row.payload as PayloadObject };
}

// A bridge is one document. Filtering broken rows would change positional references.
export function inspectFrontendBridge(payload?: PayloadObject | null):
  | { steps: WorkbenchScriptMacroStep[] }
  | { field: "steps" | "step_count" }
  | { field: "action" | "payload"; position: number } {
  const rows = payload?.steps;
  if (!Array.isArray(rows) || rows.length === 0) return { field: "steps" };
  if (payload?.step_count !== undefined && payload.step_count !== rows.length) return { field: "step_count" };
  const steps: WorkbenchScriptMacroStep[] = [];
  for (const [index, value] of rows.entries()) {
    const step = readWorkflowStep(value);
    if (typeof step === "string") return { field: step, position: index + 1 };
    steps.push(step);
  }
  return { steps };
}

export type DraftStep = {
  id: string;
  action: string;
  payloadText: string;
};

export type HeadlessReferenceToken = {
  label: string;
  outputKey: string;
  template: string;
};

export type HeadlessInputPort = {
  key: string;
  bindable?: boolean;
  label: string;
  required?: boolean;
};

export type HeadlessOutputPort = {
  key: string;
  label: string;
};

export type HeadlessActionContract = {
  id: string;
  risk: HeadlessActionRisk;
  summary: HeadlessLocalizedText;
  payloadExample: PayloadObject;
  inputSchema: HeadlessInputPort[];
  outputSchema: HeadlessOutputPort[];
  guidanceNotes?: HeadlessActionGuidanceNote[];
};

export type HeadlessWorkflowTemplate = {
  id: string;
  title: HeadlessLocalizedText;
  description: HeadlessLocalizedText;
  steps: Array<{ action: string; payload: PayloadObject }>;
};

export function formatPayload(payload: PayloadObject) {
  return JSON.stringify(payload, null, 2);
}

export function parsePayloadText(payloadText: string): PayloadObject | null {
  try {
    const parsed = JSON.parse(payloadText) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as PayloadObject) : null;
  } catch {
    return null;
  }
}

export function updatePayloadField(payload: PayloadObject | null, key: string, value: unknown) {
  const next = { ...(payload ?? {}) };
  if (value === "" || value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }
  return next;
}

export function localizeHeadlessText(language: string, value: HeadlessLocalizedText) {
  return value[language] ?? value.en ?? "";
}
