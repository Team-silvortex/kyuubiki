import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
  checkpointPrograms, dataProgram, type FinishBudget, type Program,
} from "../../../desktop-shared/src/harness-checkpoint.ts";
import type { RecordOfTrial } from "../../../desktop-shared/src/harness-decision.ts";
import { solverInput } from "../../../desktop-shared/src/harness-tools.ts";
import type { Reply, Request, Scope } from "../../../desktop-shared/src/lese-bridge.ts";
import { readHandoff, type Handoff } from "../../../desktop-shared/src/lese-handoff.ts";
import { emptyProjectLese, leseInventory, newLeseGuid, type ProjectLese } from "../../src/lib/projects/project-lese.ts";
import { harnessEditorSession, type HarnessEditor } from "../../src/lib/scripting/harness-editor-session.ts";
import { checkpointStore } from "../../src/lib/scripting/harness-project-checkpoint.ts";
import { driveHarness, type HarnessProgress } from "../../src/lib/scripting/harness-run.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { createProjectScriptService } from "../../src/lib/workbench/project-script-service.ts";
import { createStudyArchive } from "../../src/lib/workbench/study-archive.ts";
import { createStudyControl } from "../../src/lib/workbench/study-control.ts";

const methods = ["solve_truss_3d"];
const agents = ["fixture"];
const budget = { priorAttempts: 9, ceiling: 10 };
const call = { round: 10, ms: 23, status: 200, tokens: { input: 30, output: 10 } };
const finish = { name: "Study-finish.lese", source: "opaque finish" };
const digest = (files: Program[]) => createHash("sha256").update(JSON.stringify(files)).digest("hex");
type Controls = Parameters<typeof driveHarness>[1];
type Patch = { base_revision: number; lese: ProjectLese; append_heads: object[] };

// Same synthetic receipt shape as harness-finish-checkpoint. Even trial six
// has an old inspection; it cannot witness the selection in this new editor.
function row(n: number): RecordOfTrial {
  return {
    trial: n, base: n - 1, label: "Example " + n, projectId: "example", workerId: "rust-agent-rpc@fixture",
    modelId: "m" + n, versionId: "v" + n, jobId: "j" + n,
    input: {
      tool: methods[0],
      nodes: [
        [0, 0, 0, true, true, true, 0, 0, 0],
        [1, 0, 0, true, true, true, 0, 0, 0],
        [0, 1, 0, false, false, true, 0, -n, 0],
      ],
      members: [[0, 2, 1, 100], [1, 2, 1, 100]],
    },
    metrics: { max_displacement: n / 1000, max_stress: n },
    readings: [[0, 0, 0], [0, 0, 0], [0, -n / 1000, 0]],
    inspect: ["select_loads", "view_iso", "focus"], inspected: ["select_loads", "view_iso", "focus"],
  };
}

function records(r: RecordOfTrial) {
  const payload = solverInput(r.input);
  const common = { model_id: r.modelId, project_id: r.projectId, kind: "truss_3d", name: r.label,
    model_schema_version: "fixture", inserted_at: "", updated_at: "", payload };
  const ids = { job_id: r.jobId, project_id: r.projectId, model_version_id: r.versionId };
  const result = {
    input: { ...payload, ...ids }, ...r.metrics,
    nodes: payload.nodes.map((node, index) => {
      const [ux, uy, uz] = r.readings[index];
      return { ...node, index, ux, uy, uz };
    }),
    elements: payload.elements.map((element, index) => ({ ...element, index, length: 1,
      strain: r.trial / 100, stress: r.trial, axial_force: r.trial })),
  };
  return {
    model: { ...common, latest_version_id: r.versionId, latest_version_number: 1 },
    version: { ...common, version_id: r.versionId, version_number: 1 },
    job: { ...ids, worker_id: r.workerId, status: "completed" as const, progress: 100, has_result: true },
    result,
  };
}

