import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { beamDepthEstimate, rectangularBeamInput } from "../../src/lib/models/beam-authoring.ts";
import type { ModelRecord, ModelVersionRecord } from "../../src/lib/api/project-types.ts";
import { beamResultReceipt, type BeamEditor } from "../../src/lib/workbench/beam-editor.ts";
import { beamCheckpointSource } from "../../src/lib/scripting/leselang-beam-checkpoint.ts";
import { resumeBeamAuthoring } from "../../src/lib/scripting/leselang-beam-authoring.ts";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

function fixture(invoke?: (action: string) => unknown) {
  const state = { projectCatalogLoaded: true, projectCatalogReadFailed: false, studyKind: "truss_2d",
    frontendRuntimeMode: "orchestrated_gui", selectedProjectId: "p", selectedModelId: "", selectedVersionId: "",
    loadedModelName: "" };
  const editor: BeamEditor = { job: null, result: null, history: [] };
  const beam = { widthMm: 11, depthMm: 4, spanMm: 105, modulusGPa: 70, clamp: "left" as const, forceN: -2 };
  const record = { project_id: "p", model_id: "m", kind: "beam_1d", payload: { ...rectangularBeamInput(beam) },
    model_schema_version: "kyuubiki.model/v1", inserted_at: "", updated_at: "" };
  const version: ModelVersionRecord = { ...record, version_id: "v1", version_number: 1, name: "Initial version" };
  const model: ModelRecord = { ...structuredClone(record), name: "Beam", latest_version_id: "v1" };
  const job = { job_id: "j1", project_id: "p", model_version_id: "v1", worker_id: "one", progress: 1,
    status: "completed" as const };
  const result = { input: structuredClone(version.payload), nodes: [{}, {}, { id: "right", uy: -0.0003 }],
    max_stress: 7e6, elements: [{}, {}], total_strain_energy: 0.0003 };
  const receipt = beamResultReceipt("p", "m", "v1", beam, { job, result });
  const source = beamCheckpointSource("A new task", "a".repeat(64), receipt);
  const calls: string[] = [];
  let allowed = true;
  const revoke = () => { allowed = false; };
  const host = { surface: "workbench" as const, state: () => state,
    async invoke(action: string) {
      calls.push("write:" + action);
      if (!invoke) throw Error("unexpected write");
      return invoke(action);
    } };
  editor.restart = {
    async fetchModel(id) { calls.push("head:" + id); return { model }; },
    async fetchJob(id) { calls.push("job:" + id); return { job, result }; },
    async openVersion(id, validate, scope) {
      calls.push("version:" + id);
      assert.ok(scope.isCurrent() && scope.ownsFeedback());
      validate(version);
      Object.assign(state, { studyKind: "beam_1d", selectedModelId: "m", selectedVersionId: id });
      editor.history = ["load"];
      editor.beam = rectangularBeamInput(beam);
      scope.onApplied();
      return { ok: true };
    },
    showResult(j, r, name) { calls.push("display"); editor.job = j; editor.result = r; state.loadedModelName = name; },
  };
  const start = (file = source, pin = digest(source)) =>
    resumeBeamAuthoring(host, () => editor, () => allowed, file, pin);
  return { state, editor, model, version, job, result, source, receipt, start, calls, revoke, beam };
}

test("a draft estimate scales only a matching end-load result and never supplies a job receipt", () => {
  const { beam, result } = fixture();
  const original = structuredClone(result);
  assert.deepEqual(beamDepthEstimate(beam, result, 8), { depthMm: 8, tipMm: -0.0375, peakStressMPa: 1.75 });
  assert.deepEqual(result, original);
  for (const depth of [0, -1, Infinity, NaN, Number.MIN_VALUE, Number.MAX_VALUE]) {
    assert.throws(() => beamDepthEstimate(beam, result, depth), /invalid_depth_estimate/);
  }
  assert.throws(() => beamDepthEstimate({ ...beam, forceN: -3 }, result, 8), /result_input_mismatch/);
  assert.throws(() => beamDepthEstimate(beam, { ...result, max_stress: NaN }, 8), /invalid_result/);
});

