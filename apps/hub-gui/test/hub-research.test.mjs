import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createBeamAdvisor } from "../ui/hub-beam-advisor.js";
import { prepareResearchRuntime } from "../ui/hub-study-runtime.js";
import { beamDecision, beamReviewCard, checkedFeedback } from "../ui/shared/beam-mission.js";
import { readStudyFailure, studyRequestId } from "../ui/shared/study-model-evidence.js";
import { studyFailureText } from "../ui/shared/beam-study-diagnostics.js";
import { modelRequestUrl, modelRoutePreview, requestModelContent } from "../ui/hub-model-protocol.js";

test("authoring requests raw Lese, never interpolated JSON, and leaves structured planners unchanged", async t => {
  const source = 'fn main() = "ok"';
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(init.redirect, "error");
    sent.push(body);
    const reply = url.pathname.endsWith("/responses") ?
      {status:"completed",output:[{role:"assistant",type:"message",content:[{type:"output_text", text:source}]}]} :
      url.pathname.endsWith("/api/chat") ? {done:true,message:{role:"assistant",content:source}} :
      {choices:[{finish_reason:"stop",message:{role:"assistant",content:source}}]};
    return Response.json(reply);
  });
  for (const protocol of ["ollama","chat","responses"]) {
    const args = {protocol, baseUrl:"https://model.example", model:"author", messages:[{role:"user",content:"write"}]};
    assert.equal(await requestModelContent({...args,output:"lese"}),source);
    const plain = sent.at(-1);
    assert.equal(plain.format ?? plain.response_format ?? plain.text,undefined);
    assert.deepEqual(plain.input ?? plain.messages,args.messages);
    if (protocol==="ollama") assert.deepEqual(plain.options,{temperature:0,num_predict:1536});
    if (protocol==="responses") assert.equal(plain.store,false);
    await assert.rejects(requestModelContent({...args,output:"lese",responseSchema:{}}),/mutually exclusive/);
    await assert.rejects(requestModelContent({...args,output:"other"}),/Unsupported model output/);
    await requestModelContent(args);
    const structured = sent.at(-1);
    assert.ok(structured.format ?? structured.response_format ?? structured.text?.format);
  }
  assert.equal(sent.length,6);
  for (const model of ["gpt-oss:20b","org/gpt-oss:120b","not-gpt-oss:1b"]) {
    await requestModelContent({protocol:"ollama",baseUrl:"https://model.example",model,messages:[],output:"lese"});
    const reasoning=!model.startsWith("not-");
    assert.equal(sent.at(-1).think,reasoning?"low":undefined);
    assert.equal(sent.at(-1).options.num_predict,reasoning ? 2048 : 1536);
  }
});

test("a provider endpoint pasted in full is never appended twice or used with a conflicting protocol", () => {
  for (const [protocol, base, suffix] of [
    ["responses", "https://model.example/team/v1", "/responses"],
    ["chat", "https://model.example/v1", "/chat/completions"],
    ["ollama", "http://127.0.0.1:11434", "/api/chat"],
  ]) {
    for (const url of [base, base + "/", base + suffix, base + suffix + "/"]) {
      assert.equal(modelRequestUrl(protocol, url).href, base + suffix);
    }
    assert.throws(() => modelRequestUrl(protocol === "chat" ? "responses" : "chat", base + suffix), /differ/);
  }
  assert.equal(modelRequestUrl("ollama", "http://localhost:11434/api/").pathname, "/api/chat");
  assert.equal(modelRequestUrl("chat", "https://api.openai.com/").pathname, "/v1/chat/completions");
  assert.equal(modelRoutePreview("chat", "https://api.openai.com/v1"), "/v1/chat/completions");
  assert.equal(modelRoutePreview("chat", "https://model.example/private/team/v1"), "…/chat/completions");
  assert.equal(modelRequestUrl("chat", "https://example.org").pathname, "/chat/completions");
});

const report = (status = "running", patch = {}) => ({ summary: {
  deployment_mode: "local", frontend_status: status, orchestrator_status: status,
  agents: [{ status }], ...patch,
} });
const options = { approved: () => true, signal: new AbortController().signal, allowStart: true };