function repository(amended = false) {
  const rows = [1, 2, 3, 4, 5, 6].map(row);
  const files = checkpointPrograms({
    model: "original", goal: "Maximum displacement at most 7 mm. Run at least 6 trials.",
    history: rows.slice(0, 3), usage: [1, 2, 3, 4, 5].map(round => ({ round, status: 200, ms: 1 })),
  }, { activate: "activate", observe: "observe" }, ["a", "b", "c"]);
  const ref = { projectId: rows[0].projectId, digest: digest(files) };
  const change = { metric: "max_displacement", unit: "mm", limit: 7, next: 5 };
  files.push(
    dataProgram("Study-resumed.lese", { claim: newLeseGuid(), after: 3, ...(amended && { digest: ref.digest, change }) }),
    { name: "Study-next-activate.lese", source: "continue" },
    { name: "Study-next-observe.lese", source: "read" },
  );
  for (const r of rows.slice(3)) files.push(
    { name: "Study-trial-" + r.trial + ".lese", source: "opaque " + r.trial },
    dataProgram("Study-receipt-" + r.trial + ".lese", r),
  );
  const lese = emptyProjectLese();
  lese.scripts = files.map(p => ({ ...p, guid: newLeseGuid() }));
  lese.bindings = lese.scripts.map(s => ({ script_guid: s.guid, model_id: null }));
  const reads = rows.map(records);
  // The export and per-job reads must disagree independently, not share references.
  const bundle = {
    project: { project_id: ref.projectId },
    models: reads.map(r => structuredClone(r.model)).reverse(),
    model_versions: reads.map(r => structuredClone(r.version)),
    jobs: reads.map(r => structuredClone(r.job)),
    results: reads.map(r => ({ job_id: r.job.job_id, result: structuredClone(r.result) })).reverse(),
  };
  const db = {
    rows, ref, files, reads, bundle, digest: digest(files),
    snapshot: { project_id: ref.projectId, revision: 5, lese },
    appendHeads: true, patches: [] as Patch[], loseReplyAt: 0, async beforeWrite() {},
  };
  // Only the transport is in memory. Exercise the actual append_heads request
  // and response parser, including verification after a successful CAS.
  const scripts = createProjectScriptService(async (path, init) => {
    if (path === "/api/v1/project-asset-formats")
      return { lese: lese.schema_version, lese_expected_heads: true, ...(db.appendHeads && { lese_append_heads: true }) };
    assert.equal(path, "/api/v1/projects/example/lese");
    if (init?.method === "PATCH") {
      const patch: Patch = JSON.parse(String(init.body));
      db.patches.push(patch);
      await db.beforeWrite();
      if (patch.base_revision !== db.snapshot.revision) throw Error("revision conflict");
      const heads = bundle.models.map(m => ({ model_id: m.model_id, version_id: m.latest_version_id })).reverse();
      if (!isDeepStrictEqual(patch.append_heads, heads)) throw Error("head conflict");
      db.snapshot = { project_id: ref.projectId, revision: patch.base_revision + 1, lese: patch.lese };
      if (db.loseReplyAt === db.snapshot.revision) throw Error("lost acknowledgement");
    } else assert.equal(init?.method, "GET");
    return { script_set: structuredClone(db.snapshot) };
  }, () => () => true);
  const archive = createStudyArchive(scripts, async id => {
    assert.equal(id, ref.projectId);
    return structuredClone({ ...bundle, lese: db.snapshot.lese });
  });
  return Object.assign(db, { archive });
}

// Model only the read-only peer's packets. The real registered visit supplies
// the target and the value, and verifies the trace independently of that value.
function* observation(scope: Scope, inventoryOnly: boolean): Generator<object, object, Reply> {
  let id = 0;
  function effect(operation: Request["operation"], args = {}) {
    return { op: "effect", request: { ...scope, transport_version: 1, request_id: ++id,
      operation, arguments: args, budget_ms: 1000 } };
  }
  yield effect("gui.list");
  const target = (yield effect("gui.find", { name: "receipt" })).value;
  yield effect("gui.observe", { target });
  let observed: Reply | undefined;
  if (!inventoryOnly) {
    const found = yield effect("gui.find", { name: "receipt" });
    observed = yield effect("gui.observe", { target: found.value });
  }
  const last = yield effect("gui.observe", { target });
  return { op: "observed", result: ((observed ?? last).value as { value: string }).value };
}

