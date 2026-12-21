// The opt-in test authenticates only inside the bounded Rust sample, never in
// the browser, an HTTP listener or the CI test suite. Replays re-solve each job.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { ROOT } from "./desktop-shell-regression.shared.mjs";

function turn(out, request, keyFile) {
  const file = "model_driven_cantilever" + (process.platform === "win32" ? ".exe" : "");
  const executable = path.join(ROOT, "sdks/rust/target/debug/examples", file);
  return new Promise((resolve, reject) => {
    const child = execFile(executable, ["hub-sample-turn", out], {
      env: { KYUUBIKI_MODEL_API_KEY_FILE: keyFile }, timeout: 110_000, maxBuffer: 16384,
    }, (error, stdout, stderr) => {
      if (error) {
        const issue = /provider HTTP \d+|outside the fixed three-call synthetic study|credential file unavailable|provider transport failed|invalid model proposal|expected four distinct in-domain cross sections|model response not completed/.exec(stderr);
        reject(Error("Sample request not confirmed; no retry: " + (issue?.[0] ?? "check SDK status")));
        return;
      }
      try { resolve(JSON.parse(stdout)); } catch { reject(Error("Missing sample receipt")); }
    });
    child.stdin.on("error", () => reject(Error("sample input not accepted")));
    child.stdin.end(request);
  });
}

export function sampleProvider(out, mark) {
  const [mode, source, ...extra] = process.argv.slice(2);
  if (!mode) { mark("provider-fixture"); return; }
  const replay = mode === "--replay";
  assert.ok(!extra.length && (replay ? /^hub-beam-live-[a-zA-Z0-9]+$/.test(source ?? "") :
    mode === "--live-model" && !source), "expected --live-model or --replay hub-beam-live-<id>");
  const key = !replay && process.env.KYUUBIKI_MODEL_API_KEY_FILE;
  if (!replay && !key) throw Error("Explicit external credential file required");
  mark(replay ? "provider-replay" : "provider-live", { model: "gpt-6.1-sol", maxCalls: 3 });
  const at = performance.now();
  let issued = 0;
  return async (n, body) => {
    assert.equal(n, issued + 1);
    assert.ok(n <= 3 && performance.now() - at < 900_000);
    assert.equal(body.model, "gpt-6.1-sol");
    assert.equal(body.store, false);
    assert.equal(JSON.parse(body.input[1].content).goal, "");
    const raw = JSON.stringify(body);
    assert.ok(Buffer.byteLength(raw) <= 32768);
    const digest = createHash("sha256").update(raw).digest("hex");
    issued++;
    const dir = "provider-" + n;
    mark("request", { n, digest });
    const start = performance.now();
    try {
      const result = replay ? await readTurn(source, dir, n, digest) : await turn(path.join(out, dir), raw, key);
      const { input_tokens, output_tokens, choice, estimated_usd } = result;
      assert.ok(Number.isInteger(input_tokens) && Number.isInteger(output_tokens) && choice);
      mark(replay ? "replayed" : "received", { n, input_tokens, output_tokens, estimated_usd,
        elapsedMs: Math.round(performance.now() - start) });
      return { choice, usage: { input_tokens, output_tokens } };
    } catch (error) {
      mark("unconfirmed", { n });
      throw error;
    }
  };
}

async function readTurn(source, dir, n, digest) {
  const base = path.join(ROOT, "outputs", source);
  const events = JSON.parse(await readFile(path.join(base, "timeline.json"), "utf8"));
  assert.ok(events.some(t => t.event === "provider-live"));
  assert.ok(events.some(t => t.event === "request" && t.n === n && t.digest === digest),
    "Replayed proposal does not correspond to the new observations");
  return JSON.parse(await readFile(path.join(base, dir, "turn.json"), "utf8"));
}
