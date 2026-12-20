import {
  AssistantConnectionError, assistantGateway, assistantOriginGrant, assistantTrustedOrigins,
  requestAssistantJson, validateAssistantEndpoint,
} from "./model-connection.ts";

// Fixed synthetic input only. The SDK compatibility test compares the actual message.
export const beamPilotBrief = [
  "Plan a small independent check for an ideal 200 mm end-loaded Euler-Bernoulli cantilever. SI density, no self-weight.",
  "Material A: E=69 GPa, density 2700 kg/m^3, E +/-3%; B: E=200 GPa, density 7800 kg/m^3, E +/-5%.",
  "Downward tip loads 1,2,3 N each +/-10%.",
  "Uniform solid rectangle: nominal width b=12000..24000 and bending thickness h=3000..5000, in whole micrometres, each with independent +/-25 micrometre tolerance.",
  "Require |tip|<=1 mm and |bending stress|<=15 MPa even at simultaneous adverse bounds.",
  "Minimize upper mass.",
  "Select one boundary candidate per material for the nominal dimensions domain; also propose one candidate where all realized dimensions must remain inside those limits and one deliberately lighter control likely to fail. I=bh^3/12, W=bh^2/6.",
  "All four points must be distinct.",
  "Return only this strict JSON shape, with integer micrometres, no prose: {\"a\":{\"width_um\":0,\"thickness_um\":0},\"b\":{\"width_um\":0,\"thickness_um\":0},\"inside\":{\"width_um\":0,\"thickness_um\":0},\"control\":{\"width_um\":0,\"thickness_um\":0}}.",
  "The host will simulate BOTH materials at all proposed dimensions, not trust any predictions.",
].join(" ");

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