type Repository = ReturnType<typeof repository>;
function visit(db: Repository, selection = 6, allowance: FinishBudget = budget) {
  const context = createWorkbenchProjectContext({ projectId: null, modelId: null, versionId: null });
  const state = {
    active: true, inventoryOnly: false, approve: true, staleInventory: false,
    reservation: { digest: db.digest, model: "fixture", ...allowance },
    decision: { action: "finish", selection, note: "chosen" }, call: { ...call },
    onRequest: (_type: string) => {},
  };
  let now = 0;
  const control = createStudyControl({ now: () => now, async wait(ms) { now += ms; } }, "expired");
  control.start(() => state.active);
  const requests: string[] = [], displayed: string[] = [], jobs: string[] = [], inventories: number[] = [];
  const messages: object[] = [], progress: HarnessProgress[] = [];
  let mesh: unknown = null;
  const editor: HarnessEditor = {
    context, history: [], pristine: true, job: null, result: null, mesh: () => mesh,
    resetActiveResult() { Object.assign(editor, { job: null, result: null }); },
    importModel(parsed, saved) {
      assert.ok(saved, "only persisted displays are allowed");
      assert.equal(parsed.kind, "truss_3d");
      const { version, job, result } = saved;
      displayed.push(job.job_id);
      context.update({ projectId: version.project_id, modelId: version.model_id, versionId: version.version_id });
      mesh = parsed.model;
      Object.assign(editor, { job, result, pristine: false, history: [job] });
    },
  };
  let handoff: Handoff;
  let packets: ReturnType<typeof observation>;
  const controls: Controls = {
    ...control, editor: () => editor,
    snapshot() {
      const { projectId, modelId, versionId } = context.current();
      return { selectedProjectId: projectId, selectedModelId: modelId, selectedVersionId: versionId,
        hasResult: !!editor.result, studyKind: mesh ? "truss_3d" : "axial_bar_1d",
        frontendRuntimeMode: "orchestrated_gui", memberDraftNodeIndices: [] as number[],
        truss3dLinkMode: false, truss3dBoxSelectMode: false } as ReturnType<Controls["snapshot"]>;
    },
    show(event) { control.requireActive(); progress.push(event); },
    send(event) { control.requireActive(); messages.push(event); },
    superseded() { state.active = false; },
    async studyPool() { return [{ id: agents[0], host: "127.0.0.1", port: 12345 }]; },
    async readModel(id) {
      return { model: structuredClone(db.reads.find(r => r.model.model_id === id)!.model) };
    },
    async readVersion(id) {
      return { version: structuredClone(db.reads.find(r => r.version.version_id === id)!.version) };
    },
    async readJob(id) {
      jobs.push(id);
      const { job, result } = db.reads.find(r => r.job.job_id === id)!;
      // guidedReads declares a beam envelope, but the editor validates the actual kind.
      return structuredClone({ job, result }) as unknown as Awaited<ReturnType<Controls["readJob"]>>;
    },
    host: {
      surface: "workbench", state: () => null,
      async invoke(action, payload) {
        const projectId = db.ref.projectId;
        if (action === "model/listPendingSaves") return { ok: true, action, pending: [] };
        if (action === "project/select") {
          assert.deepEqual(payload, { projectId });
          context.selection.setSelectedProjectId(projectId);
          return { ok: true, action, projectId };
        }
        assert.equal(action, "project/listScripts", "no create, save or run during recovery");
        const { revision, lese } = db.snapshot;
        inventories.push(revision);
        return { ok: true, action, projectId, revision: state.staleInventory ? revision - 1 : revision,
          scripts: leseInventory(lese) };
      },
    },
    async decide(request) {
      control.requireActive();
      assert.ok(request);
      const { type } = request;
      requests.push(type);
      state.onRequest(type);
      switch (type) {
        case "restore":
          assert.deepEqual(request.programs, db.files);
          return true;
        case "reserve":
          handoff = readHandoff({ ...(request.offer as object), schema_version: 1, profile: "lese.handoff",
            source: { host: "hub", object: "installer_inspection", instance: "fixture", visit: "one", revision: "1" },
            source_task: "inspect_services", target_task: "build_harness", input: "pool",
            value: JSON.stringify(request.peers) });
          return handoff;
        case "claim":
          assert.equal(request.id, handoff.id);
          return structuredClone(handoff);
        case "reserveDecision":
          assert.equal(request.count, 6);
          return state.reservation;
        case "decide": {
          assert.equal(request.count, 6);
          assert.deepEqual(inventories, [6]);
          const { revision, ...receipt } = request.reservation as { revision: number; claim: string };
          assert.equal(revision, 6);
          assert.deepEqual({ ...state.reservation, claim: receipt.claim }, receipt);
          assert.equal(db.snapshot.lese.scripts[15].source, dataProgram("Study-decision.lese", receipt).source);
          return state.decision;
        }
        case "script":
          assert.equal(request.stage, "selection");
          packets = observation(request.scope as Scope, state.inventoryOnly);
          return packets.next().value;
        case "reply": {
          const reply = request.reply as Reply;
          assert.equal(reply.status, "ok");
          return packets.next(reply).value;
        }
        case "authorize": {
          assert.equal(request.stage, "selection");
          const { trial, projectId, modelId, versionId, jobId, workerId } = db.rows[selection - 1];
          assert.deepEqual(JSON.parse(String(request.observation)), { trial, projectId, modelId, versionId, jobId, workerId });
          assert.equal(editor.job?.job_id, jobId);
          return state.approve;
        }
        case "finalArchive":
        case "finalSaved":
          assert.deepEqual(request, { type, selection, count: 6 });
          return type === "finalArchive" ? { programs: [finish], call: state.call } : true;
        default: assert.fail("unexpected request: " + type);
      }
    },
  };
  const run = () => driveHarness({
    methods, limits: {}, rules: undefined, handoff: { resume: db.ref, finish: allowance },
  }, controls, {
    signal: control.signal, archive: () => db.archive, inspect(value) { assert.equal(value, true); },
    openInspection() { assert.fail("never replay a prior inspection"); },
  });
  const writer = () => checkpointStore(controls, harnessEditorSession(controls, async () => {}, agents),
    methods, agents, db.archive, allowance);
  return { run, writer, control, state, context, requests, jobs, displayed, inventories, messages, progress };
}

