"use client";

import { requestAssistantJson, AssistantConnectionError } from "./model-connection";
import type { AssistantPlanProvider } from "./workbench-plan";

function extractJsonBlock(value: string): string {
  const fenced = value.match(/```json\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }

  const firstBrace = value.indexOf("{");
  const lastBrace = value.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return value.slice(firstBrace, lastBrace + 1);
  }

  return value.trim();
}

export const requestChatCompletionPlan: AssistantPlanProvider = async (input, actions) => {
  const payload = await requestAssistantJson(input, "plan", {
    model: input.model,
    messages: [
      {
        role: "system",
        content:
          "You are the Kyuubiki frontend assistant. Return strict JSON with keys summary, rationale, suggested_actions. suggested_actions must be an array of objects with action, payload, reason. Only suggest actions from the provided action catalog. Keep it concise and operational.",
      },
      {
        role: "user",
        content: JSON.stringify(
          {
            prompt: input.prompt,
            snapshot: input.snapshot,
            local_hints: input.localHints,
            action_catalog: actions,
          },
          null,
          2,
        ),
      },
    ],
  }) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content) throw new AssistantConnectionError("invalid_response");
  try {
    return JSON.parse(extractJsonBlock(content));
  } catch {
    throw new AssistantConnectionError("invalid_response");
  }
};