test("research preflight never repairs remote, partial, contradictory or unknown state", async () => {
  const off = report("stopped");
  let changed = 0;
  for (const state of [undefined, {}, report("disabled"), { ...off, failed: true }, report("stopped", { agents: [] }),
    report("stopped", { deployment_mode: "distributed" }), report("stopped", { agents: [{ status: "running" }] }),
    report("stopped", { agents: [{ status: "disabled" }] }), report("running", { frontend_status: "stopped" }),
    report("stopped", { active_agent_count: 1, agent_count: 1 }), report("stopped", { agents: [null] })]) {
    assert.equal(await prepareResearchRuntime({ ...options, read: async () => state, start: () => changed++ }), false);
  }
  assert.equal(await prepareResearchRuntime({ ...options, allowStart: false, read: async () => off, start: () => changed++ }), false);
  assert.equal(await prepareResearchRuntime({ ...options, read: async () => report(), start: () => changed++ }), true);
  assert.equal(changed, 0);
});

test("research preflight loses authority while awaiting a service snapshot", async () => {
  for (const status of ["running", "stopped"]) {
    let allowed = true;
    const ready = await prepareResearchRuntime({ ...options, approved: () => allowed,
      read: () => { allowed = false; return report(status); },
      start: () => assert.fail("a stale snapshot must not start anything") });
    assert.equal(ready, false, status);
  }
  assert.equal(await prepareResearchRuntime({ ...options, approved: undefined,
    read: () => assert.fail("no implicit approval") }), false);
});

test("research preflight starts at most once and requires a fresh ready receipt", async () => {
  let starts = 0, reads = 0;
  const read = async () => ++reads === 1 ? report("stopped") : report();
  const start = () => { starts++; return { status: "completed" }; };
  assert.equal(await prepareResearchRuntime({ ...options, read, start }), true);
  assert.deepEqual([starts, reads], [1, 2]);
  const stop = new AbortController();
  assert.equal(await prepareResearchRuntime({ ...options, read: () => {
    stop.abort(); return report("stopped");
  }, signal: stop.signal, start }), false);
  assert.equal(starts, 1);
  assert.equal(await prepareResearchRuntime({ ...options, read: async () => report("stopped"),
    start: () => ({ status: "failed" }) }), false);
});

const point = (width_um, thickness_um) => ({ width_um, thickness_um });
const probes = { a: point(12839, 5000), b: point(12002, 4720), inside: point(13034, 4975), control: point(12000, 3000) };
const connection = { protocol: "chat", model: "test-only", baseUrl: "https://server.example/v1", apiKey: "fixture-key" };
const row = [0, 12839, 5000, 34.906464, 0.9999519, 12.5];
const config = { connection, rounds: 2, goal: "Prefer lower mass", signal: options.signal, isCurrent: () => true };

test("the desktop onboarding example is one planner contract across all three wire formats", async t => {
  const tutorial = await readFile(new URL("../../../docs/tutorial-pwdt-automation.html", import.meta.url), "utf8");
  const example = tutorial.match(/<code id="study-example-proposal">([^<]+)<\/code>/)?.[1];
  assert.ok(example);
  const prompts = [];
  const message = { role: "assistant", content: example };
  t.mock.method(globalThis, "fetch", async (endpoint, init) => {
    const body = JSON.parse(init.body);
    prompts.push(body.messages ?? body.input);
    if (endpoint.pathname === "/v1/responses") {
      assert.equal(body.text.format.type, "json_object");
      return Response.json({ status: "completed", output: [{ type: "message", role: "assistant",
        content: [{ type: "output_text", text: example }] }] });
    }
    if (endpoint.pathname === "/api/chat") {
      assert.deepEqual(body.format.required, ["a", "b", "inside", "control"]);
      assert.deepEqual(body.format.properties.inside.properties.thickness_um,
        { type: "integer", minimum: 3025, maximum: 4975 });
      assert.equal(body.format.properties.control.properties.width_um.minimum, 12000);
      assert.equal(body.format.properties.a.properties.width_um.maximum, 24000);
      assert.equal(body.format.additionalProperties, false);
      return Response.json({ done: true, message });
    }
    assert.equal(endpoint.pathname, "/v1/chat/completions");
    assert.equal(body.response_format.type, "json_object");
    return Response.json({ choices: [{ message, finish_reason: "stop" }] });
  });
  for (const protocol of ["chat", "responses", "ollama"]) {
    const baseUrl = protocol === "ollama" ? "http://127.0.0.1:11434" : connection.baseUrl;
    const plan = createBeamAdvisor({ ...config, rounds: 1, connection: { protocol, baseUrl, model: protocol + "-demo" } });
    assert.deepEqual(await plan({ round: 1 }), probes);
    await assert.rejects(plan({ round: 2, feedback: [row] }), /scope/);
  }
  assert.equal(prompts.length, 3);
  assert.deepEqual(prompts[0].map(m => m.role), ["system", "user"]);
  assert.deepEqual(prompts[1], prompts[0]);
  assert.deepEqual(prompts[2], prompts[0]);
});

