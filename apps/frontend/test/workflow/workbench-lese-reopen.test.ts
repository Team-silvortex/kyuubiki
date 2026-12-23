import test from "node:test";
import assert from "node:assert/strict";
import { caseReopenVisit, type CaseWorkspace, type CaseLibrary, type ReopenGrant } from "../../src/lib/scripting/leselang-case-reopen.ts";
import { createWorkbenchProjectContext } from "../../src/lib/workbench/project-context.ts";
import { createCaseSeries } from "../../src/lib/workbench/load-case-series.ts";
import { editLoadCases, savedLoadCases } from "../../src/lib/workbench/load-cases.ts";
import type { ModelEnvelope, ModelVersionRecord } from "../../src/lib/api/project-types";

const grant: ReopenGrant = { projectId: "owner", modelId: "beam", versionId: "v1", study:"beam_1d", count: 1 };
const click = { signal: new AbortController().signal, commit: <T>(run: () => T) => run() };

function fixture(fault = "") {
  const data = {
    nodes: [0,1].map(x => ({ id: "n"+x, x, load_y: -3*x, moment_z: 0, fix_y: !x, fix_rz: !x })),
    elements: [{ id: "b", node_i: 0, node_j: 1, youngs_modulus: 69e9, moment_of_inertia: 1e-6,
      section_modulus: 1e-4, distributed_load_y: -1 }],
  };
  const model = editLoadCases("beam_1d", data, {op:"create", name:"Service"});
  const payload = structuredClone({ ...data, ...savedLoadCases(model), material:"custom", kind:"beam_1d" });
  const selection = { projectId: null, modelId: null, versionId: null };
  const ctx = createWorkbenchProjectContext(selection);
  const log: string[] = [];
  let active = true, material = "custom";
  const ident = { model_id: "beam", project_id:"owner", kind:"beam_1d" };
  const library: CaseLibrary = {
    async fetchModel(id) {
      log.push("head:" + id);
      const late = fault === "late" && !!workspace.series;
      if(fault === "intent") ctx.begin();
      return {model:{...ident,latest_version_id: fault==="head" || late ? "v2" : "v1"}} as ModelEnvelope;
    },
    async openVersion(id, validate, scope) {
      log.push("open:" + id);
      const ticket = ctx.beginOpen("version",id);
      try {
        if(fault === "takeover") active = false;
        if(fault === "history") workspace.history = ["manual"];
        if(!scope.isCurrent() || !scope.ownsFeedback()) return {ok:false};
        const version = { ...ident, payload, version_id:id, material:"custom" };
        if(fault === "wrong_owner") version.project_id = "other";
        if(fault === "version") version.version_id = "v2";
        if(fault === "material") version.material = "210";
        if(fault === "missing") payload.load_cases!.entries[0].missing++;
        validate(version as unknown as ModelVersionRecord);
        log.push("apply");
        ctx.update({projectId:"owner",modelId:"beam",versionId:id});
        workspace.pristine = false;
        workspace.series = createCaseSeries("beam_1d",model);
        workspace.series.attach();
        scope.onApplied();
        if(fault === "lost") throw Error("lost");
        if(fault === "edit") model.elements[0].youngs_modulus = 210e9;
        if(fault === "drift") workspace.series.entries[0].conditions[1].load_y = -9;
        if(fault === "mislabel") material = "210";
        return {ok:true};
      } finally { ticket.finish(); }
    },
  };
  const workspace: CaseWorkspace = {projectContext:ctx,history:[],pristine:true,series:null,library};
  const host = {
    surface: "workbench" as const,
    state() {
      const p = ctx.current();
      return { selectedProjectId:p.projectId, selectedModelId:p.modelId,selectedVersionId:p.versionId,
        studyKind:workspace.series ? "beam_1d":"axial_bar_1d", activeMaterial:workspace.series ? material : "210",
        jobStatus:null,hasResult:false,projectCatalogLoaded:true,frontendRuntimeMode:"orchestrated_gui",
        loadCaseBatch:workspace.series?.summary() };
    },
    async invoke(op:string, body:Record<string,unknown>) {
      log.push(op);
      assert.equal(op,"state/listLoadCases");
      const series=workspace.series!;
      series.assertScope(body);
      if(fault === "again") ctx.beginOpen("version","v1").finish();
      return {progress:series.getSnapshot(),cases:[{name:"Service",count:2,loadedMembers:fault==="omit"?0:1,missing:0}]};
    },
  };
  const visit = (args = grant) => caseReopenVisit(host,()=>workspace,args,()=>active);
  return {visit,ctx,log,workspace,stop(){active=false;}};
}
function prepare(v: ReturnType<typeof caseReopenVisit>) {
  v.controls.open_saved_cases.click!(click);
  return v.controls.receipt.read().value;
}

