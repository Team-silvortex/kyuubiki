import test from "node:test";
import assert from "node:assert/strict";
import { checkpointPrograms, inspectCheckpoint, type Checkpoint } from "../../../desktop-shared/src/harness-checkpoint.ts";
import { createStudyArchive } from "../../src/lib/workbench/study-archive.ts";
import { checkpointStore } from "../../src/lib/scripting/harness-project-checkpoint.ts";
import { emptyProjectLese, leseInventory } from "../../src/lib/projects/project-lese.ts";
import type { ProjectScriptService, ScriptSnapshot } from "../../src/lib/workbench/project-script-service";
import { createStudyControl } from "../../src/lib/workbench/study-control.ts";

const agents = ["worker_a"];
const methods = ["solve_spring_1d"];
const data = {
  goal: "Compare three spring loads", model: "author",
  history: [1,2,3].map(i => ({
    trial:i, label:"Load "+i, base:0, projectId:"p1", modelId:"m"+i, jobId:"j"+i, versionId:"v"+i,
    workerId:"rust-agent-rpc@worker_a", metrics:{max_force:i,max_displacement:i/100}, readings:[[0],[i/100]],
    input:{tool:methods[0], nodes:[[0,true,0],[1,false,i]], members:[[0,1,100]]},
  })),
  usage: [1,2,3,4].map(round => ({round, status:200, ms:100})),
} as Checkpoint;

async function repository() {
  const files = checkpointPrograms(data, {activate:"activate", observe:"observe"}, ["a","b","c"]);
  const {ref} = await inspectCheckpoint(files, methods, agents);
  const db = {
    snapshot: { project_id: ref.projectId, revision: 0, lese: emptyProjectLese() } as ScriptSnapshot,
    writes: 0, reads: 0, loseReply: false, duplicate: false,
    afterBundle: () => {},
  };
  const scripts: ProjectScriptService = {
    async checkImport(flags) { assert.equal(flags?.requireHeads, true); },
    open(id, ids, current) {
      assert.equal(id, ref.projectId);
      return {
        async read() { db.reads++; return structuredClone(db.snapshot); },
        async save(base, lese, heads) {
          assert.ok(current?.());
          assert.deepEqual(ids, ["m1","m2","m3"]);
          if (base === 0) assert.deepEqual(heads, data.history.map(r => ({model_id:r.modelId, version_id:r.versionId})));
          else assert.equal(heads, undefined);
          db.writes++;
          if (db.snapshot.revision !== base) throw Error("revision conflict");
          db.snapshot = {project_id:id, revision:base+1, lese:structuredClone(lese)};
          if (db.loseReply) throw Error("reply lost");
          return structuredClone(db.snapshot);
        },
      };
    },
  };
  const archive = createStudyArchive(scripts, async id => {
    const rows = data.history;
    const jobs = rows.map(r => ({job_id:r.jobId, model_version_id:r.versionId,
      worker_id:r.workerId, has_result:true, status:"completed"}));
    if (db.duplicate) jobs[2] = jobs[1];
    db.afterBundle();
    return {
      project:{project_id:id}, lese:structuredClone(db.snapshot.lese), jobs,
      models:rows.map(r => ({model_id:r.modelId, latest_version_id:r.versionId})),
      model_versions:rows.map(r => ({model_id:r.modelId, version_id:r.versionId, version_number:1})),
      results:rows.map(r => ({job_id:r.jobId})),
    };
  });
  await archive.checkSupport();
  await archive.append(db.snapshot, data.history, files, () => true);
  return { db, archive, ref };
}

test("a new caller can read a checkpoint without restoring old authority, UI or running a step", async () => {
  const { db, archive, ref } = await repository();
  assert.equal(typeof window, "undefined");
  const original = structuredClone(db.snapshot);
  const mutable = { ...ref };
  const opening = archive.read(mutable, methods, agents, () => true);
  mutable.projectId = "elsewhere";
  const saved = await opening;
  assert.deepEqual(saved.data, data);
  assert.deepEqual(saved.snapshot, original);
  await archive.verify(saved.snapshot, saved.data.history, () => true);
  await assert.rejects(archive.read({...ref, approved:true} as typeof ref, methods, agents, () => true));
  await assert.rejects(archive.read(ref, methods, agents, () => false));
  assert.equal(db.reads, 2);
  assert.deepEqual(db.snapshot, original);
  assert.equal(db.writes, 1);
});