for (const selection of [6, 2]) {
  test("finish-only: re-read all six, reserve once and confirm displayed trial " + selection, async () => {
    const db = repository();
    const original = structuredClone(db.snapshot.lese);
    const v = visit(db, selection);
    const ids = db.rows.map(r => r.jobId);
    const reads = new Map<string, string[]>();
    v.state.onRequest = type => reads.set(type, v.jobs.slice());
    await v.run();
    assert.deepEqual(reads.get("restore"), ids);
    assert.deepEqual(reads.get("script"), [...ids, ...ids]);
    assert.deepEqual(reads.get("finalArchive"), [...ids, ...ids, ...ids]);
    assert.deepEqual(v.displayed, selection === 6 ? ["j6"] : ["j6", "j2"]);
    assert.deepEqual(v.requests.filter(t => t !== "reply"), [
      "restore", "reserve", "claim", "reserveDecision", "decide", "script", "authorize", "finalArchive", "finalSaved",
    ]);
    assert.deepEqual(v.inventories, [6, 7]);
    assert.equal(v.control.outstanding, null);
    assert.deepEqual(v.messages, []);
    assert.equal(v.progress.at(-1)?.selected, selection);
    assert.deepEqual(v.progress.at(-1)?.rows, db.rows);
    assert.deepEqual(db.patches.map(p => p.base_revision), [5, 6]);
    for (const patch of db.patches) {
      assert.deepEqual(patch.append_heads, db.rows.map(r => ({ model_id: r.modelId, version_id: r.versionId })));
      assert.deepEqual(patch.lese.scripts.slice(0, 15), original.scripts);
      assert.deepEqual(patch.lese.bindings.slice(0, 15), original.bindings);
    }
    const reserved = db.patches[0].lese.scripts;
    assert.equal(reserved.length, 16);
    assert.equal(reserved[15].name, "Study-decision.lese");
    const { revision, lese } = db.snapshot;
    assert.equal(revision, 7);
    assert.deepEqual(lese.scripts.slice(0, 16), reserved);
    assert.deepEqual(lese.scripts.slice(16).map(({ name, source }) => ({ name, source })),
      [finish, dataProgram("Study-completed.lese", { selection, count: 6, call })]);
    await assert.rejects(visit(db).run(), /checkpoint_changed/);
    assert.equal(db.patches.length, 2);
  });
}

