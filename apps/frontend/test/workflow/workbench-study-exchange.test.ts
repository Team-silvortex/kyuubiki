import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionContext } from "../../../desktop-shared/src/lese-bridge.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { createWorkbenchStudyObserver } from "../../src/lib/workbench/study-observation.ts";
import { exchangeDraftKind, prepareDraftStudy, type DraftStudyState } from "../../src/lib/workbench/study-request.ts";
import { createStudyExchange, type StudyExchangePort } from "../../src/lib/workbench/study-exchange.ts";
import { createStudyTransfer } from "../../src/lib/workbench/study-transfer.ts";
import type { WorkbenchDocuments } from "../../src/lib/workbench/documents.ts";
import { studyExchangeVisit, type StudyExchangeGrant } from "../../src/lib/scripting/leselang-study-exchange.ts";
import type { StudyModelInputs } from "../../src/lib/models/modeler-types.ts";

const commit: ActionContext = {signal:new AbortController().signal, commit:fn => fn()};
const kind = "axial_bar_1d";
const actions = ["prepare_headless", "verify_result", "show_result"] as const;
const inputs = () => ({
  studyKind:kind, axialForm:{length:1,area:0.01,elements:1,tipForce:100,material:"test",youngsModulusGpa:100},
} as StudyModelInputs);

function setup() {
  const draft = inputs();
  const state: DraftStudyState = {
    studyKind:kind,frontendRuntimeMode:"orchestrated_gui",projectCatalogLoaded:true,
    projectCatalogReadFailed:false,editingGeometry:false,
    selectedProjectId:null,selectedModelId:null,selectedVersionId:null,
  };
  const job = {job_id:"j-1", simulation_case_id:"case", project_id:"draft", worker_id:"worker@local",
    status:"completed" as const, progress:1, model_version_id:null, has_result:true};
  const result = {
    input:{length:1,area:0.01,elements:1,tip_force:100,youngs_modulus:1e11},
    nodes:[{index:0,x:0,displacement:0},{index:1,x:1,displacement:1e-7}],
    elements:[{index:0,x1:0,x2:1,stress:1e4,axial_force:100,strain:1e-7}],
    max_displacement:1e-7,max_stress:1e4,tip_displacement:1e-7,reaction_force:-100,
  };
  const record = {
    schema_version:"kyuubiki.study-receipt/v1",solve_kind:kind,job_id:job.job_id,
    project_id:job.project_id,simulation_case_id:job.simulation_case_id,worker_id:job.worker_id,
    result:structuredClone(result),
  };
  const calls: string[] = [];
  let live = true, backend = 1, catalogCurrent = true;
  const port: StudyExchangePort = {
    context:createWorkbenchProjectContext({projectId:null,modelId:null,versionId:null}),
    observer:createWorkbenchStudyObserver(),job:null,result:null,
    get kind() { return exchangeDraftKind(state); },
    catalog:{isCurrent:() => catalogCurrent},
    draft:() => prepareDraftStudy(draft),
    readback:{
      captureAuthority() {
        const captured = backend;
        return () => captured === backend;
      },
      async fetchJob(id) {
        calls.push("job:"+id);
        return structuredClone({job,result});
      },
      async fetchResult(id) {
        calls.push("result:"+id);
        return structuredClone({job_id:id,result});
      },
    },
    display(j,r) {
      calls.push("display");
      port.job=j;
      port.result=r;
    },
  };
  const exchange = (valid = () => true) => createStudyExchange(() => port,() => live && valid());
  const visit = (allowed: StudyExchangeGrant["actions"] = actions) =>
    studyExchangeVisit(exchange(),{kind,actions:allowed});
  const transfer = (docs: WorkbenchDocuments) => createStudyTransfer(exchange, docs);
  return {port,job,record,result,draft,calls,exchange,visit,state,transfer,revoke(){ live=false; },
    switchBackend(){ backend++; }, expireCatalog(){ catalogCurrent=false; }};
}

