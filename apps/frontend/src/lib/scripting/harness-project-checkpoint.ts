import {
  inspectCheckpoint, dataProgram, handoffAt, type Bookmark, type Program,
} from "../../../../desktop-shared/src/harness-checkpoint.ts";
import type { RecordOfTrial } from "../../../../desktop-shared/src/harness-decision.ts";
import { localStudyScripts, readStudyBundle } from "../api/beam-mission-client";
import { emptyProjectLese, leseInventory, newLeseGuid, parseProjectLese, type ProjectLese } from "../projects/project-lese.ts";
import { sameRecords } from "../workbench/same-records.ts";
import type { ProjectScriptService, ScriptSnapshot } from "../workbench/project-script-service";
import type { StudyControls } from "./editor-study-port";
import type { HarnessEditor, harnessEditorSession } from "./harness-editor-session";

type Control=StudyControls<unknown,HarnessEditor>;
type Editor=ReturnType<typeof harnessEditorSession>;
type Item=Record<string,unknown>;
function check(ok:unknown,issue="checkpoint_changed"):asserts ok {
  if (!ok) throw Error("harness:"+issue);
}

// A set of genuine receipts is not enough: a fourth job or a changed head
// means another writer may already have advanced this project.
export function checkTrialSet(value:unknown,rows:RecordOfTrial[],assets:ProjectLese) {
  const bundle=value as Record<string,Item[]>;
  check(rows.length && (value as {project?:Item})?.project?.project_id===rows[0].projectId &&
    sameRecords(bundle.lese,assets));
  const all=(items:Item[],matches:(r:RecordOfTrial,e:Item)=>boolean)=>
    Array.isArray(items) && items.length===rows.length &&
    rows.every(r=>items.filter(e=>e && matches(r,e)).length===1);
  check(all(bundle.models,(r,m)=>m.model_id===r.modelId && m.latest_version_id===r.versionId) &&
    all(bundle.model_versions,(r,v)=>v.model_id===r.modelId && v.version_id===r.versionId && v.version_number===1) &&
    all(bundle.jobs,(r,j)=>j.job_id===r.jobId && j.model_version_id===r.versionId && j.status==="completed" &&
      j.worker_id===r.workerId && j.has_result===true) &&
    all(bundle.results,(r,s)=>s.job_id===r.jobId));
}

function append(base:ProjectLese,programs:Program[]) {
  const scripts=programs.map(({name,source})=>({guid:newLeseGuid(),name,source}));
  return parseProjectLese({...base,scripts:[...base.scripts,...scripts],
    bindings:[...base.bindings,...scripts.map(s=>({script_guid:s.guid,model_id:null}))]},[]);
}