test("the optional first grid stratifies thickness, never fixes width, and leaves refinement free", async () => {
  const stratified = { a: point(16100, 4900), b: point(19000, 3600), inside: point(14100, 4499), control: point(12000, 3000) };
  for (const protocol of ["chat", "responses", "ollama"]) {
    const profiles = [];
    const advisor = createBeamAdvisor({ ...config, stratified: true, connection: { ...connection, protocol },
      async request({ messages, responseSchema }) {
        profiles.push({ messages, responseSchema });
        return JSON.stringify(profiles.length === 1 ? stratified : probes);
      } });
    assert.deepEqual(await advisor({ round: 1 }), stratified);
    assert.deepEqual(await advisor({ round: 2, feedback: [row] }), probes);
    assert.match(profiles[0].messages[0].content, /a=4500\.\.5000/);
    assert.doesNotMatch(profiles[1].messages[0].content, /a=4500/);
    const [first, next] = profiles.map(p => JSON.parse(p.messages[1].content));
    assert.equal(first.columns, undefined);
    assert.deepEqual(first.choose_integers, [
      "a: width_um 12000..24000, thickness_um 4500..5000",
      "b: width_um 12000..24000, thickness_um 3500..3999",
      "inside: width_um 12025..23975, thickness_um 4000..4499",
      "control: width_um 12000..24000, thickness_um 3000..3499",
    ]);
    assert.equal(next.columns[2], "thickness_um");
    assert.equal(next.choose_integers[2], "inside: width_um 12025..23975, thickness_um 3025..4975");
    assert.doesNotMatch(JSON.stringify(profiles), /height_um/);
    assert.doesNotMatch(profiles[0].messages[0].content, /_um":0/);
    if (protocol === "ollama") {
      const spec = profiles[0].responseSchema;
      const covered = [];
      for (const key of spec.required) {
        const { minimum, maximum } = spec.properties[key].properties.thickness_um;
        for (let i = minimum; i <= maximum; ++i) covered.push(i);
      }
      assert.deepEqual(covered.sort((a, b) => a - b), Array.from({ length: 2001 }, (_, n) => n + 3000));
      const [free, finish] = profiles[1].responseSchema.anyOf;
      assert.equal(free.properties.a.properties.thickness_um.minimum, 3000);
      assert.equal(finish.properties.finish.const, true);
    }
    const decline = createBeamAdvisor({ ...config, stratified: true, connection: { ...connection, protocol },
      request: async () => JSON.stringify(probes) });
    await assert.rejects(decline({ round: 1 }), e => e.failure?.code === "bands");
    await assert.rejects(decline({ round: 1 }), /scope/);
  }
});

test("a denied local model origin does not send the user to rotate a cloud key", () => {
  for (const language of ["zh", "en", "ja", "es"]) {
    const hint = studyFailureText({ code:"http", protocol:"ollama", status:403 }, language);
    assert.equal(hint.field, "address");
    assert.match(hint.action, /Hub/);
    assert.match(hint.evidence, /Ollama · HTTP 403/);
  }
});

test("compact error messages describe the review decision, not the first design", () => {
  for (const language of ["en", "zh", "es", "ja"]) {
    const explain = (code, review) => studyFailureText({ code, protocol: "chat", status: 200 }, language, review);
    for (const code of ["proposal_json", "proposal_shape", "proposal_size", "decision"]) {
      const detail = explain(code, true);
      assert.match(detail.action, /probe.*finish/);
      assert.equal(detail.evidence, "Chat Completions · HTTP 200");
      assert.doesNotMatch(detail.title, /4096|width_um|thickness_um/);
      assert.notEqual(detail.title, explain(code, false).title);
    }
    assert.match(explain("proposal_size", true).title, /256/);
    assert.match(explain("proposal_size", false).title, /4096/);
    assert.match(explain("proposal_shape", false).title, /width_um/);
    assert.deepEqual(explain("transport", true), explain("transport", false));
  }
});

test("compact review sends only bounded summaries and rejects a replayed or malformed strategy", async () => {
  const rows = [[0, 18000, 5000, 48.9108375, 0.7128447228516714, 8.901026965117515],
    [1, 18000, 5000, 141.297975, 0.251115, 8.901026965117515]];
  for (const protocol of ["responses", "chat", "ollama"]) {
    const sent = [];
    const decide = createBeamAdvisor({ ...config, rounds: 3, compactReview: true, connection: { ...connection, protocol },
      async request({ messages, responseSchema }) {
        sent.push({ note: JSON.parse(messages[1].content), schema: responseSchema });
        return JSON.stringify(sent.length === 1 ? probes : { probe: "boundary" });
      } });
    await decide({ round: 1 });
    assert.deepEqual(await decide({ round: 2, feedback: rows }), { probe: "boundary" });
    const { note } = sent[1];
    assert.deepEqual(note.verified, [{ tested: 2, passing: 2, min_upper_mass_g: 48.9108375 }]);
    assert.equal(note.grids[0].estimate_A_g, 34.906464);
    assert.equal(note.grids[0].potential_saving_g, 14.004373);
    assert.equal(note.tests_left, 2);
    assert.deepEqual(note.stop, { probe: "finish" });
    assert.ok(JSON.stringify(note).length < 512);
    assert.doesNotMatch(JSON.stringify(note), /job_id|worker_id|0\.712844|fixture-key/);
    await assert.rejects(decide({ round: 3, feedback: rows }), e => e.failure?.code === "decision");
    assert.equal(sent[2].note.tests_left, 1);
    assert.equal(sent[2].note.verified[1].probe, "boundary");
    assert.deepEqual(sent[2].note.grids.map(g => g.probe), ["reserve"]);
    if (protocol === "ollama") {
      assert.deepEqual(sent[1].schema.properties.probe.enum, ["boundary", "reserve", "finish"]);
      assert.deepEqual(sent[2].schema.properties.probe.enum, ["reserve", "finish"]);
    }
  }
  for (const answer of [{ probe: "finish", patch: true }, { probe: 1 }, probes, null]) {
    const decide = createBeamAdvisor({ ...config, compactReview: true,
      async request({ messages }) { return JSON.stringify(JSON.parse(messages[1].content).round === 1 ? probes : answer); } });
    await decide({ round: 1 });
    await assert.rejects(decide({ round: 2, feedback: rows }), /decision/);
  }
  const decide = createBeamAdvisor({ ...config, compactReview: true, request: async () => JSON.stringify(probes) });
  await decide({ round: 1 });
  await assert.rejects(decide({ round: 2, feedback: [rows[0]] }), /incomplete_grid/);
});

test("each review compares mass to verified sections meeting that target, not a lighter out-of-target winner", () => {
  // Two A/B pairs from the 3.3 N adverse cases, one grid per round.
  const wide = [[0, 16000, 5000, 43.4838375, 0.8020897585764494, 10.015396538215152],
    [1, 16000, 5000, 125.619975, 0.2825466712711675, 10.015396538215159]];
  const edge = [[0, 12839, 5000, 34.906464, 0.999951919249164, 12.486027758544338],
    [1, 12839, 5000, 100.840896, 0.3522462208176143, 12.486027758544374]];
  const card = beamReviewCard("Compare both targets", 3, [wide, edge], ["boundary"]);
  const { grids, verified } = JSON.parse(card.messages[1].content);
  assert.equal(verified[1].min_upper_mass_g, 34.906464);
  assert.deepEqual(grids, [{ probe: "reserve", target: 0.95,
    estimate_A_g: 36.735363, best_at_target_g: 43.4838375, potential_saving_g: 6.748475 }]);
  assert.deepEqual(card.schema.properties.probe.enum, ["reserve", "finish"]);
  const first = JSON.parse(beamReviewCard("", 3, [edge], []).messages[1].content);
  assert.equal(first.grids[0].best_at_target_g, 34.906464);
  assert.ok(first.grids[0].potential_saving_g <= 0);
  assert.equal(first.grids[1].best_at_target_g, 100.840896);
  assert.equal(first.grids[1].potential_saving_g, 64.105533);
  // B is stiff enough but exceeds the reserve stress limit; A fails on travel.
  const shallow = [[0, 12002, 4720, 30.8167821, 1.2728823186526097, 14.999471017234978],
    [1, 12002, 4720, 89.0262594, 0.4483895451969459, 14.999471017235095]];
  const next = JSON.parse(beamReviewCard("", 2, [shallow], []).messages[1].content);
  assert.equal(next.grids[0].best_at_target_g, 89.0262594);
  assert.equal(next.grids[1].best_at_target_g, null);
  assert.equal(next.grids[1].potential_saving_g, null);
});

test("the advisor cannot spend another call after a model stop or a rejected answer", async () => {
  for (const compactReview of [false, true]) {
    for (const accepted of [true, false]) {
      const rows = [[0, 18000, 5000, 48.9108375, 0.7128447228516714, 8.901026965117515],
        [1, 18000, 5000, 141.297975, 0.251115, 8.901026965117515]];
      let calls = 0;
      const finish = compactReview ? { probe: "finish" } : { finish: true };
      const decide = createBeamAdvisor({ ...config, rounds: 3, compactReview, async request() {
        return JSON.stringify(++calls === 1 ? probes : accepted ? finish : {});
      } });
      await decide({ round: 1 });
      const second = decide({ round: 2, feedback: rows });
      if (accepted) assert.deepEqual(await second, finish);
      else await assert.rejects(second, /decision/);
      await assert.rejects(decide({ round: 3, feedback: rows }), /scope/);
      assert.equal(calls, 2);
    }
  }
});

test("only bounded, explicit provider codes consistent with the HTTP response reach study evidence", async t => {
  const calls = [];
  let response;
  t.mock.method(globalThis, "fetch", async (endpoint, init) => {
    calls.push([init.method, endpoint.href, JSON.parse(init.body).model]);
    return response;
  });
  const known = "model_not_found";
  const privateText = "private-test-response";
  const body = (code, status = 404) => Response.json({ error: { code, message: privateText } }, { status });
  const json = { status: 404, headers: { "content-type": "application/json; charset=utf-8" } };
  const quoted = JSON.stringify({ error: { code: known } });
  let cancelled = false;
  for (const [data, providerCode, field, timeoutMs] of [
    [body(known), known, "model"], [body("route_not_found"), "route_not_found", "address"],
    [body("endpoint_not_found"), "endpoint_not_found", "address"],
    [body("insufficient_quota", 429), "insufficient_quota", "model"],
    [body("rate_limit_exceeded", 429), "rate_limit_exceeded", "model"],
    [body("insufficient_quota")], [body(known, 429)], [body(known, 403)], [body([known])],
    [body(known + privateText)], [body(null)], [Response.json({ error: { message: known, type: known } }, { status: 404 })],
    [new Response(quoted, { status: 404 })], [new Response(quoted.slice(0, -1), json)],
    [new Response(quoted + " ".repeat(16 * 1024), json)],
    [new Response(new Uint8Array([255]), json)],
    [new Response(new ReadableStream({ cancel() { cancelled = true; } }), json), undefined, undefined, 20],
  ]) {
    response = data;
    const before = calls.length;
    const next = createBeamAdvisor({ ...config, timeoutMs, rounds: 1,
      connection: { ...connection, model: "gpt-5", baseUrl: "https://api.openai.com/v1" } });
    await assert.rejects(next({ round: 1 }), error => {
      const safe = { protocol: "chat", code: "http", status: data.status, ...(providerCode && { providerCode }) };
      assert.deepEqual(error.failure, safe);
      assert.deepEqual(readStudyFailure({ ...safe, raw: privateText }), safe);
      for (const lang of ["en", "zh", "ja", "es"]) {
        const label = studyFailureText(safe, lang);
        if (field) assert.equal(label.field, field);
        assert.ok(!JSON.stringify(label).includes(privateText));
        assert.equal(label.evidence, ["Chat Completions", "HTTP " + data.status, providerCode].filter(Boolean).join(" · "));
      }
      return true;
    });
    assert.deepEqual(calls.slice(before), [["POST", "https://api.openai.com/v1/chat/completions", "gpt-5"]]);
  }
  assert.ok(cancelled);
  const base = { code: "http", protocol: "chat", status: 404 };
  assert.deepEqual(readStudyFailure({ ...base, providerCode: privateText }), base);
});

test("study evidence differentiates no response, HTTP, envelopes and engineering checks without provider text", async t => {
  const id = "req_" + "a".repeat(32);
  const secret = "private-test-response";
  const reply = content => Response.json({ choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 123, completion_tokens: 9, note: secret } });
  let serve, requests = 0;
  t.mock.method(globalThis, "fetch", async () => { requests++; return serve(); });
  const cases = [
    ["transport", undefined, () => { throw Error(secret + " Model request failed (HTTP 401)"); }],
    ...[400, 401, 403, 404, 408, 422, 429, 503].map(status =>
      ["http", status, () => new Response(secret, { status, headers: { "x-request-id": id } })]),
    ["api_error", 200, () => Response.json({ error: { message: secret } })],
    ["empty", 204, () => new Response(null, { status: 204 })],
    ["envelope", 200, () => new Response(secret)],
    ["envelope", 200, () => new Response(new Uint8Array([255]))],
    ["response_size", 200, () => new Response("x".repeat(1024 * 1024 + 1))],
    ["interrupted", 200, () => new Response(new ReadableStream({ start(c) { c.error(Error(secret)); } }))],
    ["refused", 200, () => Response.json({ choices: [{ message: { refusal: secret } }] })],
    ["incomplete", 200, () => Response.json({ choices: [{ finish_reason: "length" }] })],
    ["proposal_json", 200, () => reply(secret)],
    ["proposal_size", 200, () => reply("a".repeat(4097))],
    ["proposal_shape", 200, () => reply('{"finish":true}')],
    ["proposal_shape", 200, () => reply(JSON.stringify({ ...probes, b: point(1.25, 3920) }))],
    ["dimensions", 200, () => reply(JSON.stringify({ ...probes, b: point(24001, 4000) }))],
    ["clearance", 200, () => reply(JSON.stringify({ ...probes, inside: point(12024, 4000) }))],
    ["duplicate", 200, () => reply(JSON.stringify({ ...probes, control: probes.a }))],
  ];
  for (const [code, status, factory] of cases) {
    serve = factory;
    const records = [];
    const next = createBeamAdvisor({ ...config, record: row => records.push(row) });
    const before = requests;
    await assert.rejects(next({ round: 1 }), error => {
      assert.equal(error.failure.code, code);
      assert.equal(error.failure.status, status);
      assert.equal(error.failure.protocol, "chat");
      assert.ok(!JSON.stringify(error).includes(secret));
      for (const language of ["zh", "en", "ja", "es"]) {
        const human = studyFailureText(error.failure, language);
        assert.ok(human.title && human.action && human.evidence.includes("Chat Completions"));
      }
      return true;
    });
    assert.equal(records.length, 1);
    assert.equal(records[0].status, status);
    assert.equal(records[0].requestId, code === "http" ? id : undefined);
    if (code === "duplicate") assert.deepEqual(records[0].tokens, { input: 123, output: 9 });
    assert.doesNotMatch(JSON.stringify(records), /fixture-key|private-test-response/);
    await assert.rejects(next({ round: 1 }), /scope/);
    assert.equal(requests, before + 1);
  }
});