function prepared() {
  const f = setup();
  const session = f.exchange();
  assert.deepEqual(session.takeStudy(),{solve_kind:kind,payload:f.result.input});
  session.offerResult(f.job.job_id,f.record);
  return {...f,session};
}

test("the same projected SI input is required even if the host mutates its copies", async () => {
  const f = setup(), s = f.exchange();
  const draft = s.takeStudy();
  assert.equal(draft.solve_kind,kind);
  assert.equal(draft.payload.youngs_modulus,1e11);
  draft.payload.tip_force=0;
  assert.throws(() => s.takeStudy(),/already_taken/);
  assert.throws(() => s.offerResult("other",f.record),/wrong_receipt/);
  assert.throws(() => s.offerResult("j-1",{...f.record,endpoint:"unused"}),/wrong_receipt/);
  assert.throws(() => s.offerResult("j-1",{...f.record,schema_version:"old"}),/wrong_receipt/);
  assert.throws(() => s.offerResult("j-1",{...f.record,solve_kind:"truss_3d"}),/wrong_receipt/);
  assert.throws(() => s.offerResult("j-1",{...f.record,result:{input:draft.payload}}),/input_mismatch/);
  s.offerResult("j-1",f.record);
  f.record.result.max_stress=0;
  assert.throws(() => s.offerResult("j-1",f.record),/out_of_order/);
  await assert.rejects(s.show(),/out_of_order/);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(await s.verify(),{displayed:false,maxStressPa:1e4,maxDisplacementM:1e-7});
  assert.equal(f.port.job,null);
  assert.equal(f.port.observer.current,0);
  assert.deepEqual(await s.show(),{displayed:true,maxStressPa:1e4,maxDisplacementM:1e-7});
  assert.deepEqual(f.port.result,f.result);
  assert.deepEqual(f.port.job,f.job);
  assert.deepEqual(f.calls,["job:j-1","result:j-1","job:j-1","result:j-1","display"]);
  assert.equal(f.port.observer.current,1);
  await assert.rejects(s.show(),/out_of_order/);
  assert.throws(f.exchange,/context_changed/);
  assert.equal(f.port.observer.detachBinding(),true);
});

test("never read from a bound editor, other backend or unsupported projection", () => {
  for (const change of [{selectedProjectId:"p"},{frontendRuntimeMode:"direct_mesh_gui"},
    {projectCatalogReadFailed:true},{projectCatalogLoaded:false},{studyKind:"heat_bar_1d"},
    {editingGeometry:true},{selectedModelId:"m"},{selectedVersionId:"v"}]) {
    const f=setup();
    Object.assign(f.state,change);
    assert.throws(() => f.visit(),/context_changed/);
    assert.deepEqual(f.calls,[]);
  }
  for (const invalid of [{elements:1025},{length:NaN},{tipForce:Infinity},{area:0},{youngsModulusGpa:1e305}]) {
    const f=setup();
    Object.assign(f.draft.axialForm,invalid);
    assert.throws(f.exchange);
  }
});

test("a matching job ID cannot mask a different identity or incomplete job", async () => {
  for (const change of [{project_id:"other"},{simulation_case_id:"other"},{worker_id:"other"},{job_id:"other"},
    {has_result:false},{progress:0.999},{status:"failed"},{model_version_id:"v1"},
    {direct_execution:{}},{status_detail:{terminal:false}}]) {
    const f = prepared();
    Object.assign(f.job,change);
    await assert.rejects(f.session.verify(),/job_mismatch/);
    assert.deepEqual(f.calls,["job:j-1"]);
    assert.equal(f.port.result,null);
  }
});