test("Reopen: only one exact proposal may open; a separate reader sees no identifiers or grants", async () => {
  const h = fixture(), v = h.visit(), other = h.visit();
  const raw = prepare(v);
  assert.deepEqual(h.log,[]);
  assert.deepEqual(Object.keys(v.controls).sort(),["open_saved_cases","receipt"]);
  assert.throws(()=>v.observe(),/unconfirmed/);
  assert.throws(()=>prepare(v),/consumed/);
  await assert.rejects(v.confirm(prepare(other)),/receipt/);
  assert.deepEqual(h.log,[]);
  const ok = await v.confirm(raw);
  assert.deepEqual(h.log,["head:beam","open:v1","apply","state/listLoadCases","head:beam"]);
  assert.deepEqual(Object.keys(v.observe()),["receipt"]);
  const field = v.observe().receipt;
  assert.equal(field.read().value,ok);
  const {nonce,...proof} = JSON.parse(ok);
  assert.ok(nonce);
  assert.deepEqual(proof,{phase:"reopened",study:"beam_1d",count:1,runId:null,nodes:2,members:1});
  await assert.rejects(v.confirm(raw),/blank_required/);
  await assert.rejects(other.confirm(raw),/blank_required/);
  h.ctx.beginOpen("version","v1").finish();
  assert.throws(()=>field.read(),/changed/);
  v.close();
});

test("Reopen: wrong grant, dirty workspace, changed history, new intent or manual intervention cannot apply", async () => {
  const h = fixture();
  for (const patch of [{count:0},{count:25},{study:"unknown"},{projectId:""},{modelId:".."},{versionId:"a/b"}]) {
    assert.throws(()=>h.visit({...grant,...patch} as ReopenGrant),/reopen:grant/);
  }
  const v=h.visit(),raw=prepare(v);
  h.stop();
  await assert.rejects(v.confirm(raw),/blank_required/);
  const dirty=fixture();
  dirty.workspace.pristine=false;
  assert.throws(()=>dirty.visit(),/blank_required/);
  for (const issue of ["head","intent","wrong_owner","version","material","missing","history","takeover"]) {
    const f = fixture(issue), ticket=f.visit();
    await assert.rejects(ticket.confirm(prepare(ticket)),/reopen:/,issue);
    assert.ok(!f.log.includes("apply"),issue);
    assert.equal(f.workspace.series,null);
  }
});

test("Reopen: lost acknowledgment, changed model/head, load or material drift require inspection, never retry", async () => {
  for (const issue of ["lost","edit","drift","mislabel","again","omit","late"]) {
    const f=fixture(issue), v=f.visit(), raw=prepare(v);
    await assert.rejects(v.confirm(raw),/reopen:unconfirmed_check_editor/,issue);
    assert.throws(()=>v.observe(),/unconfirmed/);
    await assert.rejects(v.confirm(raw),/blank_required/);
    assert.throws(()=>f.visit(),/blank_required/);
    assert.equal(f.log.filter(s=>s==="apply").length,1);
    assert.equal(f.ctx.current().versionId,"v1");
  }
});