test("deadline is not a user stop; malformed keys stay local; diagnostic fields are allowlisted", async t => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (_, { signal }) => {
    requests++;
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error("private"))));
  });
  const bad = createBeamAdvisor({ ...config, connection: { ...connection, apiKey: "Bearer invalid" } });
  await assert.rejects(bad({ round: 1 }), { failure: { code: "key_format", protocol: "chat" } });
  assert.equal(requests, 0);
  const slow = createBeamAdvisor({ ...config, timeoutMs: 8 });
  await assert.rejects(slow({ round: 1 }), { failure: { code: "timeout", protocol: "chat" } });
  assert.equal(requests, 1);
  const good = { code: "http", protocol: "responses", status: 403 };
  assert.deepEqual(readStudyFailure({ ...good, raw: "private" }), good);
  for (const extra of [{ protocol: "private" }, { code: "raw" }, { status: 200 }, { status: "403" }, { status: 700 }]) {
    assert.equal(readStudyFailure({ ...good, ...extra }), undefined);
  }
  for (const value of ["raw", "Bearer secret", "req_private", "req_" + "f".repeat(65), ["id"]]) {
    assert.equal(studyRequestId(value), undefined);
  }
});

test("preflight cancellation and deadlines cannot turn a late native receipt into another start", async () => {
  const forever = () => new Promise(() => {});
  const controller = new AbortController();
  const start = () => assert.fail("must not start");
  const reading = prepareResearchRuntime({ ...options, signal: controller.signal, start, read: forever });
  controller.abort();
  assert.equal(await reading, false);
  assert.equal(await prepareResearchRuntime({ ...options, start, read: forever, readMs: 4 }), false);
  let release, starts = 0;
  assert.equal(await prepareResearchRuntime({ ...options, read: () => report("stopped"), startMs: 4,
    start: () => { starts++; return new Promise(resolve => { release = resolve; }); } }), false);
  release({ status: "completed" });
  assert.equal(starts, 1);
});

