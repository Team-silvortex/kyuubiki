import test from "node:test";
import assert from "node:assert/strict";
import { requestChatCompletionPlan } from "@/lib/assistant/openai-compatible";
import { requestWorkbenchAssistantPlan } from "@/lib/assistant/workbench-plan";
import { AssistantConnectionError } from "@/lib/assistant/model-connection";

test("assistant plans use the normalized endpoint without forcing optional provider features", async () => {
  const original = globalThis.fetch;
  const input = { baseUrl:"http://localhost:1234/v1/chat/completions", apiKey:"model-secret", model:"custom-model", prompt:"help", snapshot:{} as never, localHints:[] };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, "custom-model");
    assert.equal(body.response_format, undefined);
    assert.equal(body.temperature, undefined);
    assert.ok(!String(options?.body).includes(input.apiKey));
    return Response.json({ choices:[{ message:{ content:JSON.stringify({ summary:"ready", rationale:"review first", suggested_actions:[] }) } }] });
  };
  try {
    assert.equal((await requestWorkbenchAssistantPlan(input, requestChatCompletionPlan)).summary, "ready");
    for (const content of ["not JSON", "null", '{"summary":"x","rationale":"y","suggested_actions":[null]}', '{"summary":"x","rationale":"y","suggested_actions":[{"action":"unknown","reason":"x"}]}']) {
      globalThis.fetch = async () => Response.json({ choices:[{ message:{ content } }] });
      await assert.rejects(requestWorkbenchAssistantPlan(input, requestChatCompletionPlan), (error: unknown) => error instanceof AssistantConnectionError && error.code === "invalid_response");
    }
  } finally { globalThis.fetch = original; }
});

const request = { baseUrl: "http://localhost:1234/v1", model: "test", prompt: "run", snapshot: {} as never, localHints: [] };
const step = { action: "job/run", reason: "Solve the beam" };
const proposal = (actions: unknown[]) => ({ summary: "Beam", rationale: "Compare results", suggested_actions: actions });

test("adapter-independent review admits catalog actions without accepting extra control flags", async () => {
  const plan = await requestWorkbenchAssistantPlan(request, async (_, catalog) => {
    assert.ok(catalog.some(entry => entry.id === step.action));
    return { ...proposal([{ ...step, execute: true }]), approved: true };
  });
  assert.deepEqual(plan, proposal([{ ...step, payload: {} }]));
  for (const actions of [
    [{ ...step, action: "missing/action" }], [{ ...step, payload: [] }],
    [{ ...step, reason: "x".repeat(8001) }], Array(33).fill(step), [null],
  ]) {
    await assert.rejects(requestWorkbenchAssistantPlan(request, async () => proposal(actions)),
      (error: unknown) => error instanceof AssistantConnectionError && error.code === "invalid_response");
  }
});

test("a revoked request never starts another provider call or delivers a late proposal", async () => {
  const controller = new AbortController();
  const input = { ...request, signal: controller.signal };
  let calls = 0;
  const provider = async () => {
    calls++;
    controller.abort();
    return proposal([step]);
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(requestWorkbenchAssistantPlan(input, provider),
      (error: unknown) => error instanceof AssistantConnectionError && error.code === "cancelled");
  }
  assert.equal(calls, 1);
});
