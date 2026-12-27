import assert from "node:assert/strict";
import test from "node:test";
import { guidedBeam } from "../../../desktop-shared/src/beam-mission.ts";
import type { BeamEditor } from "../../src/lib/workbench/beam-editor.ts";
import { createGuidedBeamAuthoring, type BeamStage } from "../../src/lib/scripting/beam-authoring-session.ts";
import { createBeamAuthoring } from "../../src/lib/scripting/leselang-beam-authoring.ts";
import { currentBeamReadout, driveBeamEditor } from "../../src/lib/scripting/guided-beam-run.ts";
import { beamMeasurements, beamScalar, matchesRectangularBeam, rectangularBeamInput } from "../../src/lib/models/beam-authoring.ts";

const commit = { commit: (fn: () => void) => fn() };
const beam = { spanMm: 200, widthMm: 12, depthMm: 4, modulusGPa: 69, clamp: "left" as const, forceN: -3 };

function fixture() {
  const state = {
    frontendRuntimeMode: "orchestrated_gui", projectCatalogLoaded: true, projectCatalogReadFailed: false,
    projectCount: 0, selectedProjectId: "", selectedModelId: "", selectedVersionId: "", studyKind: "truss_2d",
  };
  const editor: BeamEditor = { job: null, result: null, history: [] };
  let allowed = true;
  let version = 0;
  const calls: string[] = [];
  const host = {
    surface: "workbench" as const, state: () => state,
    async invoke(id: string, payload?: unknown): Promise<unknown> {
      calls.push(id);
      if (id === "project/create") {
        state.projectCount++;
        state.selectedProjectId = "p";
        return { ok: true, projectId: "p" };
      }
      if (id === "state/replaceBeamModel") {
        editor.beam = payload as BeamEditor["beam"];
        editor.job = null;
        editor.result = null;
        editor.history = [...editor.history, id];
        state.studyKind = "beam_1d";
        return { ok: true };
      }
      if (id === "model/save") {
        assert.equal((payload as { expected_version_id?: string }).expected_version_id,
          state.selectedVersionId || undefined);
        state.selectedModelId = "m";
        state.selectedVersionId = "v" + ++version;
        return { ok: true, modelId: "m", versionId: state.selectedVersionId };
      }
      if (id === "job/run") {
        editor.job = { status: "completed", project_id: "p", model_version_id: state.selectedVersionId,
          job_id: "job" + version, worker_id: "test", progress: 1 };
        editor.result = { input: structuredClone(editor.beam), nodes: [{}, {}, { id: "right", uy: -0.001 }],
          elements: [{}, {}], max_stress: 1e7, total_strain_energy: 0.0015 };
        return { ok: true, status: "completed", completion: "terminal", jobId: editor.job.job_id };
      }
      throw Error("unexpected action: " + id);
    },
  };
  const open = () => createBeamAuthoring(host, () => editor, () => allowed);
  return { state, editor, calls, host, open, revoke() { allowed = false; } };
}

type Session = ReturnType<typeof createBeamAuthoring>;
type Card = Record<string, {
  read(): { value: string; enabled: boolean };
  setText(value: string, ctx: typeof commit): void;
  click(ctx: typeof commit): Promise<void>;
}>;
function fill(s: Session, stage: BeamStage, fields: Record<string, string> = {}) {
  const controls = s.controls(stage) as Card;
  for (const [name, value] of Object.entries(fields)) controls[name].setText(value, commit);
  return controls;
}
async function step(s: Session, stage: BeamStage, button: string, fields?: Record<string, string>) {
  const c = fill(s, stage, fields);
  assert.ok(c[button].read().enabled);
  await c[button].click(commit);
  assert.equal(s.committed, false);
  await s.commitPrepared(c.receipt.read().value);
  await s.confirm(c.receipt.read().value);
}
async function build(s: Session) {
  await step(s, "project", "create_project", { project_name: "Blank" });
  await step(s, "section", "define_section", { width_mm: "12", depth_mm: "4" });
  await step(s, "geometry", "build_beam", { span_mm: "200", modulus_gpa: "69" });
}
async function prepare(s: Session) {
  await build(s);
  await step(s, "support", "apply_support", { end: "left", fix_y: "yes", fix_rz: "yes" });
  await step(s, "load", "apply_load", { end: "right", force_n: "-3" });
  await step(s, "save", "save_version");
}

