import test from "node:test";
import assert from "node:assert/strict";
import { checkpointPrograms, inspectCheckpoint, type Checkpoint } from "../../../desktop-shared/src/harness-checkpoint.ts";
import { createStudyArchive } from "../../src/lib/workbench/study-archive.ts";
import { solverInput } from "../../../desktop-shared/src/harness-tools.ts";
import { checkpointStore } from "../../src/lib/scripting/harness-project-checkpoint.ts";
import { emptyProjectLese, leseInventory } from "../../src/lib/projects/project-lese.ts";
import { createProjectScriptService, type ProjectScriptService, type ScriptSnapshot } from "../../src/lib/workbench/project-script-service.ts";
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

// Match the project export, including the model head and the immutable
// version. No two table orders need agree with the order of the trials.
function tables() {
  const rows=data.history;
  return {
    models:rows.map(r=>({model_id:r.modelId,project_id:r.projectId,kind:"spring_1d",
      latest_version_id:r.versionId,latest_version_number:1,payload:solverInput(r.input)})).reverse(),
    model_versions:rows.map(r=>({model_id:r.modelId,project_id:r.projectId,kind:"spring_1d",
      version_id:r.versionId,version_number:1,payload:solverInput(r.input)})),
    jobs:rows.map(r=>({job_id:r.jobId,project_id:r.projectId,model_version_id:r.versionId,
      worker_id:r.workerId,has_result:true,status:"completed"})),
    results:rows.map(r=>{
      const input=solverInput(r.input);
      return {job_id:r.jobId,result:{input:{...input,job_id:r.jobId,project_id:r.projectId,model_version_id:r.versionId},
        max_force:r.metrics.max_force,max_displacement:r.metrics.max_displacement,
        nodes:input.nodes.map((node,index)=>({...node,index,ux:r.readings[index][0]})),
        elements:[{...input.elements[0],index:0,length:1,extension:r.trial/100,force:r.trial}]}};
    }).reverse(),
  };
}

async function repository() {
  const files = checkpointPrograms(data, {activate:"activate", observe:"observe"}, ["a","b","c"]);
  const {ref} = await inspectCheckpoint(files, methods, agents);
  const db = {
    snapshot: { project_id: ref.projectId, revision: 0, lese: emptyProjectLese() } as ScriptSnapshot,
    writes: 0, reads: 0, loseReply: false, duplicate: false,
    afterBundle: () => {}, resultDelta: 0, missingResult: false,
    mutate: (_tables:ReturnType<typeof tables>)=>{},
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
          assert.deepEqual(heads, data.history.map(r => ({model_id:r.modelId, version_id:r.versionId})));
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
    const exported=tables();
    if (db.duplicate) exported.jobs[2]=exported.jobs[1];
    db.mutate(exported);
    exported.results[2].result.elements[0].force+=db.resultDelta;
    db.afterBundle();
    return {
      project:{project_id:id}, lese:structuredClone(db.snapshot.lese), ...exported,
      results:db.missingResult ? exported.results.map(r=>({...r,result:null})) : exported.results,
    };
  });
  await archive.checkSupport();
  await archive.append(db.snapshot, data.history, files, () => true);
  return { db, archive, ref };
}

test("a read-only opener still works on a previous host but continuation needs guarded appends", async () => {
  const calls: string[] = [];
  const service = createProjectScriptService(async (path, init) => {
    assert.equal(init?.method, "GET");
    calls.push(path);
    return {lese: emptyProjectLese().schema_version, lese_expected_heads:true};
  }, () => () => true);
  const reader = createStudyArchive(service, async () => assert.fail("must not open a project"));
  await reader.checkSupport();
  await assert.rejects(reader.checkSupport(true), /harness:checkpoint_unsupported/);
  assert.deepEqual(calls, Array(2).fill("/api/v1/project-asset-formats"));
});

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
  const values = await archive.verify(saved.snapshot, saved.data.history, () => true);
  assert.deepEqual(values.get("j1"), tables().results[2].result);
  assert.deepEqual(values.get("j3"), tables().results[0].result);
  await assert.rejects(archive.read({...ref, approved:true} as typeof ref, methods, agents, () => true));
  await assert.rejects(archive.read(ref, methods, agents, () => false));
  assert.equal(db.reads, 2);
  assert.deepEqual(db.snapshot, original);
  assert.equal(db.writes, 1);
});

