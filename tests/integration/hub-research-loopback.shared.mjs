// Optional, credential-free browser path to an explicitly selected test model.
// Unlike the replay fixture this does not construct a response or call a proxy.
import assert from "node:assert/strict";

const goals = {
  default: "",
  bands: "",
  cards: "",
  margin: "Compare a design close to the lightest passing boundary with a design targeting five percent " +
    "headroom. Test both before stopping if the call budget permits. Do not relax the fixed limits.",
  coverage: "Spread the four points across the available range. Use four different widths and four different " +
    "thicknesses. Give A the thickest section, B a thinner, wider section, inside a middle thickness, and " +
    "control the thinnest and narrowest section. Use only whole micrometres.",
};

export const reviewsEnabled = goal => goal === "cards" || goal === "margin";

export function localStudyArgs(args, { allowChat = false } = {}) {
  const chat = args[0] === "--local-chat";
  if (!chat && args[0] !== "--local-model") return;
  assert.ok(!chat || allowChat, "This host only supports the local Ollama protocol.");
  const [, model, port, rounds = "1", goal = "default"] = args;
  assert.ok(args.length <= 5 && /^[1-3]$/.test(rounds) && Object.hasOwn(goals, goal));
  if (reviewsEnabled(goal)) assert.ok(+rounds >= 2);
  assert.match(model, /^[a-zA-Z0-9_.:-]{1,100}$/);
  assert.ok(/^\d{4,5}$/.test(port) && +port > 1024 && +port <= 65535 && ![3000,4000,5001,5002].includes(+port));
  return { model, rounds: +rounds, goal, note: goals[goal], origin: "http://127.0.0.1:" + port,
    protocol: chat ? "chat" : "ollama" };
}

export async function useLoopbackStudy({ context, page, errors, requests }, { model, origin, rounds, goal, protocol }, mark) {
  const chat = protocol === "chat";
  if (context.browser()?.browserType().name() === "chromium") {
    await context.grantPermissions(["local-network-access"], { origin: "http://tauri.localhost" });
  }
  const base = chat ? origin + "/v1" : origin;
  const endpoint = base + (chat ? "/chat/completions" : "/api/chat");
  let started;
  await page.route(origin + "/**", async route => {
    const req = route.request();
    try {
      assert.equal(req.url(), endpoint);
      assert.ok(!req.headers().authorization && !req.headers().cookie);
      if (req.method() === "OPTIONS") return await route.continue();
      assert.equal(req.method(), "POST");
      assert.ok(requests.length < rounds);
      const body = req.postDataJSON();
      assert.equal(body.model, model);
      assert.equal(body.messages.length, 2);
      if (chat) {
        assert.deepEqual(body.response_format, { type: "json_object" });
        assert.equal(body.format, undefined);
      }
      assert.doesNotMatch(req.postData(), /test-session-only|project_id|job_id|worker_id|model_version_id/);
      const note = JSON.parse(body.messages[1].content);
      assert.equal(note.goal, goals[goal]);
      assert.equal(note.round, requests.length + 1);
      assert.equal(note.maxRounds, rounds);
      assert.equal(note.verified.length, requests.length);
      if (reviewsEnabled(goal) && note.round > 1) {
        assert.ok(note.verified.every(v => Number.isInteger(v.tested) && v.tested > 0 && v.tested <= 32));
        assert.equal(note.tests_left, rounds - requests.length);
        assert.deepEqual(note.stop, { probe: "finish" });
        assert.ok(note.grids.every(g => g.best_at_target_g == null ? g.potential_saving_g === null :
          Math.abs(g.best_at_target_g - g.estimate_A_g - g.potential_saving_g) < 0.00000051));
        if (!chat) {
          assert.deepEqual(body.format.required, ["probe"]);
          assert.deepEqual(body.format.properties.probe.enum, [...note.grids.map(g => g.probe), "finish"]);
        }
        assert.ok(body.messages[1].content.length - note.goal.length < 512);
      }
      requests.push(note);
      started = performance.now();
      mark("local-call", { model, round: note.round });
      await route.continue();
    } catch {
      errors.push("local model request outside approved case");
      await route.abort().catch(() => {});
    }
  });
  page.on("response", async res => {
    if (res.url() !== endpoint || res.request().method() !== "POST") return;
    const n = requests.length, since = started;
    const data = await res.json().catch(() => null);
    const input = chat ? data?.usage?.prompt_tokens : data?.prompt_eval_count;
    const output = chat ? data?.usage?.completion_tokens : data?.eval_count;
    let distinct, probe, shape;
    try {
      const points = JSON.parse(chat ? data.choices[0].message.content : data.message.content);
      if (reviewsEnabled(goal) && n > 1) {
        if (["boundary", "reserve", "finish"].includes(points?.probe)) probe = points.probe;
      } else {
        const slots = ["a", "b", "inside", "control"];
        // Only disclose counts for the expected vocabulary, never free-form model text.
        shape = {
          keys: points && typeof points === "object" ? Object.keys(points).length : 0,
          slots: slots.filter(k => Object.hasOwn(points ?? {}, k)).length,
          widths: slots.filter(k => Number.isSafeInteger(points?.[k]?.width_um)).length,
          thicknesses: slots.filter(k => Number.isSafeInteger(points?.[k]?.thickness_um)).length,
        };
        const pairs = slots.map(k => [points[k]?.width_um, points[k]?.thickness_um]);
        if (pairs.flat().every(Number.isSafeInteger)) distinct = new Set(pairs.map(p => p.join("/"))).size;
      }
    } catch { /* No unvalidated content or parse error belongs in the log. */ }
    mark("local-reply", { model, round: n, status: res.status(), latencyMs: Math.round(performance.now() - since),
      distinct, probe, shape,
      ...(Number.isSafeInteger(input) && Number.isSafeInteger(output) && { input, output }) });
  });
  await page.locator("#assistant-provider").selectOption("custom");
  await page.locator("#assistant-model-preset").selectOption(protocol);
  await page.locator("#assistant-base-url").fill(base);
  await page.locator("#assistant-model-name").fill(model);
  assert.equal(await page.locator("#assistant-api-key").inputValue(), "");
  await page.locator("#mission-settings").click();
  await page.locator("#mission-rounds").selectOption(String(rounds));
  if (goal === "bands" || reviewsEnabled(goal)) await page.locator("#mission-bands").check();
  if (reviewsEnabled(goal)) await page.locator("#mission-compact").check();
  if (goals[goal]) await page.locator("#mission-goal").fill(goals[goal]);
  mark("provider-loopback", { model, rounds, goal, protocol });
}