test("one complete answer only; incomplete or refused provider results cannot become designs", async t => {
  const json = JSON.stringify(probes);
  const message = { role: "assistant", content: json };
  const final = { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: json }] };
  let response;
  t.mock.method(globalThis, "fetch", async () => Response.json(response));
  for (const [protocol, payload] of [
    ["chat", { choices: [{ message, finish_reason: "length" }] }],
    ["chat", { choices: [{ message }, { message }] }],
    ["chat", { choices: [{ message: { ...message, tool_calls: [{}] } }] }],
    ["ollama", { message, done: false }],
    ["ollama", { message, done: true, done_reason: "length" }],
    ["responses", { status: "incomplete", output: [final] }],
    ["responses", { status: "completed", output: [final, final] }],
    ["responses", { status: "completed", output: [final, { type: "function_call" }] }],
    ["responses", { status: "completed", output: [{ ...final, content: [{ type: "refusal", text: json }] }] }],
  ]) {
    response = payload;
    await assert.rejects(requestModelContent({ ...connection, protocol, messages: [] }), /Invalid model response/);
  }
});

test("Responses requests opt out of storage and count only reported tokens", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.href, "https://server.example/v1/responses");
    const body = JSON.parse(init.body);
    assert.equal(body.store, false);
    assert.equal(body.input.length, 2);
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.ok(body.max_output_tokens <= 8192);
    return Response.json({ status: "completed", usage: { input_tokens: 103, output_tokens: 110, custom: "private" },
      output: [{ type: "reasoning" }, { type: "message", role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify(probes) }] }] });
  });
  const next = createBeamAdvisor({ ...config, connection: { ...connection, protocol: "responses" }, record: entry => calls.push(entry) });
  assert.deepEqual(await next({ round: 1 }), probes);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].tokens, { input: 103, output: 110 });
  assert.ok(Number.isInteger(calls[0].ms));
});

