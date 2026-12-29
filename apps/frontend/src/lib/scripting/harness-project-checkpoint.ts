import {
  inspectCheckpoint, dataProgram, handoffAt, type Bookmark, type Program,
} from "../../../../desktop-shared/src/harness-checkpoint.ts";
import type { RecordOfTrial } from "../../../../desktop-shared/src/harness-decision.ts";
import { emptyProjectLese, leseInventory, newLeseGuid } from "../projects/project-lese.ts";
import { sameRecords } from "../workbench/same-records.ts";
import type { ScriptSnapshot } from "../workbench/project-script-service";
import type { StudyArchive } from "../workbench/study-archive";
import type { StudyControls } from "./editor-study-port";
import type { harnessEditorSession } from "./harness-editor-session";

type Control=Pick<StudyControls<unknown,unknown>, "beforeDispatch"|"pending"|"valid"|"decide"|"host">;
type Editor=Pick<ReturnType<typeof harnessEditorSession>, "guard"|"history"|"restore"|"verifyHistory">;
type Item=Record<string,unknown>;
function check(ok:unknown,issue="checkpoint_changed"):asserts ok {
  if (!ok) throw Error("harness:"+issue);
}

export function checkpointStore(c: Control, editor: Editor, methods: string[], agents: string[], archive: StudyArchive) {
  let current: ScriptSnapshot | undefined;
  let unconfirmed = false;
  const rows = editor.history;
  const owns = () => {
    if (!c.valid()) return false;
    editor.guard();
    return true;
  };

  async function verify(snapshot:ScriptSnapshot,expected:RecordOfTrial[]) {
    // Visibility can change during the preceding history reads. Let the outer
    // preflight recheck those reads on resume rather than failing the visit.
    await c.beforeDispatch();
    editor.guard();
    const id=snapshot.project_id;
    const pending=await c.host.invoke("model/listPendingSaves") as Item & {pending:Item[]};
    editor.guard();
    check(pending?.ok && !pending.contextChanged && pending.action==="model/listPendingSaves" &&
      Array.isArray(pending.pending) && pending.pending.every(p=>p &&
        (p.operation==="model"?p.parentId!==id:p.operation==="version" && !expected.some(r=>r.modelId===p.parentId))),
      "journal_unavailable");
    await archive.verify(snapshot, expected, owns);
    editor.guard();
  }
  async function recheck() {
    await editor.verifyHistory();
    if (current) await verify(current,rows);
  }
  async function commit(base: ScriptSnapshot, programs: Program[]) {
    // A race or an unknown acknowledgement must end this writer's turn.
    // Do not silently redispatch, even if the caller still holds the handle.
    check(!unconfirmed, "checkpoint_write");
    unconfirmed = true;
    await c.beforeDispatch(async () => {
      await editor.verifyHistory();
      await verify(base, rows);
    });
    editor.guard();
    c.pending("scripts");
    const saved = await archive.append(base, rows, programs, owns);
    editor.guard();
    current = saved;
    await c.beforeDispatch(recheck);
    const inventory=await c.host.invoke("project/listScripts",{}) as Item;
    editor.guard();
    check(inventory?.ok && !inventory.contextChanged && inventory.action==="project/listScripts" &&
      inventory.projectId===saved.project_id && inventory.revision===saved.revision &&
      sameRecords(inventory.scripts,leseInventory(saved.lese)),"checkpoint_write");
    await c.beforeDispatch(recheck);
    c.pending(null);
    unconfirmed = false;
  }
  async function savePrograms(request:{type:string; count:number; selection?:number},names:string[],receipt:Program) {
    check(current && !unconfirmed);
    const offered=await c.decide(request) as Program[];
    editor.guard();
    check(Array.isArray(offered) && offered.length===names.length &&
      offered.every((p,i)=>p?.name===names[i] && typeof p.source==="string" &&
        new TextEncoder().encode(p.source).length<=8192),"checkpoint_invalid");
    await commit(current,[...offered,receipt]);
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
      await commit({project_id:ref.projectId,revision:0,lese:empty},programs);
      check(await c.decide({type:"saved",ref})===true);
      editor.guard();
    },
    async load(ref:Bookmark) {
      check(!current && !unconfirmed && !rows.length);
      const { snapshot, programs, data } = await archive.read(ref, methods, agents, owns);
      editor.guard();
      current=snapshot;
      await editor.restore(data.history,()=>verify(snapshot,data.history));
      await c.beforeDispatch(recheck);
      return {programs,goal:data.goal};
    },
    async beforeSolve() {
      check(!unconfirmed,"checkpoint_write");
      if (rows.length>handoffAt) {
        check(current?.revision===revision());
        await c.beforeDispatch(recheck);
        return;
      }
      check(rows.length===handoffAt && current?.revision===1);
      // Different nonces prevent an idempotent retry from making two
      // concurrent sessions look like the same continuation to the CAS.
      await commit(current,[dataProgram("Study-resumed.lese",
        {claim:newLeseGuid(),after:rows.length})]);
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