test("cold open re-reads version and job, never replays setup, and only offers a checked resize", async () => {
  const f = fixture(), paused = await f.start();
  assert.deepEqual(f.calls, ["head:m", "job:j1", "version:v1", "head:m", "display"]);
  assert.equal(f.editor.result, f.result);
  assert.equal(f.state.loadedModelName, f.model.name);
  assert.equal(paused.controls.receipt.read().value, f.receipt);
  assert.throws(() => paused.accept("mismatch"), /handoff_mismatch/);
  const next = paused.accept(f.receipt);
  assert.equal(next.next, "resize");
  assert.throws(() => next.controls("solve"), /stale_stage/);
  assert.throws(() => paused.accept(f.receipt), /stale_handoff/);
  await assert.rejects(f.start(), /clean_editor_required/);
  assert.ok(f.calls.every(x => !x.startsWith("write:")));
});

test("a changed file, wrong digest or noncanonical script cannot reach the library", async () => {
  const f = fixture();
  await assert.rejects(f.start(f.source, digest("other")), /checkpoint_changed/);
  for (const changed of [f.source + "// extension", f.source.replace("gui.observe", "gui.click"),
    f.source.replace("0.5.0", "0.4.0"), f.source.replace("j1", "../j1"), "not a program"]) {
    await assert.rejects(f.start(changed, digest(changed)), /checkpoint_invalid/);
  }
  assert.throws(() => beamCheckpointSource("first\nsecond", "a".repeat(64), f.receipt), /checkpoint_header/);
  assert.deepEqual(f.calls, []);
});

test("reopening never treats the file as the solver's result or a replacement for a missing version", async () => {
  for (const change of ["project", "model", "newer", "job", "worker", "output", "version", "load", "draft"]) {
    const f = fixture();
    if (change === "project") f.state.selectedProjectId = "elsewhere";
    if (change === "model") f.model.project_id = "other";
    if (change === "newer") f.model.latest_version_id = "v2";
    if (change === "job") f.job.job_id = "j2";
    if (change === "worker") f.job.worker_id = "other";
    if (change === "output") f.result.max_stress *= 2;
    if (change === "version") f.version.model_id = "other";
    if (change === "load") (f.version.payload.nodes as { load_y: number }[])[2].load_y = -4;
    if (change === "draft") f.editor.history = ["unsaved"];
    await assert.rejects(f.start(), /beam:/, change);
    assert.equal(f.editor.job, null);
    assert.equal(f.editor.beam, undefined);
    assert.ok(!f.calls.some(x => x === "display" || x.startsWith("write:")));
  }
});

test("ownership loss, a manual edit or another save during restore never attach a stale result", async () => {
  for (const change of ["edit", "owner", "head", "during-load"]) {
    const f = fixture(), io = f.editor.restart!, get = io.fetchModel;
    let reads = 0;
    io.fetchModel = async id => {
      const data = await get(id);
      ++reads;
      if (change === "edit" && reads === 1) f.editor.history = ["edit"];
      if (change === "owner" && reads === 2) f.revoke();
      if (change === "head" && reads === 2) f.model.latest_version_id = "v2";
      if (change === "during-load" && reads === 2) f.editor.beam!.nodes[2].load_y = -6;
      return data;
    };
    await assert.rejects(f.start(), /beam:/, change);
    assert.equal(f.editor.job, null);
    assert.ok(!f.calls.includes("display"));
    if (change === "during-load") assert.equal(f.editor.beam?.nodes[2].load_y, -6);
    if (change === "edit") assert.deepEqual(f.editor.history, ["edit"]);
  }
});

type ResizeControls = {
  depth_mm: { setText(value: string, context: unknown): void };
  change_depth: { click(context: unknown): Promise<void> };
  receipt: { read(): { value: string } };
};