test("an old service can save the original checkpoint but cannot spend the final call", async () => {
  const db = repository();
  db.appendHeads = false;
  await db.archive.checkSupport();
  const blocked = visit(db);
  await assert.rejects(blocked.run(), /harness:checkpoint_unsupported/);
  assert.deepEqual(blocked.messages, [{ type: "issue", issue: "checkpoint_unsupported" }]);
  assert.deepEqual(blocked.requests, []);
  assert.deepEqual(blocked.displayed, []);
  assert.deepEqual(blocked.jobs, []);
  assert.equal(db.patches.length, 0);
  assert.equal(db.snapshot.revision, 5);

  db.appendHeads = true;
  const granted = visit(db);
  await granted.run();
  assert.equal(granted.requests.filter(type => type === "decide").length, 1);
  assert.deepEqual(db.patches.map(p => p.base_revision), [5, 6]);
  assert.equal(db.snapshot.revision, 7);
});

test("two fresh editors reach the same decision CAS, but only one can ask for a decision", async () => {
  const db = repository();
  let release!: () => void;
  const both = new Promise<void>(resolve => { release = resolve; });
  db.beforeWrite = async () => {
    if (db.patches.length === 2) release();
    await both;
  };
  const visits = [visit(db), visit(db)];
  const outcomes = await Promise.allSettled(visits.map(v => v.run()));
  assert.deepEqual(outcomes.map(o => o.status).sort(), ["fulfilled", "rejected"]);
  const loser = outcomes.findIndex(o => o.status === "rejected");
  assert.deepEqual(visits[loser].messages, [{ type: "issue", issue: "checkpoint_write" }]);
  assert.equal(visits[loser].requests.at(-1), "reserveDecision");
  assert.equal(visits.flatMap(v => v.requests).filter(t => t === "decide").length, 1);
  assert.deepEqual(db.patches.map(p => p.base_revision), [5, 5, 6]);
  const [a, b] = db.patches.map(p => p.lese.scripts[15]);
  assert.notEqual(a.source, b.source, "the claim nonce, not just the script GUID, must be fresh");
  assert.equal(db.snapshot.lese.scripts.filter(s => s.name === "Study-decision.lese").length, 1);
  assert.equal(db.snapshot.revision, 7);
});

test("a reserved but unfinished archive is spent for both its writer and another opener", async () => {
  const db = repository();
  const v = visit(db);
  const writer = v.writer();
  const restored = await writer.load(db.ref);
  assert.equal(restored.calls, 5);
  assert.throws(() => restored.confirm(null), /checkpoint_changed/);
  await assert.rejects(writer.beforeSolve(), /checkpoint_write/);
  await assert.rejects(writer.record(), /checkpoint_changed/);
  await assert.rejects(writer.finish(6), /checkpoint_changed/);
  assert.deepEqual(v.requests, []);
  assert.equal((await writer.reserveDecision()).revision, 6);
  await assert.rejects(writer.reserveDecision(), /checkpoint_changed/);
  await assert.rejects(visit(db).writer().load(db.ref), /checkpoint_changed/);
  assert.deepEqual(v.requests, ["reserveDecision"]);
  assert.equal(db.patches.length, 1);
});

for (const revision of [6, 7]) {
  test("lost acknowledgement at revision " + revision + " never replays a decision or reports completion", async () => {
    const db = repository();
    db.loseReplyAt = revision;
    const v = visit(db);
    await assert.rejects(v.run(), /checkpoint_write/);
    assert.equal(v.control.outstanding, "scripts");
    assert.equal(v.requests.at(-1), revision === 6 ? "reserveDecision" : "finalArchive");
    assert.equal(v.requests.filter(t => t === "decide").length, revision - 6);
    assert.equal(v.progress.some(p => p.selected !== undefined), false);
    assert.equal(db.snapshot.revision, revision);
    await assert.rejects(visit(db).run(), /checkpoint_changed/);
    assert.equal(db.patches.length, revision - 5);
  });
}

