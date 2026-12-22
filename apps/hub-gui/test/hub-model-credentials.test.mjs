import test from "node:test";
import assert from "node:assert/strict";
import { credentialBinding, savedModelTransport } from "../ui/hub-model-credentials.js";
import { requestModelContent } from "../ui/hub-model-protocol.js";
import { readStudyFailure } from "../ui/shared/study-model-evidence.js";
import { studyFailureText } from "../ui/shared/beam-study-diagnostics.js";

const target = "https://example.test/team/v1";
const settings = {
  baseUrl: target, protocol: "chat", model: "test", savedRevision: "1".repeat(32),
  messages: [{role:"user",content:"Compare designs"}],
};

function native(t, invoke) {
  const fetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => { attempts++; throw Error("unexpected web request"); };
  t.after(() => {
    globalThis.fetch = fetch;
    assert.equal(attempts, 0);
  });
  return { ...settings, completeSaved: savedModelTransport(invoke) };
}

test("saved bindings use the exact canonical endpoint, not just the origin", () => {
  const binding = credentialBinding("chat", target);
  assert.deepEqual(binding, {protocol:"chat", endpoint:target + "/chat/completions"});
  assert.deepEqual(binding, credentialBinding("chat", target + "/chat/completions/"));
  assert.notDeepEqual(binding, credentialBinding("chat", target + "x"));
  assert.notDeepEqual(binding, credentialBinding("responses", target));
  assert.equal(credentialBinding("responses", binding.endpoint), undefined);
  for (const url of ["http://localhost", "file:///tmp/no", target + "#", target + "?a=b", "https://user@example.test/v1"])
    assert.equal(credentialBinding("chat", url), undefined);
});

test("native request is endpoint-bound, carries a revision not bearer, and uses normal receipts", async t => {
  const calls = [], trace = [];
  const args = native(t, async (command, payload) => {
    calls.push({command,payload});
    return { status:200, requestId:"req_0123456789abcdef",
      body:{choices:[{message:{content:"{}"}}],usage:{prompt_tokens:3,completion_tokens:2}} };
  });
  const content = await requestModelContent({...args,
    onResponse:(...data) => trace.push(data), onUsage:data => trace.push(data) });
  assert.equal(content,"{}");
  assert.equal(calls.length,1);
  assert.equal(calls[0].command,"model_completion");
  const { body, ...rest } = calls[0].payload;
  assert.deepEqual(rest, { binding:credentialBinding(args.protocol,target),revision:args.savedRevision });
  assert.deepEqual(JSON.parse(body),{ model:args.model, messages:args.messages, response_format:{type:"json_object"} });
  assert.deepEqual(trace, [[200,"req_0123456789abcdef"],{input:3,output:2}]);
  for (const override of [{ completeSaved:undefined }, { apiKey:"session" }, { baseUrl:"http://localhost" }])
    await assert.rejects(requestModelContent({...args,...override}),{code:"credential"});
  assert.equal(calls.length,1);
});

test("saved-key failures never fall back, echo native errors or alias an HTTP rejection", async t => {
  let failure;
  const args = native(t, async () => {
    if (failure) throw failure;
    return {status:404,body:{error:{code:"model_not_found"}}};
  });
  for (failure of ["credential_changed","credential_unavailable","credential_invalid"]) {
    await assert.rejects(requestModelContent(args),{code:"credential"});
    const issue = readStudyFailure({protocol:"chat",code:"credential"});
    assert.equal(studyFailureText(issue,"zh").field, "key");
    assert.equal(readStudyFailure({...issue,status:401}),undefined);
  }
  failure = Error("never include this message");
  await assert.rejects(requestModelContent(args),e => e.code === "transport" && !e.message.includes("never"));
  failure = null;
  await assert.rejects(requestModelContent(args),{code:"http",providerCode:"model_not_found"});
});

test("withdrawn approval ignores delayed native results without retry", async t => {
  let release, calls = 0;
  const args = native(t, () => new Promise(resolve => { calls++; release = resolve; }));
  const stop = new AbortController();
  const result = requestModelContent({...args, signal:stop.signal, onResponse:() => assert.fail()});
  stop.abort();
  await assert.rejects(result, {code:"interrupted"});
  release({status:200,body:{choices:[{message:{content:"{}"}}]}});
  await assert.rejects(requestModelContent({...args, signal:stop.signal}), {code:"interrupted"});
  assert.equal(calls,1);
});
