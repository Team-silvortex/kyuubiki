import {
  AssistantConnectionError, assistantGateway, assistantOriginGrant, assistantTrustedOrigins,
  requestAssistantJson, validateAssistantEndpoint,
} from "./model-connection.ts";

import { beamPilotBrief } from "../../../../desktop-shared/src/beam-mission.ts";
export { beamPilotBrief };

export async function requestBeamProposal(baseUrl: string, model: string, apiKey: string, signal: AbortSignal) {
  if (!model.trim() || model.length > 256 || /[\u0000-\u001f\u007f]/u.test(model)) {
    throw new AssistantConnectionError("credentials");
  }
  const endpoint = validateAssistantEndpoint(baseUrl);
  if (!endpoint.ok || !endpoint.origin) throw new AssistantConnectionError("endpoint");
  const origin = endpoint.origin;
  const grant = assistantOriginGrant(origin);
  const check = () => {
    if (signal.aborted) throw new AssistantConnectionError("cancelled");
    if (endpoint.requiresTrust && (!grant || grant !== assistantOriginGrant(origin))) {
      throw new AssistantConnectionError("trust_required");
    }
  };
  check();
  const { transport, maxPlanMs } = await assistantGateway();
  check();
  const response = await requestAssistantJson({
    baseUrl, apiKey, signal, transport, timeoutMs: maxPlanMs, trustedOrigins: assistantTrustedOrigins(),
  }, "plan", {
    model, messages: [{ role: "user", content: beamPilotBrief }], response_format: { type: "json_object" },
  }) as { choices?: { message?: { content?: unknown }; finish_reason?: string }[] };
  check();
  const answer = response?.choices?.[0];
  const text = answer?.message?.content;
  if (!Array.isArray(response?.choices) || response.choices.length !== 1 ||
      (answer?.finish_reason !== undefined && answer.finish_reason !== "stop") ||
      typeof text !== "string" || text.length > 4096) throw new AssistantConnectionError("invalid_response");
  try { return JSON.parse(text) as unknown; }
  catch { throw new AssistantConnectionError("invalid_response"); }
}
