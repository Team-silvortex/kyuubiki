import { beamDecision, beamMissionMessages, BeamPlanError, BeamProposalError, beamProposalSchema,
  beamReviewCard, beamReviewDecision, checkedFeedback, guidedBeamMessages, guidedBeamDecision,
  validRounds } from "./shared/beam-mission.js";
import { readStudyFailure } from "./shared/study-model-evidence.js";
import { ModelRequestError, requestModelContent } from "./hub-model-protocol.js";

// The model never supplies a destination, native command, task budget or credentials.
// The Workbench can supply numeric observations, not arbitrary messages for the provider.
export function createBeamAdvisor({ connection, goal, rounds, isCurrent, signal, request = requestModelContent,
  record, timeoutMs = 115_000, editor = false, forceN, stratified = false, compactReview = false }) {
  const history = [];
  const used = [];
  let issued = 0;
  let active = false;
  let ended = false;
  const valid = () => !signal.aborted && isCurrent();
  return async ({ round, feedback }) => {
    if (!validRounds(rounds) || active || ended || !valid() || round !== issued + 1 || round > rounds ||
        (compactReview && (editor || rounds < 2)) ||
        (editor ? rounds !== 1 : round === 1 && feedback !== undefined)) throw Error("beam_mission:scope");
    if (round > 1) history.push(checkedFeedback(feedback));
    const card = compactReview && round > 1 ? beamReviewCard(goal, rounds, history, used) : undefined;
    const messages = editor ? guidedBeamMessages(feedback, forceN) :
      card?.messages ?? beamMissionMessages(goal, rounds, history, stratified);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    active = true;
    issued++;
    let tokens, status, requestId;
    const at = performance.now();
    try {
      const responseSchema = editor ? {
        type: "object", properties: { depth_mm: { type: "number" } },
        required: ["depth_mm"], additionalProperties: false,
      } : connection.protocol === "ollama" ? card?.schema ?? beamProposalSchema(round > 1, stratified) : undefined;
      const content = await request({ ...connection, messages, responseSchema, signal: controller.signal,
        onResponse: (value, id) => { status = value; requestId = id; }, onUsage: value => { tokens = value; } });
      if (!valid() || controller.signal.aborted) throw Error("beam_mission:stale");
      if (card) {
        const answer = beamReviewDecision(content, card.offers);
        if (answer.probe === "finish") ended = true;
        else used.push(answer.probe);
        return answer;
      }
      const answer = editor ? guidedBeamDecision(content, feedback, forceN) : beamDecision(content, round > 1, stratified);
      if (answer.finish === true) ended = true;
      return answer;
    } catch (error) {
      ended = true;
      if (!valid()) throw Error("beam_mission:stale");
      const code = status >= 300 ? "http" : controller.signal.aborted ? "timeout" :
        error instanceof ModelRequestError || error instanceof BeamProposalError ? error.code : "decision";
      throw new BeamPlanError(readStudyFailure({ code, protocol: connection.protocol, status,
        providerCode: error instanceof ModelRequestError ? error.providerCode : undefined }));
    } finally {
      active = false;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      record?.({ round, ms: Math.round(performance.now() - at), tokens, status, requestId });
    }
  };
}