test("a successful write with stale script inventory cannot release the decision", async () => {
  const db = repository();
  const v = visit(db);
  v.state.staleInventory = true;
  const writer = v.writer();
  await writer.load(db.ref);
  await assert.rejects(writer.reserveDecision(), /checkpoint_write/);
  assert.deepEqual(v.inventories, [6]);
  assert.equal(v.control.outstanding, "scripts");
  v.state.staleInventory = false;
  await assert.rejects(writer.reserveDecision(), /checkpoint_changed/);
  await assert.rejects(writer.finish(6), /checkpoint_changed/);
  assert.deepEqual(v.requests, ["reserveDecision"]);
  assert.equal(db.patches.length, 1);
});

test("a head moving between the last read and the CAS prevents any decision", async () => {
  const db = repository();
  db.beforeWrite = async () => { db.bundle.models[1].latest_version_id = "new"; };
  const v = visit(db);
  await assert.rejects(v.run(), /checkpoint_write/);
  assert.equal(db.patches.length, 1);
  assert.equal(db.snapshot.revision, 5);
  assert.equal(v.requests.at(-1), "reserveDecision");
});

test("a stale base, missing receipt, rebound script or incomplete export stops before pairing", async () => {
  for (const problem of ["stale", "receipt", "binding", "result", "bookmark"]) {
    const db = repository();
    const { lese } = db.snapshot;
    switch (problem) {
      case "stale": db.snapshot.revision--; break;
      case "receipt": lese.scripts.splice(12, 1); lese.bindings.splice(12, 1); break;
      case "binding": lese.bindings[14].model_id = "m6"; break;
      case "result": db.bundle.results.pop(); break;
      case "bookmark": db.ref.digest = db.digest; break;
    }
    const v = visit(db);
    const issue = problem === "binding" ? /Project scripts: receipt/ :
      problem === "receipt" || problem === "bookmark" ? /checkpoint_invalid/ : /checkpoint_changed/;
    await assert.rejects(v.run(), issue, problem);
    assert.deepEqual(v.requests, [], problem);
    assert.deepEqual(v.displayed, [], problem);
    assert.equal(db.patches.length, 0, problem);
  }
});

test("each independent job receipt is mandatory even if the bundle has all six results", async () => {
  for (const r of [1, 2, 3, 4, 5, 6]) {
    const db = repository();
    db.reads[r - 1].job.has_result = false;
    const v = visit(db);
    await assert.rejects(v.run(), { message: "harness:result_mismatch", trial: r });
    assert.deepEqual(v.messages, [{ type: "issue", issue: "result_mismatch", mismatchTrial: r }]);
    assert.deepEqual(v.jobs, db.rows.slice(0, r).map(item => item.jobId));
    assert.deepEqual(v.displayed, []);
    assert.deepEqual(v.requests, []);
    assert.equal(db.patches.length, 0);
  }
});

test("a changed non-summary field in an unselected result blocks the claim or conclusion", async () => {
  for (const when of ["reserveDecision", "authorize"]) {
    const db = repository();
    const v = visit(db);
    v.state.onRequest = type => {
      if (type !== when) return;
      const source = when === "reserveDecision" ? db.bundle.results.find(r => r.job_id === "j4")! : db.reads[3];
      source.result.elements[1].length += 1;
    };
    await assert.rejects(v.run(), { message: "harness:result_mismatch", trial: 4 });
    assert.deepEqual(v.messages, [{ type: "issue", issue: "result_mismatch", mismatchTrial: 4 }]);
    assert.equal(v.requests.at(-1), when);
    assert.equal(db.patches.length, when === "reserveDecision" ? 0 : 1);
  }
});

test("expiry or rebinding away and back during reservation invalidates the writer", async () => {
  for (const expired of [true, false]) {
    const db = repository();
    const v = visit(db);
    v.state.onRequest = type => {
      if (type !== "reserveDecision") return;
      if (expired) v.state.active = false;
      else {
        const selected = v.context.current();
        v.context.selection.setSelectedModelId("other");
        v.context.update(selected);
      }
    };
    await assert.rejects(v.run(), expired ? /expired/ : /harness:changed/);
    assert.equal(v.requests.at(-1), "reserveDecision");
    assert.equal(db.patches.length, 0);
  }
});

