import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkMissionRuntime, guidedReads } from "../../src/lib/api/beam-mission-client.ts";
import { missionSolver } from "../../src/lib/workbench/beam-mission-solver.ts";
import { missionSample } from "../../src/lib/workbench/beam-mission-run.ts";

const sample = JSON.parse(readFileSync(new URL("../../public/models/cantilever-load-sweep.json", import.meta.url), "utf8"));
const project = "beam-study-10000000-1234-4567-8900-000000000000";

test("beam follow: health and independent saved reads stay on the local read-only proxy", async t => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.mode, "same-origin");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.deepEqual([...new Headers(init.headers).keys()], []);
    paths.push(url);
    return Response.json({ service: "kyuubiki-orchestrator", status: "ok", transport: { solver_agents: ["a"] } });
  });
  const { signal } = new AbortController();
  await checkMissionRuntime(signal);
  const reads = guidedReads(signal);
  await reads.readModel("m");
  await reads.readVersion("v");
  await reads.readJob("j");
  assert.deepEqual(paths, ["/api/health", "/api/v1/models/m", "/api/v1/model-versions/v", "/api/v1/jobs/j"]);
});

test("beam scan: reject an out-of-scope project; never replay a submission after a lost reply", async t => {
  const sent: string[] = [];
  const model = missionSample(sample);
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    sent.push(url);
    assert.equal(init.method, "POST");
    assert.equal(init.credentials, "omit");
    // The edit-time case list is symbol-keyed and is not part of the job wire format.
    assert.equal(init.body, JSON.stringify({ ...model, project_id: project }));
    throw new TypeError("lost reply");
  });
  const run = (id: string, allowed: boolean) => missionSolver(() => allowed)(() => true, async solve => {
    await solve({ ...model, project_id: id });
  });
  await assert.rejects(run(project, false), /beam_mission:closed/);
  await assert.rejects(run("project-1", true), /beam_mission:scope/);
  assert.deepEqual(sent, []);
  await assert.rejects(run(project, true), /lost reply/);
  assert.deepEqual(sent, ["/api/v1/fem/beam-1d/jobs"]);
});