test("a different project, extra receipt or revoked reader is not a continuation", async () => {
  const { db, archive, ref } = await repository();
  db.snapshot.project_id = "other";
  await assert.rejects(archive.read(ref, methods, agents, () => true), /checkpoint_changed/);
  db.snapshot.project_id = ref.projectId;
  db.duplicate = true;
  await assert.rejects(archive.verify(db.snapshot, data.history, () => true), /checkpoint_changed/);
  db.duplicate = false;
  let active = true;
  db.afterBundle = () => { active = false; };
  await assert.rejects(archive.verify(db.snapshot, data.history, () => active), /checkpoint_changed/);
  assert.equal(db.reads, 1, "no further reads after losing ownership");
  assert.equal(db.writes, 1);
});

test("missing, duplicate or mixed identities cannot append to another study", async () => {
  const { db, archive } = await repository();
  for (const change of [{projectId:"other"}, {versionId:""}, {modelId:"m2"}, {jobId:"j2"}, {trial:2}]) {
    const rows = structuredClone(data.history);
    Object.assign(rows[0], change);
    await assert.rejects(archive.append(db.snapshot, rows, [], () => true), /checkpoint_changed/);
  }
  assert.equal(db.writes, 1);
});

async function resume({ db, archive, ref }: Awaited<ReturnType<typeof repository>>,
  hooks?: { history(): void; wait(): void }) {
  const control = createStudyControl({ now: () => 0, async wait() {
    if (!hooks) assert.fail("unexpected pause");
    hooks.wait();
  } }, "inactive");
  control.start(() => true);
  const history: Checkpoint["history"] = [];
  const writer = checkpointStore({
    ...control,
    host: {
      surface:"workbench", state:() => null,
      async invoke(action) {
        assert.ok(!control.hidden && !control.paused, "no host dispatch while suspended");
        if (action === "model/listPendingSaves") return {ok:true, action, pending:[]};
        assert.equal(action, "project/listScripts");
        return {ok:true, action, projectId:ref.projectId, revision:db.snapshot.revision,
          scripts:leseInventory(db.snapshot.lese)};
      },
    },
    async decide() { assert.fail("no new planning calls"); },
  }, {
    history, guard:control.requireActive, async verifyHistory() { control.requireActive(); hooks?.history(); },
    async restore(rows, verify) { await verify(); history.push(...rows); },
  }, methods, agents, archive);
  await writer.load(ref);
  return { writer, control };
}

test("a pause between history and inventory repeats the preflight, not the claim", async () => {
  const store = await repository();
  let interrupt = false, passes = 0, resumed = 0;
  const { control, writer } = await resume(store, {
    history() {
      if (interrupt && ++passes === 1) control.visibility(true);
    },
    wait() {
      assert.equal(++resumed, 1);
      assert.equal(store.db.writes, 1);
      control.visibility(false);
    },
  });
  interrupt = true;
  await writer.beforeSolve();
  assert.equal(resumed, 1);
  assert.ok(passes >= 2);
  assert.equal(store.db.writes, 2);
  assert.equal(control.outstanding, null);
});

test("a lost acknowledgement blocks the original writer as well as a new owner with the old bookmark", async () => {
  const store = await repository();
  const { writer, control } = await resume(store);
  store.db.loseReply = true;
  await assert.rejects(writer.beforeSolve(), /checkpoint_write/);
  assert.equal(control.outstanding, "scripts");
  assert.equal(store.db.snapshot.revision, 2);
  await assert.rejects(writer.beforeSolve(), /checkpoint_write/);
  control.release("detached");
  await assert.rejects(resume(store), /checkpoint_changed/);
  assert.equal(store.db.writes, 2);
});

test("two views may inspect one immutable archive; only one grant can advance it", async () => {
  const store = await repository();
  const a = await resume(store);
  const b = await resume(store);
  const outcomes = await Promise.allSettled([a.writer.beforeSolve(), b.writer.beforeSolve()]);
  assert.deepEqual(outcomes.map(o => o.status).sort(), ["fulfilled","rejected"]);
  assert.equal(store.db.snapshot.revision, 2);
  assert.equal(store.db.snapshot.lese.scripts.filter(s => s.name === "Study-resumed.lese").length, 1);
  a.control.release("manual");
  b.control.release("manual");
});