test("require agreement of both reads, including a fresh check when revealing the result", async () => {
  for (const step of ["verify","show"]) {
    const f=prepared();
    if (step==="show") await f.session.verify();
    f.port.readback.fetchResult=async () => ({job_id:"j-1",result:{...f.result,reaction_force:100}});
    await assert.rejects(step==="show" ? f.session.show() : f.session.verify(),/result_mismatch/);
    assert.equal(f.port.result,null);
    assert.equal(f.port.observer.current,0);
    assert.throws(f.session.check,/context_changed/);
  }
  const f=prepared();
  await f.session.verify();
  f.job.simulation_case_id="changed";
  await assert.rejects(f.session.show(),/job_mismatch/);
  assert.equal(f.port.job,null);
});

test("even two matching copies of an invalid physical result cannot be imported", async () => {
  const f=setup(),s=f.exchange();
  s.takeStudy();
  f.record.result.reaction_force=f.result.reaction_force=100;
  s.offerResult("j-1",f.record);
  await assert.rejects(s.verify(),/Invalid axial boundary/);
  assert.deepEqual(f.calls,["job:j-1"]);
});

test("lost authority, edited then reverted, navigation and manual takeover stop a late display", async () => {
  for (const change of [
    (f: ReturnType<typeof prepared>) => f.revoke(),
    (f: ReturnType<typeof prepared>) => f.switchBackend(),
    (f: ReturnType<typeof prepared>) => f.expireCatalog(),
    (f: ReturnType<typeof prepared>) => { f.port.readback={...f.port.readback}; },
    (f: ReturnType<typeof prepared>) => f.port.context.draftChanged(),
    (f: ReturnType<typeof prepared>) => f.port.context.beginOpen("model","different"),
    (f: ReturnType<typeof prepared>) => f.port.observer.detachBinding(),
    (f: ReturnType<typeof prepared>) => f.port.observer.current++,
    (f: ReturnType<typeof prepared>) => { f.draft.axialForm.tipForce=200; },
    (f: ReturnType<typeof prepared>) => f.session.close(),
  ]) {
    const f=prepared();
    await f.session.verify();
    const load = f.port.readback.fetchResult;
    f.port.readback.fetchResult=async id => { change(f); return load(id); };
    await assert.rejects(f.session.show(),/study:(context_changed|draft_changed)/);
    assert.equal(f.port.job,null);
    assert.equal(f.port.result,null);
    assert.ok(!f.calls.includes("display"));
  }
});

test("no late display can displace a running batch or race another confirmation", async () => {
  const f=prepared();
  const verifying=f.session.verify();
  await assert.rejects(f.session.verify(),/out_of_order/);
  await verifying;
  const lease=f.port.observer.acquire(() => true,"batch")!;
  await assert.rejects(f.session.show(),/workspace_busy/);
  assert.equal(lease.isCurrent(),true);
  lease.release();
  assert.equal(f.port.job,null);
});

test("a different catalog, authority, or results client between GETs cannot complete the exchange", async () => {
  for (const change of [
    (f: ReturnType<typeof prepared>) => f.switchBackend(),
    (f: ReturnType<typeof prepared>) => f.expireCatalog(),
    (f: ReturnType<typeof prepared>) => { f.port.catalog = { isCurrent: () => true }; },
    (f: ReturnType<typeof prepared>) => { f.port.readback = { ...f.port.readback }; },
    (f: ReturnType<typeof prepared>) => { f.state.frontendRuntimeMode = "direct_mesh_gui"; },
    (f: ReturnType<typeof prepared>) => { f.state.editingGeometry = true; },
  ]) {
    const f = prepared();
    const pending = f.session.verify();
    change(f);
    await assert.rejects(pending, /context_changed/);
    assert.deepEqual(f.calls, ["job:j-1"]);
    assert.equal(f.port.job, null);
  }
  const stale = setup();
  stale.expireCatalog();
  assert.throws(stale.exchange, /context_changed/);
  assert.deepEqual(stale.calls, []);
});

function documentFor(value: unknown) {
  const contents = JSON.stringify(value);
  return { size: new TextEncoder().encode(contents).byteLength, text: async () => contents };
}

