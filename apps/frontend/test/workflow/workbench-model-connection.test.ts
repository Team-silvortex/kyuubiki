import test from "node:test";
import assert from "node:assert/strict";
import { requestBeamProposal } from "../../src/lib/assistant/beam-proposal.ts";
import { setAssistantEndpointTrusted } from "../../src/lib/assistant/model-connection.ts";
import { validateAssistantEndpoint, listAssistantModels, requestAssistantJson, AssistantConnectionError, sameAssistantEndpoint, filterAssistantModels } from "@/lib/assistant/model-connection";

test("model picker searches all results while bounding rendered choices", () => {
  const models = Array.from({ length:5000 }, (_, i) => `research-model-${i}`);
  assert.equal(filterAssistantModels(models, "").items.length, 40);
  assert.equal(filterAssistantModels(models, "").matched, 5000);
  assert.deepEqual(filterAssistantModels(models, " RESEARCH 4999 ").items, ["research-model-4999"]);
  assert.deepEqual(filterAssistantModels(models, "not-present"), { items:[], matched:0 });
  assert.equal(models.length, 5000);
});

test("model URLs accept base and full chat paths but reject embedded credentials and ambiguous URLs", () => {
  for (const value of ["https://model.example/v1/", " https://model.example/v1/chat/completions/ ", "https://model.example/v1/models"]) {
    assert.equal(validateAssistantEndpoint(value).normalized, "https://model.example/v1");
  }
  for (const value of ["https://user:secret@model.example/v1", "https://model.example/v1?key=secret", "https://model.example/v1#key", "http://model.example/v1", "file:///private/key"]) {
    assert.equal(validateAssistantEndpoint(value).ok, false);
  }
  assert.equal(validateAssistantEndpoint("http://[::1]:1234/v1").ok, true);
  assert.equal(sameAssistantEndpoint("https://model.example/v1", "https://model.example/v1/chat/completions"), true);
  assert.equal(sameAssistantEndpoint("https://model.example/v1", "https://other.example/v1"), false);
});

test("model discovery is explicit, bounded and does not send a study or Agent token", async () => {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; options?: RequestInit }> = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return Response.json({ data: [{ id:"z-model" }, { id:"a-model" }, { id:"z-model" }] });
  };
  try {
    const input = { baseUrl:"https://model.example/v1/chat/completions", apiKey:"model-secret", trustedOrigins:new Set(["https://model.example"]) };
    assert.deepEqual(await listAssistantModels(input), ["a-model", "z-model"]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://model.example/v1/models");
    assert.equal(calls[0].options?.method, "GET");
    assert.equal(calls[0].options?.body, undefined);
    assert.equal(calls[0].options?.redirect, "error");
    assert.equal(calls[0].options?.credentials, "omit");
    assert.deepEqual(calls[0].options?.headers, { Accept:"application/json", Authorization:"Bearer model-secret" });
    await assert.rejects(listAssistantModels({ ...input, trustedOrigins:new Set() }), (error: unknown) => error instanceof AssistantConnectionError && error.code === "trust_required");
    assert.equal(calls.length, 1);
  } finally { globalThis.fetch = original; }
});

test("model connection errors never echo vendor response bodies or API keys", async () => {
  const original = globalThis.fetch;
  try {
    for (const status of [401, 403, 404, 429, 500]) {
      globalThis.fetch = async () => new Response("Authorization Bearer secret-user-key", { status });
      await assert.rejects(listAssistantModels({ baseUrl:"http://localhost:1234/v1", apiKey:"secret-user-key" }), (error: unknown) => {
        assert.ok(error instanceof AssistantConnectionError);
        assert.equal(error.status, status);
        assert.ok(!error.message.includes("secret-user-key"));
        return true;
      });
    }
    globalThis.fetch = async () => new Response("x".repeat(1024 * 1024 + 1));
    await assert.rejects(listAssistantModels({ baseUrl:"http://localhost:1234/v1" }), (error: unknown) => error instanceof AssistantConnectionError && error.code === "response_too_large");
  } finally { globalThis.fetch = original; }
});

