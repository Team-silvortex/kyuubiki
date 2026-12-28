export type AssistantRuntimeCopy = Record<
  "services" | "configuration" | "raw" | "unavailable" | "pending" | "running" |
  "stopped" | "blocked" | "starting" | "disabled" | "unknown", string
>;
export function assistantRuntimeCopy(language: string): AssistantRuntimeCopy;
