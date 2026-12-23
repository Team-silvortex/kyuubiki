import assert from "node:assert/strict";
import test from "node:test";
import { archiveStudyScripts } from "../../src/lib/scripting/study-script-archive.ts";
import { emptyProjectLese, leseInventory, PROJECT_LESE_VERSION } from "../../src/lib/projects/project-lese.ts";
import { createProjectScriptService, type ScriptSnapshot } from "../../src/lib/workbench/project-script-service.ts";
import { rackProgramStages, studyScripts } from "../../../desktop-shared/src/lese-study-assets.ts";

const stages=rackProgramStages(6);
const programs=stages.map((stage,i)=>({stage,round:i===0 ? 1 : i+2,source:'fn main() = "receipt'+i+'"' }));
const head={projectId:"p",modelId:"m",versionId:"v48"};
function trial(fault="") {
  let active=true, writes=0, reads=0;
  let saved:ScriptSnapshot={project_id:"p",revision:fault==="changed"?1:0,lese:emptyProjectLese()};
  const sent: unknown[]=[], pending: unknown[]=[];
  const service=createProjectScriptService(async (url,init)=>{
    assert.equal(url,"/api/v1/projects/p/lese");
    if (init?.method==="PATCH") {
      writes++;
      const body=JSON.parse(String(init.body));
      if (fault==="multiple") {
        assert.equal(body.expected_head,undefined);
        assert.deepEqual(body.expected_heads,[{model_id:"prior",version_id:"first"},{model_id:"m",version_id:"v48"}]);
      } else {
        assert.equal(body.expected_heads,undefined);
        assert.deepEqual(body.expected_head,{model_id:"m",version_id:"v48"});
      }
      assert.equal(body.base_revision,0);
      if (fault==="conflict") throw Error("409");
      saved={project_id:"p",revision:1,lese:body.lese};
      if (fault==="lost") throw Error("lost");
      if (fault==="revoke") active=false;
    } else {
      reads++;
      if (fault==="tamper" && saved.revision) saved.lese.scripts[0].source="changed";
    }
    return {script_set:structuredClone(saved)};
  },()=>()=>true);
  type Port=Parameters<typeof archiveStudyScripts>[0];
  const control:Port={
    valid:()=>active,
    snapshot:()=>({selectedProjectId:"p",selectedModelId:"m",selectedVersionId:"v48"}) as ReturnType<Port["snapshot"]>,
    host:{async invoke(action) {
      assert.equal(action,"project/listScripts");
      return {ok:true,action,projectId:"p",revision:1,scripts:fault==="inventory"?[]:leseInventory(saved.lese)};
    }},
    async beforeDispatch(check) {
      await check?.();
      if (fault==="pause" && !writes) await check?.();
    },
    async decide(request) {
      assert.deepEqual(request,{type:"archive",...head});
      return {...head,projectId:fault==="wrong"?"other":"p",programs};
    },
    pending:value=>pending.push(value), send:data=>sent.push(data),
  };
  return {run:(sources?:typeof head[])=>archiveStudyScripts(control,service,head,stages,async ()=>{
    if (fault==="takeover" && reads) active=false;
  },sources), stats:()=>({saved,writes,reads,pending,sent})};
}

test("multi-model scripts use the whole project as target and keep every version as a precondition",async()=>{
  const prior={...head,modelId:"prior",versionId:"first"};
  const t=trial("multiple");
  await t.run([prior,head]);
  assert.equal(t.stats().writes,1);
  assert.ok(t.stats().saved.lese.bindings.every(binding=>binding.model_id===null));
  for (const sources of [[head],[head,prior],[head,head],[{...prior,versionId:head.versionId},head],
      [{...prior,projectId:"elsewhere"},head]]) {
    const invalid=trial("multiple");
    await assert.rejects(invalid.run(sources),/archive_target|authority/);
    assert.equal(invalid.stats().writes,0);
  }
  const old=createProjectScriptService(async()=>({lese:PROJECT_LESE_VERSION,lese_expected_head:true}),()=>()=>true);
  await old.checkImport({requireHead:true});
  await assert.rejects(old.checkImport({requireHeads:true}),/unsupported/);
});

test("study binding requires a guarded service, unlike normal project reads",async()=>{
  const service=createProjectScriptService(async()=>({lese:PROJECT_LESE_VERSION}),()=>()=>true);
  await service.checkImport();
  await assert.rejects(service.checkImport({requireHead:true}),/unsupported/);
});

test("only admitted rounds are saved, no duplicates after pause; inventory is read independently",async()=>{
  const t=trial("pause");
  await t.run();
  const {saved,writes,reads,pending,sent}=t.stats();
  assert.equal(writes,1);
  assert.equal(reads,3);
  assert.deepEqual(pending,["scripts",null]);
  assert.deepEqual(sent,[{type:"archived",...head,revision:1,scripts:leseInventory(saved.lese)}]);
  assert.deepEqual(saved.lese.scripts.map(s=>s.source),programs.map(p=>p.source));
  assert.deepEqual(saved.lese.scripts.map(s=>s.name),programs.map(p=>String(p.round).padStart(2,"0")+"-"+p.stage+".lese"));
  assert.deepEqual(saved.lese.bindings.map(b=>b.model_id),[null,...Array(8).fill("m")]);
  assert.equal(JSON.stringify(sent).includes("fn main"),false);
});

for (const fault of ["wrong","takeover","changed","conflict","lost","revoke","tamper","inventory"]) {
  test("archive: "+fault+" never replays a write or acknowledges unverified scripts",async()=>{
    const t=trial(fault);
    await assert.rejects(t.run());
    const {writes,pending,sent}=t.stats();
    assert.equal(writes,["wrong","takeover","changed"].includes(fault)?0:1);
    assert.deepEqual(pending,writes ? ["scripts"] : []);
    assert.deepEqual(sent,[]);
  });
}

test("the program manifest cannot rebind a target or smuggle an extra or oversized entry",()=>{
  for (const bad of [{round:1},{round:13},{stage:"inspect"},{source:""},{source:"码".repeat(3000)},
    {name:"private.lese"},{model_id:"other"}]) {
    assert.throws(()=>studyScripts(programs.map((p,i)=>i===1 ? {...p,...bad}:p),stages));
  }
  assert.throws(()=>studyScripts(programs.slice(1),stages));
});