test("model calls have a deadline, support cancellation, and never retry", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    return new Promise((_resolve, reject) => options?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once:true }));
  };
  try {
    await assert.rejects(requestAssistantJson({ baseUrl:"http://localhost:1234/v1", timeoutMs:10 }, "models"), (error: unknown) => error instanceof AssistantConnectionError && error.code === "timeout");
    const controller = new AbortController(); controller.abort();
    await assert.rejects(listAssistantModels({ baseUrl:"http://localhost:1234/v1", signal:controller.signal }), (error: unknown) => error instanceof AssistantConnectionError && error.code === "cancelled");
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test("the trial requests extra time only from a capable gateway; other calls keep the v1 shape", async () => {
  const original = globalThis.fetch;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: {}, configurable:true });
  const endpoint = "http://127.0.0.1:1234/v1";
  const input = { baseUrl:endpoint, transport:"native" as const };
  let cap: unknown;
  const sent: Record<string,unknown>[] = [];
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/assistant/capabilities") {
        return Response.json({schema_version:"kyuubiki.model-gateway/v1", max_plan_timeout_ms:cap});
      }
      assert.equal(url,"/api/assistant/request");
      const envelope = JSON.parse(String(options?.body));
      sent.push(envelope);
      assert.equal(envelope.payload.plan_timeout_ms,undefined);
      return Response.json({choices:[{finish_reason:"stop", message:{content:"{}"}}]});
    };
    for (const value of [undefined, "180000", 60000, 90000, 180000, 999999]) {
      cap = value;
      await requestBeamProposal(endpoint, "test", "", new AbortController().signal);
    }
    await requestAssistantJson(input,"plan",{model:"test",messages:[]});
    assert.deepEqual(sent.map(body => body.plan_timeout_ms), [undefined, undefined, undefined, 90000, 180000, 180000, undefined]);
    await assert.rejects(requestAssistantJson({...input, timeoutMs:180001},"plan"),/timeout/);
    await assert.rejects(requestAssistantJson({...input, timeoutMs:180000},"models"),/timeout/);
    assert.equal(sent.length,7);
  } finally {
    globalThis.fetch = original;
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("beam proposals keep local validation even without a provider JSON mode", async t => {
  const base = "https://api.anthropic.com/v1";
  const other = "https://planner.invalid/v1";
  const sent: [string, unknown][] = [];
  let message: Record<string, unknown> = { content: "{}" };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    sent.push([String(url), JSON.parse(String(init.body)).response_format]);
    return Response.json({ choices: [{ finish_reason: "stop", message }] });
  });
  const run = (url: string) => requestBeamProposal(url, "same", "", new AbortController().signal);
  for (const url of [base, other]) {
    setAssistantEndpointTrusted(url, true);
    t.after(() => setAssistantEndpointTrusted(url, false));
  }
  await run(base + "/chat/completions/");
  await run(other);
  assert.deepEqual(sent, [
    [base + "/chat/completions", undefined],
    [other + "/chat/completions", { type: "json_object" }],
  ]);
  for (const bad of [
    { content: "no JSON" }, { content: "{}", refusal: "no" },
    { content: "{}", role: "user" }, { content: "{}", tool_calls: [{}] },
    { content: "{}", function_call: {} },
  ]) {
    message = bad;
    const before: number = sent.length;
    await assert.rejects(run(base), /invalid_response/);
    assert.equal(sent.length, before + 1);
  }
});

test("a revoked model endpoint or truncated response cannot hand a suggestion to the solver", async () => {
  const original = globalThis.fetch;
  const base = "https://planner.invalid/v1";
  let status = 200;
  let finish = "stop";
  let count = 0;
  const run = () => requestBeamProposal(base, "test", "", new AbortController().signal);
  try {
    globalThis.fetch = async () => {
      if (++count === 1) setAssistantEndpointTrusted(base,false);
      return Response.json({choices:[{finish_reason:finish,message:{content:"{}"}}]},{status});
    };
    setAssistantEndpointTrusted(base,true);
    await assert.rejects(run(), /trust_required/);
    setAssistantEndpointTrusted(base,true);
    finish = "length";
    await assert.rejects(run(), /invalid_response/);
    status = 504;
    await assert.rejects(run(), /timeout/);
    assert.equal(count,3);
  } finally {
    setAssistantEndpointTrusted(base,false);
    globalThis.fetch = original;
  }
});

test("re-authorising the same origin cannot revive a pending trial or approve a delayed send", async () => {
  const base = "https://planner.invalid/v1";
  const original = globalThis.fetch;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
  let phase = "capabilities", dispatched = 0;
  const run = () => requestBeamProposal(base, "test", "", new AbortController().signal);
  try {
    globalThis.fetch = async url => {
      const discovery = url === "/api/assistant/capabilities";
      if (!discovery) dispatched++;
      if (phase === (discovery ? "capabilities" : "response")) {
        setAssistantEndpointTrusted(base, false);
        setAssistantEndpointTrusted(base, true);
      }
      if (discovery) return Response.json({schema_version:"kyuubiki.model-gateway/v1"});
      return Response.json({choices:[{finish_reason:"stop", message:{content:"{}"}}]});
    };
    setAssistantEndpointTrusted(base, true);
    await assert.rejects(run(), /trust_required/);
    assert.equal(dispatched, 0);
    phase = "response";
    await assert.rejects(run(), /trust_required/);
    assert.equal(dispatched, 1);
    phase = "unchanged";
    assert.deepEqual(await run(), {});
    assert.equal(dispatched, 2);
  } finally {
    setAssistantEndpointTrusted(base, false);
    globalThis.fetch = original;
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