test("beam cards cannot take over a populated, unresolved or changed workspace", async () => {
  for (const changed of [{ projectCatalogLoaded: false }, { projectCatalogReadFailed: true },
    { projectCount: 1 }, { selectedVersionId: "v" }, { frontendRuntimeMode: "agent" }]) {
    const f = fixture();
    Object.assign(f.state, changed);
    assert.throws(f.open, /blank_workspace/);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture(), s = f.open();
  assert.throws(() => fill(s, "solve"), /stale_stage/);
  const c = fill(s, "project", { project_name: "Blank" });
  f.revoke();
  await assert.rejects(c.create_project.click(commit), /stale/);
  assert.deepEqual(f.calls, []);
});

test("guided beam may start beside saved projects but cannot adopt any selection or draft", async () => {
  for (const changed of [{ projectCount: -1 }, { projectCount: 0.5 }, { selectedProjectId: "existing" },
    { selectedModelId: "other" }, { selectedVersionId: "v1" }, { projectCatalogReadFailed: true }]) {
    const f = fixture();
    Object.assign(f.state, changed);
    assert.throws(() => createGuidedBeamAuthoring(f.host, () => f.editor, () => true), /blank_workspace/);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture();
  f.state.projectCount = 14;
  f.editor.beam = rectangularBeamInput(beam);
  assert.throws(() => createGuidedBeamAuthoring(f.host, () => f.editor, () => true), /blank_workspace/);
  delete f.editor.beam;
  const session = createGuidedBeamAuthoring(f.host, () => f.editor, () => true);
  await session.commit("project", { project_name: "Independent" });
  assert.equal(f.state.projectCount, 15);
  assert.equal(f.state.selectedProjectId, "p");
  await assert.rejects(session.commit("project", { project_name: "Duplicate" }), /stale_stage/);
  assert.deepEqual(f.calls, ["project/create"]);
  session.close();
});

test("guided authoring exposes no script handoff or preparable writes, and follows the Hub stages", async () => {
  const f = fixture();
  const session = createGuidedBeamAuthoring(f.host, () => f.editor, () => true);
  assert.deepEqual(Object.keys(session).sort(), ["close", "commit", "isCurrent", "next"]);
  const fields: Partial<Record<BeamStage, Record<string, string>>> = {
    project: { project_name: "Independent" }, section: { width_mm: "12", depth_mm: "4" },
    geometry: { span_mm: "200", modulus_gpa: "69" }, support: { end: "left", fix_y: "yes", fix_rz: "yes" },
    load: { end: "right", force_n: "-3" }, resize: { depth_mm: "5.2" },
  };
  const jobs = [];
  for (const step of guidedBeam.stages) {
    if (step === "decision") {
      assert.equal(session.next, "resize");
      assert.equal(jobs.length, 1);
      continue;
    }
    assert.equal(session.next, step);
    const receipt = await session.commit(step, fields[step] ?? {});
    if (step === "result") jobs.push(JSON.parse(receipt).jobId);
  }
  assert.deepEqual(jobs, ["job1", "job2"]);
  assert.equal(session.next, null);
  session.close();
  assert.equal(session.isCurrent(), false);
  await assert.rejects(session.commit("project", { project_name: "Duplicate" }), /stale_stage/);
  assert.equal(f.calls.filter(id => id === "project/create").length, 1);
});

test("guided V1 sends the confirmed reading once, then requests a decision without resending the payload", async () => {
  const { state, editor, host, calls } = fixture();
  const invoke = host.invoke;
  const revisions = new Map<string, Record<string, unknown>>();
  host.invoke = async (id, payload) => {
    const reply = await invoke(id, payload);
    if (id === "model/save") revisions.set(state.selectedVersionId, structuredClone({ ...editor.beam }));
    if (id === "job/run") {
      const depth = state.selectedVersionId === "v1" ? 4 : 4.9;
      const uy = -3 * 200 ** 3 / (3 * 69000 * depth ** 3) / 1000;
      editor.result = { input: structuredClone(editor.beam), nodes: [{}, {}, { id: "right", uy }],
        elements: [{}, {}], max_stress: 300e6 / depth ** 2, total_strain_energy: -1.5 * uy };
    }
    return reply;
  };
  const record = () => ({ project_id: "p", model_id: "m", name: "Beam", kind: "beam_1d",
    inserted_at: "", updated_at: "", model_schema_version: "1", payload: revisions.get(state.selectedVersionId)! });
  const confirmed: string[] = [];
  const rows = await driveBeamEditor({
    forceN: -3, host, editor: () => editor, valid: () => true,
    async readModel() { return { model: { ...record(), latest_version_id: state.selectedVersionId } }; },
    async readVersion(id) {
      assert.equal(id, state.selectedVersionId);
      return { version: { ...record(), version_id: id, version_number: Number(id.slice(1)) } };
    },
    async readJob(id) {
      assert.ok(editor.job);
      assert.equal(id, editor.job.job_id);
      return { job: editor.job, result: editor.result };
    },
    async focus() {}, async checkpoint() {}, pending() {},
    async beforeDispatch(check) { await check?.(); },
    show(progress) {
      if (progress.step === "result" && progress.phase === "confirmed") {
        confirmed.push(progress.readings.at(-1)!.jobId);
      }
    },
    async decide(...args: unknown[]) {
      assert.deepEqual(confirmed, ["job1"]);
      assert.deepEqual(args, [], "the default editor port sends a typed decide message, not raw readings");
      return { depth_mm: 4.9 };
    },
  });
  assert.deepEqual(confirmed, ["job1", "job2"]);
  assert.deepEqual(rows.map(r => [r.versionId, r.depthMm]), [["v1", 4], ["v2", 4.9]]);
  assert.equal(calls.filter(id => id === "job/run").length, 2);
});

test("manual handback never labels an old result as the new load or a different project version", async () => {
  const f = fixture(), s = f.open();
  await prepare(s);
  await step(s, "solve", "solve");
  const state = { ...f.editor, projectId: "p", versionId: "v1" };
  const original = currentBeamReadout("p", state);
  assert.ok(original && "jobId" in original && original.jobId === "job1");
  assert.equal(currentBeamReadout("other", state), undefined);
  for (const changed of [{ versionId: "v2" }, { versionId: null }, { job: null }, { result: null },
    { job: { ...state.job!, has_result: false } },
    { beam: rectangularBeamInput({ ...beam, forceN: -5 }) }]) {
    const current = currentBeamReadout("p", { ...state, ...changed });
    assert.ok(current && !("jobId" in current));
    assert.equal(current.forceN, "beam" in changed ? -5 : -3);
  }
});

test("fields are local, single-use and bounded; no old grant or empty readback advances the session", async () => {
  const f = fixture(), s = f.open();
  const c = fill(s, "project");
  assert.equal(c.create_project.read().enabled, false);
  c.project_name.setText("Blank", commit);
  assert.throws(() => c.project_name.setText("Other", commit), /invalid_field/);
  const current = fill(s, "project", { project_name: "Blank" });
  await assert.rejects(c.create_project.click(commit), /stale/);
  const before = current.receipt.read().value;
  await current.create_project.click(commit);
  assert.deepEqual(f.calls, []);
  await assert.rejects(s.confirm(before), /missing_receipt/);
  await assert.rejects(current.create_project.click(commit), /stale/);
  await s.commitPrepared(current.receipt.read().value);
  await s.confirm(current.receipt.read().value);
  assert.throws(() => current.receipt.read(), /stale/);
  const invalid = fill(s, "section", { width_mm: "12", depth_mm: "4mm" });
  await assert.rejects(invalid.define_section.click(commit), /invalid/);
  assert.equal(s.committed, false);
  await step(s, "section", "define_section", { width_mm: "12", depth_mm: "4" });
  assert.equal(f.editor.beam, undefined);
  assert.deepEqual(f.calls, ["project/create"]);
});

test("new projects stay uncommitted until the host accepts this exact script receipt", async () => {
  const f = fixture(), s = f.open();
  const first = fill(s, "project", { project_name: "Ignored" });
  await first.create_project.click(commit);
  const stale = first.receipt.read().value;
  assert.equal(JSON.parse(stale).status, "prepared");
  await assert.rejects(s.confirm(stale), /missing_receipt/);
  const second = fill(s, "project", { project_name: "Authorized" });
  await second.create_project.click(commit);
  const proof = second.receipt.read().value;
  await assert.rejects(s.commitPrepared(stale), /stale_plan/);
  await assert.rejects(s.commitPrepared("true"), /stale_plan/);
  assert.deepEqual(f.calls, []);
  const started = s.commitPrepared(proof);
  await assert.rejects(s.commitPrepared(proof), /stale_plan/);
  await started;
  await s.confirm(second.receipt.read().value);
  assert.deepEqual(f.calls, ["project/create"]);
});

test("takeover after a script prepares a solve invalidates the receipt without dispatching", async () => {
  const f = fixture(), s = f.open();
  await prepare(s);
  const submit = fill(s, "solve");
  await submit.solve.click(commit);
  const proof = submit.receipt.read().value;
  f.revoke();
  await assert.rejects(s.commitPrepared(proof), /stale_plan/);
  assert.equal(s.committed, false);
  assert.equal(f.calls.includes("job/run"), false);
});

test("manual edits and a lost write acknowledgement stop progress without replay or rollback", async () => {
  const f = fixture(), s = f.open();
  await build(s);
  const manual = rectangularBeamInput({ ...beam, widthMm: 22 });
  const c = fill(s, "support", { end: "left", fix_y: "yes", fix_rz: "yes" });
  f.editor.beam = manual;
  await assert.rejects(c.apply_support.click(commit), /stale/);
  assert.equal(f.editor.beam, manual);
  assert.equal(f.calls.length, 2);
  const fresh = fixture(), t = fresh.open();
  await prepare(t);
  let submitted = 0;
  fresh.host.invoke = async () => { submitted++; throw null; };
  const submit = fill(t, "solve");
  await submit.solve.click(commit);
  assert.equal(submitted, 0);
  await t.commitPrepared(submit.receipt.read().value);
  await assert.rejects(t.confirm(submit.receipt.read().value), /unconfirmed/);
  assert.equal(t.committed, true);
  assert.throws(() => t.controls("solve"), /stale/);
  await assert.rejects(submit.solve.click(commit), /stale/);
  assert.equal(submitted, 1);
});

test("invalid restraints or a load on the clamped node never change the model", async () => {
  const f = fixture(), s = f.open();
  await build(s);
  const invalid = fill(s, "support", { end: "left", fix_y: "yes", fix_rz: "no" });
  await assert.rejects(invalid.apply_support.click(commit), /full_clamp/);
  await step(s, "support", "apply_support", { end: "left", fix_y: "yes", fix_rz: "yes" });
  const load = fill(s, "load", { end: "left", force_n: "-3" });
  await assert.rejects(load.apply_load.click(commit), /load_on_clamp/);
  assert.equal(f.calls.length, 3);
  assert.ok(f.editor.beam?.nodes.every(n => n.load_y === 0));
});

test("two solves require two versions, distinct results and explicit readback", async () => {
  const f = fixture(), s = f.open();
  await prepare(s);
  assert.ok(matchesRectangularBeam(beam, f.editor.beam));
  for (const n of [1, 2]) {
    await step(s, "solve", "solve");
    await assert.rejects(s.confirm(""), /missing_receipt/);
    assert.throws(() => s.controls("save"), /stale/);
    const c = fill(s, "result");
    assert.deepEqual(Object.keys(c), ["receipt"]);
    const result = c.receipt.read().value;
    assert.equal(JSON.parse(result).versionId, "v" + n);
    assert.equal(JSON.parse(result).jobId, "job" + n);
    await s.confirm(result);
    if (n === 1) {
      for (const value of ["4", "4.12", "7.1", "1e1"]) {
        const invalid = fill(s, "resize", { depth_mm: value });
        await assert.rejects(invalid.change_depth.click(commit), /beam:/);
      }
      await step(s, "resize", "change_depth", { depth_mm: "5.2" });
      assert.ok(matchesRectangularBeam({ ...beam, depthMm: 5.2 }, f.editor.beam));
      assert.equal(f.editor.result, null);
      await step(s, "save", "save_version");
    }
  }
  assert.equal(s.next, null);
  assert.equal(f.calls.filter(x => x === "job/run").length, 2);
  assert.throws(() => s.controls("project"), /stale/);
});

test("non-decimal fields, wrong input, wrong displacement sign and nonfinite energy never pass", () => {
  for (const x of ["0", "-0", "-2", " 4", "4mm", "nan", "4e2", "Infinity"]) assert.throws(() => beamScalar(x));
  const input = rectangularBeamInput(beam);
  const result = { input, nodes: [{}, {}, { id: "right", uy: 0.003 }], elements: [{}, {}],
    max_stress: 1e7, total_strain_energy: 0.001 };
  assert.throws(() => beamMeasurements(beam, result), /invalid_result/);
  result.nodes[2].uy = -0.003;
  assert.equal(beamMeasurements(beam, result).tipMm, -3);
  assert.throws(() => beamMeasurements(beam, { ...result, total_strain_energy: NaN }), /invalid_result/);
  input.nodes[2].load_y = -6;
  assert.throws(() => beamMeasurements(beam, result), /input_mismatch/);
});

async function solved() {
  const f = fixture(), first = f.open();
  await prepare(first);
  await step(first, "solve", "solve");
  const read = fill(first, "result");
  const observed = read.receipt.read().value;
  await first.confirm(observed);
  return { ...f, first, observed };
}

test("handoff transfers one confirmed job once, never an old writer or an old close", async () => {
  const { first, observed, calls } = await solved();
  const before = [...calls];
  const frozen = first.handoff();
  assert.equal(first.next, null);
  assert.throws(() => first.controls("resize"), /expired_owner/);
  assert.deepEqual(Object.keys(frozen.controls), ["receipt"]);
  assert.equal(frozen.controls.receipt.read().value, observed);
  assert.throws(() => frozen.accept(observed.replace("job1", "other")), /handoff_mismatch/);
  const second = frozen.accept(observed);
  first.close();
  frozen.close();
  assert.equal(second.next, "resize");
  assert.throws(() => second.handoff(), /not_ready/);
  assert.throws(() => first.handoff(), /not_ready/);
  assert.throws(() => frozen.controls.receipt.read(), /stale_handoff/);
  assert.throws(() => frozen.accept(observed), /stale_handoff/);
  for (const old of ["project", "geometry", "support", "load", "save", "solve", "result"] as const) {
    assert.throws(() => second.controls(old), /stale_stage/);
  }
  assert.deepEqual(calls, before);
  await step(second, "resize", "change_depth", { depth_mm: "5" });
  await assert.rejects(first.confirm(""), /missing_receipt/);
  await step(second, "save", "save_version");
  await step(second, "solve", "solve");
  const result = fill(second, "result").receipt.read().value;
  assert.equal(JSON.parse(result).versionId, "v2");
  await second.confirm(result);
  assert.equal(second.next, null);
  assert.deepEqual(calls.slice(before.length), ["state/replaceBeamModel", "model/save", "job/run"]);
});

test("a pending solve, unread result, or started edit cannot be transferred", async () => {
  const f = fixture(), s = f.open();
  await prepare(s);
  assert.throws(() => s.handoff(), /not_ready/);
  const submit = fill(s, "solve");
  await submit.solve.click(commit);
  await s.commitPrepared(submit.receipt.read().value);
  assert.throws(() => s.handoff(), /not_ready/);
  await s.confirm(submit.receipt.read().value);
  const c = fill(s, "result");
  assert.throws(() => s.handoff(), /not_ready/);
  await s.confirm(c.receipt.read().value);
  fill(s, "resize", { depth_mm: "5" });
  assert.throws(() => s.handoff(), /not_ready/);
});

test("model or job drift while a handoff is paused requires reconciliation, never an automatic retry", async () => {
  for (const change of ["manual", "job", "version", "endpoint", "result", "input", "closed"]) {
    const { first, state, editor, revoke, observed, calls } = await solved();
    const before = [...calls], paused = first.handoff();
    if (change === "manual") editor.beam = rectangularBeamInput({ ...beam, forceN: -5 });
    if (change === "job") editor.job!.job_id = "unrelated";
    if (change === "version") state.selectedVersionId = "other";
    if (change === "endpoint") revoke();
    if (change === "result") (editor.result as { max_stress: number }).max_stress *= 2;
    if (change === "input") editor.beam!.nodes[2].load_y = -10;
    if (change === "closed") paused.close();
    assert.throws(() => paused.accept(observed), /beam:/, change);
    assert.deepEqual(calls, before);
  }
});

test("a successor cannot overwrite a draft or changed result while deciding on the first edit", async () => {
  for (const change of ["draft", "worker", "output", "job-status"]) {
    const { first, editor, observed, calls } = await solved();
    const before = [...calls];
    const next = first.handoff().accept(observed);
    const controls = fill(next, "resize", { depth_mm: "5.5" });
    if (change === "draft") editor.beam!.nodes[2].load_y = -5;
    if (change === "worker") editor.job!.worker_id = "other";
    if (change === "output") (editor.result as { max_stress: number }).max_stress *= 2;
    if (change === "job-status") editor.job!.status = "failed";
    await assert.rejects(controls.change_depth.click(commit), /beam:/, change);
    assert.equal(editor.beam?.nodes[2].load_y, change === "draft" ? -5 : -3);
    assert.equal(next.committed, false);
    assert.deepEqual(calls, before);
  }
});