test("a non-browser document host can export SI input, cancel picking, then verify and display", async () => {
  const f = setup();
  let cancelled = true;
  const transfer = f.transfer({
    async save(name, text) {
      assert.equal(name, "axial_bar_1d.job.json");
      assert.deepEqual(JSON.parse(text), { solve_kind: kind, payload: f.result.input });
      return true;
    },
    choose: async () => cancelled ? null : documentFor({ job_id: f.job.job_id, record: f.record }),
  });
  assert.deepEqual(await transfer.run("export"), { phase: "exported" });
  assert.deepEqual(await transfer.run("verify"), { phase: "exported" });
  assert.deepEqual(f.calls, []);
  cancelled = false;
  assert.deepEqual(await transfer.run("verify"), {
    phase: "verified", id: "j-1", values: { maxDisplacementM: 1e-7, maxStressPa: 1e4, displayed: false },
  });
  await assert.rejects(transfer.run("export"), /out_of_order/);
  assert.equal(f.port.result, null);
  assert.deepEqual(await transfer.run("show"), { phase: "closed" });
  assert.deepEqual(f.calls, ["job:j-1", "result:j-1", "job:j-1", "result:j-1", "display"]);
  await assert.rejects(transfer.run("verify"), /out_of_order/);
});

test("a reopened transfer cannot replace an unfinished export or adopt its confirmation", async () => {
  const f = setup();
  let count = 0;
  let finish!: (value: boolean) => void;
  const files: WorkbenchDocuments = {
    save() {
      if (++count > 1) return true;
      return new Promise<boolean>(resolve => { finish = resolve; });
    },
  };
  const first = f.transfer(files);
  const pending = first.run("export");
  first.close();
  const next = f.transfer(files);
  const reply = await next.run("export");
  assert.equal(count, 1);
  assert.equal(reply.phase, "ready");
  finish(true);
  await assert.rejects(pending, /context_changed/);
  assert.equal((await next.run("export")).phase, "exported");
  assert.equal(count, 2);
  assert.deepEqual(f.calls, []);
});

test("a browser download is not a confirmed file, and only an explicit export can request it again", async () => {
  const f = setup();
  const files: string[] = [];
  const transfer = f.transfer({
    save: (_name, bytes) => { files.push(bytes); return "download-requested"; },
    choose: async () => null,
  });
  assert.deepEqual(await transfer.run("export"), { phase: "download-requested" });
  assert.deepEqual(await transfer.run("verify"), { phase: "download-requested" });
  assert.equal(files.length, 1);
  await assert.rejects(transfer.run("show"), /out_of_order/);
  assert.deepEqual(await transfer.run("export"), { phase: "download-requested" });
  assert.equal(files.length, 2);
  assert.equal(files[0], files[1]);
  assert.deepEqual(f.calls, []);
  transfer.close();
});

test("a read-only source can open a bare receipt but unavailable operations never fall back to the browser", async () => {
  const f = setup();
  const reader = { choose: async () => documentFor(f.record) };
  await assert.rejects(f.transfer(reader).run("export"), /unavailable/);
  await assert.rejects(f.transfer({}).run("verify"), /unavailable/);
  assert.deepEqual(await f.transfer({save: () => false}).run("export"), {phase:"ready"});
  assert.deepEqual(f.calls, []);
  const transfer = f.transfer(reader);
  assert.equal((await transfer.run("verify")).phase, "verified");
  transfer.close();
  await assert.rejects(transfer.run("show"), /out_of_order/);
  assert.deepEqual(f.calls, ["job:j-1", "result:j-1"]);
});

test("cancellation, takeover or changing backend during document I/O prevents even a job lookup", async () => {
  for (const interruption of ["picker", "text", "save", "backend", "draft"]) {
    const f = setup();
    let cancelled = false;
    const transfer = f.transfer({
      async save(_name, _contents, signal) {
        signal.addEventListener("abort", () => { cancelled = true; });
        transfer.close();
        return true;
      },
      async choose(signal) {
        signal.addEventListener("abort", () => { cancelled = true; });
        if (interruption === "picker") transfer.close();
        return {
          size: 1000,
          async text() {
            assert.notEqual(interruption, "picker");
            if (interruption === "text") transfer.close();
            if (interruption === "backend") f.switchBackend();
            if (interruption === "draft") f.port.context.draftChanged();
            return JSON.stringify(f.record);
          },
        };
      },
    });
    await assert.rejects(transfer.run(interruption === "save" ? "export" : "verify"), /context_changed/);
    assert.equal(cancelled, true);
    assert.deepEqual(f.calls, []);
  }
});