test("a budget below the archived ledger, changed ceiling or wrong full digest cannot be reserved", async () => {
  for (const problem of ["ledger", "ceiling", "digest"]) {
    const db = repository();
    const v = visit(db, 6, problem === "ledger" ? { priorAttempts: 8, ceiling: 9 } : budget);
    if (problem === "ceiling") v.state.reservation.ceiling++;
    if (problem === "digest") v.state.reservation.digest = db.ref.digest;
    await assert.rejects(v.run(), problem === "digest" ? /checkpoint_invalid/ : /decision_budget/);
    assert.equal(v.requests.at(-1), "reserveDecision");
    assert.equal(db.patches.length, 0);
  }
});

test("no solve, revision or question is accepted in lieu of the single final decision", async () => {
  for (const action of ["solve", "revise", "ask"]) {
    const db = repository();
    const v = visit(db);
    v.state.decision.action = action;
    await assert.rejects(v.run(), /harness:decision_only/);
    assert.equal(v.requests.at(-1), "decide");
    assert.deepEqual(v.displayed, ["j6"]);
    assert.equal(db.snapshot.revision, 6);
    assert.equal(db.patches.length, 1);
  }
});

test("the archived amendment still rules out trial six even though the original goal permits it", async () => {
  const db = repository(true);
  const v = visit(db);
  await assert.rejects(v.run(), /selection_unconfirmed/);
  assert.equal(v.progress.at(-1)?.change?.next, 5);
  assert.equal(v.requests.at(-1), "decide");
  assert.equal(db.patches.length, 1);
});

for (const problem of ["inventory only", "approval denied", "editor rebound"]) {
  test("trial six still needs a new selection visit: " + problem, async () => {
    const db = repository();
    const v = visit(db);
    v.state.inventoryOnly = problem === "inventory only";
    v.state.approve = problem !== "approval denied";
    v.state.onRequest = type => {
      if (type === "authorize" && problem === "editor rebound") v.context.selection.setSelectedVersionId("other");
    };
    await assert.rejects(v.run(), /selection_unconfirmed/);
    assert.deepEqual(v.displayed, ["j6"]);
    assert.equal(v.requests.includes("script"), true);
    assert.equal(v.requests.includes("authorize"), !v.state.inventoryOnly);
    assert.equal(v.requests.includes("finalArchive"), false);
    assert.equal(v.progress.some(p => p.selected !== undefined), false);
    assert.equal(db.patches.length, 1);
    assert.equal(db.snapshot.lese.scripts.at(-1)?.name, "Study-decision.lese");
  });
}

test("a mismatched call receipt cannot complete the already spent decision", async () => {
  for (const patch of [{ round: 9 }, { status: 429 }, { ms: -1 }]) {
    const db = repository();
    const v = visit(db);
    Object.assign(v.state.call, patch);
    await assert.rejects(v.run(), /checkpoint_invalid/);
    assert.equal(v.requests.at(-1), "finalArchive");
    assert.equal(db.patches.length, 1);
    assert.equal(db.snapshot.revision, 6);
  }
});

test("a late finalSaved after rebinding must not announce trial six in the new view", async () => {
  const db = repository();
  const v = visit(db);
  v.state.onRequest = type => {
    if (type === "finalSaved") v.context.selection.setSelectedProjectId("elsewhere");
  };
  await v.run().catch(error => assert.match(error.message, /harness:(changed|superseded|selection_unconfirmed)/));
  assert.equal(v.requests.at(-1), "finalSaved");
  assert.equal(v.context.current().projectId, "elsewhere");
  assert.equal(db.snapshot.revision, 7, "do not roll back or replay the committed conclusion");
  assert.deepEqual(db.patches.map(p => p.base_revision), [5, 6]);
  assert.equal(v.progress.find(p => p.selected !== undefined)?.selected, undefined,
    "the old selection must not be published after a project switch");
});