const alteredRows:Record<string,(copy:ReturnType<typeof tables>)=>void>={
  "version payload":t=>{t.model_versions[1].payload.nodes[1].load_x=20;},
  "latest model payload":t=>{t.models[1].payload.elements[0].stiffness=50;},
  "model kind":t=>{t.models[1].kind="truss_3d";},
  "version kind":t=>{t.model_versions[1].kind="truss_3d";},
  "version payload kind":t=>{Object.assign(t.model_versions[1].payload,{kind:"truss_3d"});},
  "model payload kind":t=>{Object.assign(t.models[1].payload,{kind:"truss_3d"});},
  "result input kind":t=>{Object.assign(t.results[1].result.input,{kind:"truss_3d"});},
  "material link without properties":t=>{
    const input=t.model_versions[1].payload;
    Object.assign(input.elements[0],{material_id:"missing"});
    Object.assign(input,{materials:[{id:"missing"}]});
  },
  "head number":t=>{t.models[1].latest_version_number=2;},
  "job project":t=>{t.jobs[1].project_id="p2";},
  "version project":t=>{t.model_versions[1].project_id="p2";},
  "model project":t=>{t.models[1].project_id="p2";},
  "result input":t=>{t.results[1].result.input.nodes[1].load_x=20;},
  "result version":t=>{t.results[1].result.input.model_version_id="v3";},
  "stored measurement":t=>{t.results[1].result.nodes[1].ux=0.025;},
  "peak":t=>{t.results[1].result.max_force=99;},
  "member field":t=>{t.results[1].result.elements[0].extension=NaN;},
};
for (const [label,mutate] of Object.entries(alteredRows)) {
  test("a standalone archive reader identifies trial 2 with a different "+label, async()=>{
    const {db,archive,ref}=await repository();
    const {snapshot,data}=await archive.read(ref,methods,agents,()=>true);
    db.mutate=mutate;
    await assert.rejects(archive.verify(snapshot,data.history,()=>true),
      {message:"harness:result_mismatch",trial:2});
    assert.equal(db.writes,1,"readback must not claim the project");
  });
}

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
  hooks?: { history(): void; wait(): void }, decide = async (_request: {type:string}):Promise<unknown> => {
    assert.fail("no new planning calls");
  }) {
  const control = createStudyControl({ now: () => 0, async wait() {
    if (!hooks) assert.fail("unexpected pause");
    hooks.wait();
  } }, "inactive");
  control.start(() => true);
  const history: Checkpoint["history"] = [];
  const claims: object[] = [];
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
    decide, send(message) { claims.push(message); },
  }, {
    history, guard:control.requireActive, async verifyHistory() { control.requireActive(); hooks?.history(); },
    async verifyArchivedResults(read) {
      const values=await read();
      for (const row of history)
        assert.deepEqual(values.get(row.jobId),tables().results.find(r=>r.job_id===row.jobId)!.result,"result mismatch");
    },
    async restore(rows, verify) { await verify(); history.push(...rows); },
  }, methods, agents, archive);
  await writer.load(ref);
  return { writer, control, claims };
}

test("changed or missing result bodies block a claim even when every job and head matches", async () => {
  for (const missing of [false,true]) {
    const store=await repository();
    const { writer,claims }=await resume(store);
    store.db.missingResult=missing;
    store.db.resultDelta=1;
    await assert.rejects(writer.beforeSolve(), missing ? /checkpoint_changed/ : /result mismatch/);
    assert.deepEqual(claims, []);
    assert.equal(store.db.writes,1);
    assert.equal(store.db.snapshot.revision,1);
  }
});

test("a pause between history and inventory repeats the preflight, not the claim", async () => {
  const store = await repository();
  let interrupt = false, passes = 0, resumed = 0;
  const { control, writer, claims } = await resume(store, {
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
  assert.deepEqual(claims, []);
  await writer.beforeSolve();
  assert.deepEqual(claims, [{type:"checkpointClaimed",ref:store.ref,revision:2}]);
  assert.equal(resumed, 1);
  assert.ok(passes >= 2);
  assert.equal(store.db.writes, 2);
  assert.equal(control.outstanding, null);
});

test("a lost acknowledgement blocks the original writer as well as a new owner with the old bookmark", async () => {
  const store = await repository();
  const { writer, control, claims } = await resume(store);
  store.db.loseReply = true;
  await assert.rejects(writer.beforeSolve(), /checkpoint_write/);
  assert.equal(control.outstanding, "scripts");
  assert.equal(store.db.snapshot.revision, 2);
  assert.deepEqual(claims, []);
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

for (const lost of [false, true]) {
  test("concluding on restored readings saves once, without a fourth solve (lost reply: "+lost+")", async () => {
    const store = await repository();
    const original = structuredClone(store.db.snapshot.lese);
    const stages: string[] = [];
    const { writer, control } = await resume(store, undefined, async request => {
      stages.push(request.type);
      if (request.type === "finalArchive") return ["next-activate","next-observe","finish"]
        .map(id => ({name:"Study-"+id+".lese",source:"fn main() = 1"}));
      assert.equal(request.type, "finalSaved");
      return true;
    });
    store.db.loseReply = lost;
    if (lost) {
      await assert.rejects(writer.finish(2), /checkpoint_write/);
      assert.equal(control.outstanding, "scripts");
    } else {
      await writer.finish(2);
      assert.equal(control.outstanding, null);
    }
    await assert.rejects(writer.finish(2), /checkpoint/);
    await assert.rejects(writer.beforeSolve(), /checkpoint/);
    assert.deepEqual(stages, lost ? ["finalArchive"] : ["finalArchive","finalSaved"]);
    const {revision, lese} = store.db.snapshot;
    assert.equal(revision, 2);
    assert.equal(store.db.writes, 2, "checkpoint and one atomic conclusion");
    assert.deepEqual(lese.scripts.slice(0,6), original.scripts);
    assert.deepEqual(lese.scripts.slice(6).map(s=>s.name), ["resumed","next-activate","next-observe","finish","completed"]
      .map(name=>"Study-"+name+".lese"));
    assert.ok(lese.scripts.at(-1)!.source.includes(JSON.stringify(JSON.stringify({selection:2,count:3}))));
    await assert.rejects(resume(store), /checkpoint_changed/);
  });
}