export function checkpointStore(c:Control,editor:Editor,methods:string[],agents:string[],
  service:ProjectScriptService=localStudyScripts(),readBundle=readStudyBundle) {
  let current:ScriptSnapshot|undefined;
  const rows=editor.history;
  const open=(projectId:string)=>service.open(projectId,rows.map(r=>r.modelId),c.valid);

  async function verify(snapshot:ScriptSnapshot,expected:RecordOfTrial[]) {
    editor.guard();
    const id=snapshot.project_id;
    const pending=await c.host.invoke("model/listPendingSaves") as Item & {pending:Item[]};
    editor.guard();
    check(pending?.ok && !pending.contextChanged && pending.action==="model/listPendingSaves" &&
      Array.isArray(pending.pending) && pending.pending.every(p=>p &&
        (p.operation==="model"?p.parentId!==id:p.operation==="version" && !expected.some(r=>r.modelId===p.parentId))),
      "journal_unavailable");
    checkTrialSet(await readBundle(id),expected,snapshot.lese);
    editor.guard();
    check(sameRecords(await open(id).read(),snapshot));
    editor.guard();
  }
  async function recheck() {
    await editor.verifyHistory();
    if (current) await verify(current,rows);
  }
  async function commit(base:ScriptSnapshot,assets:ProjectLese) {
    const projectId=base.project_id;
    const storage=open(projectId);
    await c.beforeDispatch(async()=>{
      await editor.verifyHistory();
      await verify(base,rows);
    });
    editor.guard();
    c.pending("scripts");
    // Never retry this write in a pause callback. A lost reply is an
    // uncertain checkpoint, not permission to start another solve.
    const heads=base.revision===0 ? rows.map(r=>({model_id:r.modelId,version_id:r.versionId})) : undefined;
    const saved=await storage.save(base.revision,assets,heads).catch(()=>{throw Error("harness:checkpoint_write");});
    editor.guard();
    check(saved.revision===base.revision+1 && saved.project_id===projectId && sameRecords(saved.lese,assets),
      "checkpoint_write");
    current=saved;
    await c.beforeDispatch(recheck);
    const inventory=await c.host.invoke("project/listScripts",{}) as Item;
    editor.guard();
    check(inventory?.ok && !inventory.contextChanged && inventory.action==="project/listScripts" &&
      inventory.projectId===projectId && inventory.revision===saved.revision &&
      sameRecords(inventory.scripts,leseInventory(assets)),"checkpoint_write");
    await c.beforeDispatch(recheck);
    c.pending(null);
  }
  async function savePrograms(request:{type:string; count:number; selection?:number},names:string[],receipt:Program) {
    check(current);
    const offered=await c.decide(request) as Program[];
    editor.guard();
    check(Array.isArray(offered) && offered.length===names.length &&
      offered.every((p,i)=>p?.name===names[i] && typeof p.source==="string" &&
        new TextEncoder().encode(p.source).length<=8192),"checkpoint_invalid");
    await commit(current,append(current.lese,[...offered,receipt]));
  }
  // rev 1: original archive, rev 2: exclusive claim. Each *observed*
  // continuation advances it once. Never infer ownership by counting jobs.
  const revision=()=>2+rows.length-handoffAt;
  return {
    recheck,
    async save() {
      await c.beforeDispatch(recheck);
      const raw=await c.decide({type:"checkpoint",count:rows.length});
      const {ref,data,programs}=await inspectCheckpoint(raw,methods,agents);
      editor.guard();
      check(sameRecords(data.history,rows),"checkpoint_invalid");
      const empty=emptyProjectLese();
      await commit({project_id:ref.projectId,revision:0,lese:empty},append(empty,programs));
      check(await c.decide({type:"saved",ref})===true);
      editor.guard();
    },
    async load(ref:Bookmark) {
      const snapshot=await open(ref.projectId).read();
      editor.guard();
      check(snapshot.revision===1 && snapshot.lese.bindings.length===snapshot.lese.scripts.length &&
        snapshot.lese.bindings.every(b=>b.model_id===null));
      const {programs,data}=await inspectCheckpoint(snapshot.lese.scripts.map(({name,source})=>({name,source})),
        methods,agents,ref);
      current=snapshot;
      await editor.restore(data.history,()=>verify(snapshot,data.history));
      await c.beforeDispatch(recheck);
      return {programs,goal:data.goal};
    },
    async beforeSolve() {
      if (rows.length>handoffAt) {
        check(current?.revision===revision());
        await c.beforeDispatch(recheck);
        return;
      }
      check(rows.length===handoffAt && current?.revision===1);
      // Different nonces prevent an idempotent retry from making two
      // concurrent sessions look like the same continuation to the CAS.
      await commit(current,append(current.lese,[dataProgram("Study-resumed.lese",
        {claim:newLeseGuid(),after:rows.length})]));
    },
    async record() {
      const count=rows.length, row=rows[count-1];
      check(count>handoffAt && row.trial===count && current?.revision===revision()-1 &&
        (!row.inspect || sameRecords(row.inspect,row.inspected)));
      const drivers=count===handoffAt+1 ? ["Study-next-activate.lese","Study-next-observe.lese"] : [];
      await savePrograms({type:"trialArchive",count},[...drivers,"Study-trial-"+count+".lese"],
        dataProgram("Study-receipt-"+count+".lese",row));
      check(await c.decide({type:"trialSaved",count})===true);
      editor.guard();
    },
    async finish(selection:number) {
      check(current?.revision===revision() && rows.length>handoffAt && rows[selection-1]);
      await savePrograms({type:"finalArchive",selection,count:rows.length},["Study-finish.lese"],
        dataProgram("Study-completed.lese",{selection,count:rows.length}));
      check(await c.decide({type:"finalSaved",selection,count:rows.length})===true);
    },
  };
}
