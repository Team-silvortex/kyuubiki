import { requestJson } from "./core.ts";
import type { JobEnvelope } from "./fem-shared.ts";
import { studyBinding, type StudyKind } from "./study-types.ts";

// The caller owns backend selection and request context. Input normalization
// belongs to the model adapter, not the HTTP transport.
export function submitStudy<TResult>(request: typeof requestJson, kind: StudyKind, input: object) {
  return request<JobEnvelope<TResult>>(studyBinding(kind).path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function studySubmitter<Input extends object, Result>(kind: StudyKind) {
  return (input: Input) => submitStudy<Result>(requestJson, kind, input);
}