test("research advisor admits one decision at a time and only forwards typed observations", async () => {
  const requests = [];
  const next = createBeamAdvisor({ ...config, request: async ({ messages }) => {
    requests.push(messages);
    return JSON.stringify(requests.length === 1 ? probes : { finish: true });
  } });
  await assert.rejects(next({ round: 2, feedback: [row] }));
  await assert.rejects(next({ round: 1, feedback: [] }));
  const pending = next({ round: 1 });
  await assert.rejects(next({ round: 2, feedback: [row] }));
  assert.deepEqual(await pending, probes);
  await assert.rejects(next({ round: 1 }));
  await assert.rejects(next({ round: 2, feedback: [[...row, "private"]] }));
  assert.deepEqual(await next({ round: 2, feedback: [row] }), { finish: true });
  await assert.rejects(next({ round: 3, feedback: [row] }));
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /fixture-key|server\.example|private/);
  assert.deepEqual(JSON.parse(requests[1][1].content).verified, [[row]]);
});

test("research scope rejects late decisions after stop or changed authority and refuses untyped values", async () => {
  for (const change of ["stop", "authority"]) {
    const controller = new AbortController();
    let valid = true;
    const next = createBeamAdvisor({ ...config, signal: controller.signal, isCurrent: () => valid, request: async () => {
      if (change === "stop") controller.abort(); else valid = false;
      return JSON.stringify(probes);
    } });
    await assert.rejects(next({ round: 1 }), /stale/);
  }
  for (const input of [[], [row, row], [[...row, {}]], [row.slice(1)], [[1, 13000, 4000, 24, 1, Infinity]],
    [[1, 13000, 4000, 24, "prompt", 1]]]) assert.throws(() => checkedFeedback(input));
  for (const value of [null, { finish: true }, { ...probes, command: "other" },
    { ...probes, inside: { ...probes.inside, operation: "ignored" } }]) {
    assert.throws(() => beamDecision(JSON.stringify(value), false));
  }
});
