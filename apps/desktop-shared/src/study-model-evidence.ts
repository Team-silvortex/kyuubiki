const failureCodes = [
  "credential", "key_format", "transport", "timeout", "http", "api_error", "envelope", "interrupted",
  "response_size", "empty", "incomplete", "refused", "proposal_json", "proposal_size",
  "proposal_shape", "dimensions", "clearance", "duplicate", "bands", "decision",
] as const;

export type StudyModelFailure = {
  code: typeof failureCodes[number];
  protocol: "chat" | "responses" | "ollama";
  status?: number;
  providerCode?: NonNullable<ReturnType<typeof studyProviderCode>>;
};

// Only explicit classifications consistent with the HTTP status can leave
// the adapter. A generic 404 is not evidence of a missing model or route.
export function studyProviderCode(status: number | undefined, value: unknown) {
  if (status === 404 && (value === "model_not_found" || value === "route_not_found" ||
      value === "endpoint_not_found")) return value;
  if (status === 429 && (value === "insufficient_quota" || value === "rate_limit_exceeded")) return value;
}

// Accept only conventional request IDs, never arbitrary response headers.
export function studyRequestId(value: unknown) {
  if (typeof value !== "string" || value.length > 70) return;
  if (/^(?:req[_-][a-f0-9]{16,64}|(?:req[_-])?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(value)) {
    return value;
  }
}

// Neither a provider's prose nor the connection config belongs in the study
// record. Reconstruct from scalars at each boundary, including Lese readback.
export function readStudyFailure(value: unknown): StudyModelFailure | undefined {
  if (!value || typeof value !== "object") return;
  const { code, protocol, status } = value as StudyModelFailure;
  if (!failureCodes.includes(code) || !["chat", "responses", "ollama"].includes(protocol)) return;
  if (status !== undefined && (!Number.isInteger(status) || status < 200 || status > 599)) return;
  if ((code === "http") !== (status !== undefined && status >= 300)) return;
  if ((code === "transport" || code === "key_format" || code === "credential") && status !== undefined) return;
  const providerCode = studyProviderCode(status, (value as StudyModelFailure).providerCode);
  return status === undefined ? { code, protocol } : { code, protocol, status, ...(providerCode && { providerCode }) };
}
