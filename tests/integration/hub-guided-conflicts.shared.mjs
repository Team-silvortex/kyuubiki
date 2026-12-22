// Faults are applied only inside the throwaway instance from withStudyServices.
// The operator and the competing client use ordinary HTTP APIs, not DB edits.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { compareInput } from "./workbench-beam-authoring-check.shared.mjs";

const writes = new Map([
  ["lost-project", ["project", 1, "projects", "project_id"]],
  ["lost-save", ["save", 2, "models", "model_id"]],
  ["lost-solve", ["solve", 3, "jobs", "job_id"]],
  ["lost-revision", ["save", 4, "model-versions", "version_id"]],
  ["lost-resolve", ["solve", 5, "jobs", "job_id"]],
]);
const competing = ["superseded", "stale-last", "stale-save"];
export const conflictCases = [...writes.keys(), ...competing];

export function conflictProbe({ scenario, request, api, mark, mutations }) {
  if (!conflictCases.includes(scenario)) return;
  const missing = writes.get(scenario);
  const id = value => {
    assert.match(value, /^[\w-]{1,160}$/);
    return value;
  };
  async function read(entity, key) {
    const response = await request.get(api + "/api/v1/" + entity + "/" + id(key), { maxRedirects: 0 });
    assert.equal(response.status(), 200);
    return response.json();
  }
  let committed, other, rejected;
  async function append() {
    assert.equal(other, undefined);
    const { version: base } = await read("model-versions", mutations[2].body.model_version_id);
    const card = { ...mutations[1].body, request_id: randomUUID(), payload: structuredClone(base.payload) };
    card.payload.nodes[2].load_y = -5;
    const url = api + "/api/v1/models/" + id(base.model_id) + "/versions";
    const response = await request.post(url, { data: card, maxRedirects: 0 });
    assert.ok(response.ok(), "competing save " + response.status());
    const { version } = await response.json();
    assert.equal(version.model_id, base.model_id);
    assert.equal(version.version_number, scenario === "stale-last" ? 3 : 2);
    assert.equal(version.payload.nodes[2].load_y, -5);
    other = id(version.version_id);
    mark("competing-save", { version: other, number: version.version_number });
  }
  return {
    async onAdvice() {
      if (scenario === "superseded") await append();
    },
    async intercept(req, url, response, bar) {
      if (scenario === "stale-save" && other && req.method() === "POST" && mutations.length === 4 &&
          url.pathname === mutations[3].path) {
        assert.equal(response.status(), 409);
        assert.equal((await response.json()).error, "checkpoint_superseded");
        rejected = true;
        mark("conditional-write-rejected", { status: response.status() });
      }
      if (missing && req.method() === "POST" && url.pathname === mutations[missing[1] - 1]?.path &&
          mutations.length === missing[1] && !committed) {
        assert.ok(response.ok(), "write must already have committed before dropping the reply");
        const data = await response.json();
        const name = missing[2] === "model-versions" ? "version" : missing[2].slice(0, -1);
        committed = id(data[name][missing[3]]);
        mark("drop-confirmation", { type: missing[0], key: committed });
        return true;
      }
      if (other || req.method() !== "GET") return false;
      if (scenario === "stale-last" && mutations.length === 5 &&
          /^\/api\/v1\/jobs\/[\w-]+$/.test(url.pathname) &&
          await bar.getAttribute("data-step") === "result") await append();
      if (scenario === "stale-save" && mutations.length === 3 &&
          /^\/api\/v1\/models\/[\w-]+$/.test(url.pathname) &&
          await bar.getAttribute("data-step") === "save") await append();
      return false;
    },
    async check({ page, frame, mode, calls }) {
      assert.equal(mode, "failed");
      assert.equal(await page.locator("#mission-room").getAttribute("data-tone"), "failed");
      assert.ok(await page.locator("#mission-save").isHidden());
      assert.equal(await frame.locator('[data-verified-version="2"]').count(), 0);
      const count = missing?.[1] ?? (scenario === "stale-last" ? 5 : scenario === "stale-save" ? 4 : 3);
      assert.equal(mutations.length, count, "no replay or new mutation after uncertain state");
      assert.equal(calls.length, count > 3 || !missing ? 1 : 0);
      if (missing) {
        const [type, , entity, key] = missing;
        const { project, model, version, job } = await read(entity, committed);
        const stored = project ?? model ?? version ?? job;
        assert.equal(stored[key], committed);
        if (project) assert.equal(project.name, mutations[0].body.name);
        if (model || version) compareInput(stored.payload, count === 2 ? 4 : 4.9, -3);
        if (job) assert.equal(job.model_version_id, mutations[count - 1].body.model_version_id);
        assert.ok(await frame.locator('[data-write-unconfirmed="' + type + '"]').isVisible());
      } else {
        if (scenario === "stale-save") assert.ok(rejected);
        assert.ok(await frame.locator("[data-superseded]").isVisible());
        assert.equal(await frame.locator("[data-write-unconfirmed], [data-live-job]").count(), 0);
        assert.match(await page.locator("#mission-status").innerText(), /新版本/);
        const current = await frame.locator("[data-beam-follow]").evaluate(() => {
          const state = window.__kyuubikiGui.state();
          return [state.hasResult, state.jobStatus === "completed", state.studyKind];
        });
        assert.deepEqual(current, [false, false, "beam_1d"]);
        const { version } = await read("model-versions", other);
        const { model } = await read("models", version.model_id);
        assert.equal(model.latest_version_id, other, "the new manual version must remain current");
        compareInput(model.payload, 4, -5);
      }
      mark("stopped-and-checked", { writes: count, calls: calls.length });
      console.log(scenario, "no replay; durable state confirmed", count, calls.length);
    },
  };
}
