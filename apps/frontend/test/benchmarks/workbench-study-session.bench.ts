import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createStudySessionClient } from "../../src/lib/workbench/study-session.ts";

// Measure decoded receipt processing, not HTTP, the polling interval or rendering.
// The port alternates objects so reference identity is never evidence of a match.
const warmup = 2;
const samples = 9;

async function bench(total: number) {
  const from = total / 2;
  const ids = Array.from({ length: total }, (_, i) => "node_" + i);
  const running = {
    schema_version: "kyuubiki.study-session/v1", session_id: "a".repeat(32),
    workflow_id: "demo", project_id: "p", model_version_id: null,
    envelope_sha256: "b".repeat(64), phase: "running",
    revision: from + 1, total_nodes: total, node_ids: ids,
    segments: Array.from({ length: from + 1 }, (_, i) => ({
      controller: i % 2 ? "headless" : "workbench", from: i, stop_after: i + 1,
    })),
    receipts: ids.slice(0, from).map((node_id, i) => ({ node_id, status: i % 3 ? "completed" : "skipped" })),
  };
  const paused = { ...running, phase: "paused",
    receipts: [...running.receipts, { node_id: ids[from], status: "completed" }] };
  const live = [running, structuredClone(running)];
  const parked = [paused, structuredClone(paused)];
  let replies = live;
  let reads = 0;
  const client = createStudySessionClient({
    newId: () => assert.fail("unexpected submission"),
    lastId: () => null, rememberId: () => assert.fail("unexpected write"),
    request: async (_, __, body) => {
      if (body) assert.fail("unexpected write");
      return replies[reads++ % 2];
    },
  }, new AbortController().signal, () => true, "p");
  const accepted = await client.read(running.session_id);
  const iterations = Math.max(8, Math.floor(8192 / total));
  const results = [];
  for (const phase of ["running", "paused"]) {
    replies = phase === "running" ? live : parked;
    const expected = phase === "running" ? running : paused;
    const times = [];
    let reused = 0;
    for (let batch = -warmup; batch < samples; batch++) {
      const start = performance.now();
      let last = accepted;
      for (let i = 0; i < iterations; i++) {
        last = await client.observe(accepted);
        if (batch >= 0 && last === accepted) reused++;
      }
      const elapsed = (performance.now() - start) / iterations;
      assert.deepEqual(last, expected);
      if (batch >= 0) times.push(elapsed);
    }
    times.sort((a, b) => a - b);
    results.push({ nodes: total, phase, iterations, reused, observations: samples * iterations,
      median_ms: Number(times[Math.floor(samples / 2)].toFixed(4)) });
  }
  assert.equal(reads, 1 + 2 * (warmup + samples) * iterations);
  return results;
}

const results = [];
for (const size of [32, 512, 2048]) results.push(...await bench(size));
console.log(JSON.stringify({
  schema: "kyuubiki.study-session-benchmark/v1", runtime: process.version,
  platform: process.platform + "-" + process.arch, warmup, samples, results,
}, null, 2));