test("reject oversized sources before reading, and bound UTF-8 even for a misreported size", async () => {
  for (const size of [NaN, -1, 4194305]) {
    const f = setup();
    const transfer = f.transfer({ choose: async () => ({ size, text: async () => assert.fail("read oversized source") }) });
    await assert.rejects(transfer.run("verify"), /oversize/);
    assert.deepEqual(f.calls, []);
  }
  const f = setup();
  const transfer = f.transfer({ choose: async () => ({ size: 1, text: async () => "界".repeat(1400000) }) });
  await assert.rejects(transfer.run("verify"), /oversize/);
  assert.deepEqual(f.calls, []);
});

test("a receipt from another visit or an earlier atom cannot advance the host", async () => {
  const f = setup();
  const first = f.visit();
  const step = first.open();
  step.controls.prepare_headless.click!(commit);
  const proposal = step.controls.receipt.read().value;
  const previous = await step.confirm(proposal);
  first.close();

  const next = f.visit();
  const second = next.open();
  second.controls.prepare_headless.click!(commit);
  await assert.rejects(second.confirm(proposal), /study:receipt/);
  assert.throws(() => next.takeStudy(previous), /study:receipt/);
  assert.throws(() => next.observe(), /study:unconfirmed/);
  const fresh = next.open();
  fresh.controls.prepare_headless.click!(commit);
  const accepted = await fresh.confirm(fresh.controls.receipt.read().value);
  const readback = next.observe();
  assert.equal(readback.receipt.read().value, accepted);
  assert.throws(() => next.takeStudy(previous), /study:receipt/);
  next.takeStudy(accepted);
  next.offerResult(f.job.job_id, f.record);
  const verify = next.open();
  assert.throws(() => readback.receipt.read(), /study:expired/);
  verify.controls.verify_result.click!(commit);
  await assert.rejects(verify.confirm(accepted), /study:receipt/);
  assert.deepEqual(f.calls, []);
  next.close();
});

test("a confirmed proposal is mandatory, release is one-shot, verification is not display permission", async () => {
  const f=setup();
  for (const invalid of [[],["verify_result"],["prepare_headless","show_result"],
    ["prepare_headless","prepare_headless"],["prepare_headless","submit"]]) {
    assert.throws(() => f.visit(invalid as StudyExchangeGrant["actions"]),/study:grant/);
  }
  const s=f.visit(["prepare_headless","verify_result"]);
  const expired=s.open(), release=s.open();
  assert.throws(() => expired.controls.prepare_headless.click!(commit),/expired/);
  assert.deepEqual(Object.keys(release.controls),["receipt","prepare_headless"]);
  release.controls.prepare_headless.click!(commit);
  assert.throws(() => release.controls.prepare_headless.click!(commit),/duplicate/);
  const ack=await release.confirm(release.controls.receipt.read().value);
  assert.throws(() => s.takeStudy(ack),/receipt/);
  assert.equal(s.observe().receipt.read().value,ack);
  s.takeStudy(ack);
  assert.throws(() => s.takeStudy(ack),/receipt/);
  s.offerResult("j-1",f.record);
  const preview=s.open();
  preview.controls.verify_result.click!(commit);
  const checked=await preview.confirm(preview.controls.receipt.read().value);
  assert.equal(s.observe().receipt.read().value,checked);
  assert.doesNotMatch(checked,/case|worker@|j-1|youngs_modulus/);
  assert.throws(() => s.open(),/not_ready/);
  assert.equal(f.port.result,null);
  s.close();
});