for (const lost of ["model/save", "job/run", null]) {
  const scenario = lost ? "a lost " + lost + " response consumes its grant" : "a successor completes only the four remaining stages";
  test(scenario + " and the first checkpoint cannot resubmit", async () => {
    const writes: string[] = [];
    const f = fixture(action => {
      writes.push(action);
      if (action === "state/replaceBeamModel") {
        f.editor.beam = rectangularBeamInput({ ...f.beam, depthMm: 4.9 });
        f.editor.job = null;
        f.editor.result = null;
        return { ok: true };
      }
      if (action === "model/save") {
        f.model.latest_version_id = "v2";
        if (lost !== action) {
          f.state.selectedVersionId = "v2";
          return { ok: true, versionId: "v2" };
        }
      }
      if (action === "job/run" && lost === null) {
        assert.equal(f.state.selectedVersionId, "v2");
        f.editor.job = { ...f.job, job_id: "j2", model_version_id: "v2" };
        f.editor.result = { ...f.result, input: structuredClone(f.editor.beam),
          nodes: [{}, {}, { id: "right", uy: -0.00015 }], max_stress: 4e6, total_strain_energy: 0.00015 };
        return { ok: true, status: "completed", completion: "terminal", jobId: "j2" };
      }
      assert.equal(action, lost);
      throw Error("response lost after dispatch");
    });
    const next = (await f.start()).accept(f.receipt);
    const ctx = { commit(run: () => void) { run(); } };
    const steps = [
      ["resize", "change_depth", "state/replaceBeamModel"],
      ["save", "save_version", "model/save"],
      ["solve", "solve", "job/run"],
    ] as const;
    for (const [stage, button, action] of steps) {
      assert.equal(next.next, stage);
      const c = next.controls(stage) as ResizeControls & Record<typeof button, ResizeControls["change_depth"]>;
      if (stage === "resize") c.depth_mm.setText("4.9", ctx);
      await c[button].click(ctx);
      assert.ok(!writes.includes(action));
      const proof = c.receipt.read().value;
      const commit = async () => {
        await next.commitPrepared(proof);
        await next.confirm(c.receipt.read().value);
      };
      if (action !== lost) {
        await commit();
        await assert.rejects(next.commitPrepared(proof), /stale_plan/);
        continue;
      }
      await assert.rejects(commit(), /response lost/);
      assert.equal(next.committed, true);
      await assert.rejects(next.commitPrepared(proof), /stale_plan/);
      assert.throws(() => next.controls(stage), /stale_stage/);
      next.close();
      break;
    }
    if (lost === null) {
      assert.equal(next.next, "result");
      const controls = next.controls("result");
      assert.deepEqual(Object.keys(controls), ["receipt"]);
      const text = controls.receipt.read().value;
      const row = JSON.parse(text);
      assert.deepEqual([row.projectId, row.modelId, row.versionId, row.jobId], ["p", "m", "v2", "j2"]);
      assert.deepEqual(row.beam, { ...f.beam, depthMm: 4.9 });
      await next.confirm(text);
      assert.equal(next.next, null);
      assert.throws(() => next.controls("solve"), /stale_stage/);
      next.close();
    }
    assert.deepEqual(writes, steps.slice(0, lost === "model/save" ? 2 : 3).map(s => s[2]));
    const reopened = fixture();
    reopened.model.latest_version_id = f.model.latest_version_id;
    await assert.rejects(reopened.start(f.source, digest(f.source)), /checkpoint_superseded/);
    assert.deepEqual(reopened.calls, ["head:m"]);
  });
}

test("a newer head arriving while the new author thinks blocks the first mutation", async () => {
  const f = fixture(), next = (await f.start()).accept(f.receipt);
  const c = next.controls("resize") as ResizeControls;
  const ctx = { commit(run: () => void) { run(); } };
  c.depth_mm.setText("5.5", ctx);
  f.model.latest_version_id = "v2";
  await c.change_depth.click(ctx);
  await assert.rejects(next.commitPrepared(c.receipt.read().value), /checkpoint_superseded/);
  assert.ok(!f.calls.some(x => x.startsWith("write:")));
  await assert.rejects(c.change_depth.click(ctx), /stale_stage/);
  assert.equal(f.editor.result, f.result);
});

test("a click without receipt cannot change a restored editor; only one matching readback may dispatch", async () => {
  const f = fixture(), next = (await f.start()).accept(f.receipt);
  const ctx = { commit(run: () => void) { run(); } };
  async function plan() {
    const c = next.controls("resize") as ResizeControls;
    c.depth_mm.setText("5.1", ctx);
    await c.change_depth.click(ctx);
    return c.receipt.read().value;
  }
  const old = await plan();
  assert.equal(JSON.parse(old).status, "prepared");
  await assert.rejects(next.confirm(old), /missing_receipt/);
  await assert.rejects(next.commitPrepared("true"), /stale_plan/);
  const current = await plan();
  assert.notEqual(current, old);
  await assert.rejects(next.commitPrepared(old), /stale_plan/);
  assert.equal(next.committed, false);
  assert.equal(f.editor.result, f.result);
  assert.ok(!f.calls.some(x => x.startsWith("write:")));
  // The fake host rejects the one authorized invocation.
  const request = next.commitPrepared(current);
  await assert.rejects(next.commitPrepared(current), /stale_plan/);
  await assert.rejects(request, /unexpected write/);
  assert.deepEqual(f.calls.filter(x => x.startsWith("write:")), ["write:state/replaceBeamModel"]);
});
