import test from "node:test";
import assert from "node:assert/strict";
import { connectionPreference, credentialBinding, savedModelTransport } from "../ui/hub-model-credentials.js";
import { requestModelContent, providers, studyConnection, modelProvider } from "../ui/hub-model-protocol.js";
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

test("Lese and the form resolve every provider and protocol to the same endpoint without a key", () => {
  const validate = () => ({ok:true});
  assert.equal(new Set(providers.map(p => p.id)).size, providers.length);
  for (const provider of providers) {
    const profile = { provider:provider.id, model:provider.models[0] ?? "test" };
    assert.equal(studyConnection(profile, validate).protocol, provider.protocols[0]);
    for (const protocol of provider.protocols) {
      const draft = studyConnection({ ...profile, protocol }, validate);
      assert.deepEqual(draft, { baseUrl:provider.base, protocol, model:profile.model });
      assert.equal(modelProvider(protocol,draft.baseUrl), provider);
      if (draft.baseUrl.startsWith("https:"))
        assert.equal(modelProvider(protocol,credentialBinding(protocol,draft.baseUrl).endpoint), provider);
    }
    for (const extra of [{ token:"never" }, { baseUrl:target }, { protocol:"unknown" },
      { trusted:true }, { model:"sk-synthetic" }, { savedRevision:"untrusted" }])
      assert.throws(() => studyConnection({ ...profile, ...extra }, validate), /Invalid non-secret/);
  }
  const custom = {protocol:"chat", baseUrl:target, model:"custom"};
  assert.deepEqual(studyConnection(custom, validate),custom);
  assert.throws(() => studyConnection({ ...custom, model:"https://another.test" },validate), /Invalid non-secret/);
  assert.throws(() => studyConnection({ ...custom,baseUrl:target + "/responses" },validate));
});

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

test("picker stores a bounded public model and time, never credentials or an authority", () => {
  const binding = credentialBinding("chat",target), repliedAt = Date.now();
  const extra = { token:"private", revision:"1".repeat(32), body:"private", grant:true };
  assert.deepEqual(connectionPreference({ ...binding,...extra,model:"model/x:1",repliedAt }),
    { ...binding,model:"model/x:1",repliedAt });
  for (const model of ["sk-test-secret","bearer","a".repeat(32),"x".repeat(129),{},null,"a b"])
    assert.deepEqual(connectionPreference({...binding,...extra,model,repliedAt}),binding);
  assert.equal(connectionPreference({...binding,endpoint:target+"?a=b"}),undefined);
  assert.deepEqual(connectionPreference({...binding,model:"ok",repliedAt:Date.now()+60000}),{...binding,model:"ok"});
});

test("only a decoded non-empty reply updates optional history, never retries a completed call", async t => {
  let content = " ", calls = 0;
  const saved = native(t, async () => {
    calls++;
    return {status:200,body:{choices:[{message:{content}}]}};
  });
  const updates = [];
  saved.completeSaved.recordReply = (...meta) => { updates.push(meta); throw Error("storage full"); };
  await assert.rejects(requestModelContent(saved),e => e.code==="empty");
  assert.deepEqual(updates,[]);
  content = "model response";
  assert.equal(await requestModelContent(saved),content);
  assert.equal(calls,2);
  assert.deepEqual(updates,[[credentialBinding("chat",target),settings.savedRevision,settings.model]]);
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
  for (failure of ["credential_changed","credential_unavailable","credential_invalid","credential_denied",
    "credential_interaction","credential_inaccessible","credential_record","credential_no_store"]) {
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

function withProgress(t, invoke) {
  const previous = globalThis.window;
  globalThis.window = { __TAURI__: { core: { Channel: class {} } } };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  return native(t, invoke);
}

test("lost fourth saved reply after headers is interrupted without inventing a receipt", async t => {
  const steps = [], receipts = [];
  let calls = 0, lastProgress;
  const args = withProgress(t, async (_, {progress}) => {
    calls++;
    if (calls <= 3) return {status:200,body:{choices:[{message:{content:"ok"}}]}};
    lastProgress = progress;
    for (const step of ["connection","request","response"]) progress.onmessage(step);
    throw Error("private IPC detail");
  });
  const request = () => requestModelContent({...args, onProgress:step=>steps.push(step),
    onResponse:(...receipt)=>receipts.push(receipt)});
  for (let i=0;i<3;i++) assert.equal(await request(),"ok");
  await assert.rejects(request(), error => {
    assert.equal(error.code,"interrupted");
    assert.equal(error.requestId,undefined);
    assert.doesNotMatch(error.message,/private/);
    const issue = readStudyFailure({protocol:"chat",code:error.code,status:error.status});
    assert.deepEqual(issue,{protocol:"chat",code:"interrupted"});
    assert.equal(studyFailureText(issue,"en").title,"Response interrupted after headers.");
    return true;
  });
  lastProgress.onmessage("request");
  assert.deepEqual(steps,["connection","request","response"]);
  assert.deepEqual(receipts,[[200,undefined],[200,undefined],[200,undefined]]);
  assert.equal(calls,4);
});

test("saved progress is per request and never overrides a specific native failure", async t => {
  let calls = 0, failure, headers;
  const args = withProgress(t, async (_, {progress}) => {
    calls++;
    progress.onmessage("request");
    if (headers) progress.onmessage("response");
    throw failure;
  });
  const cases = [[true,"timeout","timeout"],[false,Error("lost"),"transport"],
    [true,"credential_changed","credential"],[true,"envelope","envelope"],
    [true,"response_size","response_size"],[true,"empty","empty"]];
  for (const [seen,reason,code] of cases) {
    headers = seen;
    failure = reason;
    await assert.rejects(requestModelContent({...args,onProgress() {}}),{code});
  }
  assert.equal(calls,cases.length);
});

test("a throwing progress observer cannot discard a saved reply or its header evidence", async t => {
  let calls = 0, observed = 0;
  const args = withProgress(t, async (_, {progress}) => {
    calls++;
    progress.onmessage("response");
    if (calls === 2) throw Error("lost");
    return {status:200,body:{choices:[{message:{content:"ok"}}]}};
  });
  const request = () => requestModelContent({...args,onProgress() {
    if (++observed === 1) throw Error("display failed");
    return Promise.reject(Error("async display failed"));
  }});
  assert.equal(await request(),"ok");
  await assert.rejects(request(),{code:"interrupted"});
  assert.equal(calls,2);
  assert.equal(observed,2);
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
