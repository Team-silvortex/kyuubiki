import {
  inspectCheckpoint, dataProgram, handoffAt, checkedStudyCall, type Bookmark, type FinishBudget, type Program,
} from "../../../../desktop-shared/src/harness-checkpoint.ts";
import { decisionBudget, finishBaseRevision } from "../../../../desktop-shared/src/harness-finish-checkpoint.ts";
import { objectWith } from "../../../../desktop-shared/src/harness-tools.ts";
import { changedGoal, type LimitChange } from "../../../../desktop-shared/src/harness-assessment.ts";
import type { RecordOfTrial } from "../../../../desktop-shared/src/harness-decision.ts";
import { emptyProjectLese, leseInventory, newLeseGuid } from "../projects/project-lese.ts";
import { sameRecords } from "../workbench/same-records.ts";
import type { ScriptSnapshot } from "../workbench/project-script-service";
import type { StudyArchive } from "../workbench/study-archive";
import type { StudyControls } from "./editor-study-port";
import type { harnessEditorSession } from "./harness-editor-session";

type Control=Pick<StudyControls<unknown,unknown>, "beforeDispatch"|"pending"|"valid"|"decide"|"send"|"host">;
type Editor=Pick<ReturnType<typeof harnessEditorSession>, "guard"|"history"|"restore"|"verifyHistory"|"verifyArchivedResults">;
type Item=Record<string,unknown>;
function check(ok:unknown,issue="checkpoint_changed"):asserts ok {
  if (!ok) throw Error("harness:"+issue);
}

export function checkpointStore(c: Control, editor: Editor, methods: string[], agents: string[], archive: StudyArchive,
  finishOnly?: FinishBudget) {
  let current: ScriptSnapshot | undefined;
  let original: Bookmark | undefined;
  let unconfirmed = false;
  let decisionSource: {digest:string; firstCalls:number} | undefined;
  let reserved = false;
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
    await editor.verifyArchivedResults(()=>archive.verify(snapshot,expected,owns));
    editor.guard();
  }
  async function verifyArchive() {
    if (current) await verify(current,rows);
  }
  async function recheck() {
    await editor.verifyHistory();
    await verifyArchive();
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
    // A verified claim retires this bookmark even if the operator takes over
    // before the next save. A sent PATCH or a lost reply is not a receipt.
    if (original && base.revision===1) {
      c.send({type:"checkpointClaimed",ref:original,revision:saved.revision});
    }
  }
  const drivers = ["Study-next-activate.lese","Study-next-observe.lese"];
  let amendment: { digest:string; change:LimitChange } | undefined;
  const claim = () => dataProgram("Study-resumed.lese", {claim:newLeseGuid(),after:handoffAt,...amendment});
  async function savePrograms(request:{type:string; count:number; selection?:number},names:string[],receipt:Program,
    prefix:Program[] = []) {
    check(current && !unconfirmed);
    const answer=await c.decide(request);
    editor.guard();
    let offered=answer;
    if (finishOnly) {
      check(reserved && request.type==="finalArchive");
      const fields=objectWith(answer,["programs","call"]);
      const call=checkedStudyCall(fields.call,finishOnly.ceiling);
      offered=fields.programs;
      receipt=dataProgram(receipt.name,{selection:request.selection,count:request.count,call});
    }
    check(Array.isArray(offered) && offered.length===names.length &&
      offered.every((p,i)=>p?.name===names[i] && typeof p.source==="string" &&
        new TextEncoder().encode(p.source).length<=8192),"checkpoint_invalid");
    await commit(current,[...prefix,...offered,receipt]);
  }
  // rev 1: original archive, rev 2: exclusive claim. Each *observed*
  // continuation advances it once. Never infer ownership by counting jobs.
  const revision=()=>2+rows.length-handoffAt;
  return {
    recheck, verifyArchive,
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
      const {snapshot,programs,data,decision}=await archive.read(ref, methods, agents, owns, !!finishOnly);
      if (finishOnly) {
        check(decision);
        decisionSource={digest:decision.digest,firstCalls:data.usage.length};
      }
      editor.guard();
      current=snapshot;
      original=ref;
      await editor.restore(data.history,()=>verify(snapshot,data.history));
      await c.beforeDispatch(recheck);
      return {
        programs, goal:decision?.goal ?? data.goal, calls:data.usage.length, change:decision?.change,
        confirm(change:LimitChange | null) {
          check(!finishOnly && current===snapshot && !unconfirmed && !amendment);
          if (!change) return {goal:data.goal,change:null};
          const goal=changedGoal(data.goal,change);
          amendment={digest:ref.digest,change:{...change}};
          return {goal,change:amendment.change};
        },
      };
    },
    // A distinct nonce makes concurrent requests at the same revision conflict.
    // A lost reply consumes this reservation; never infer a free retry.
    async reserveDecision() {
      check(finishOnly && decisionSource && !reserved && !unconfirmed && current?.revision===finishBaseRevision);
      const request=await c.decide({type:"reserveDecision",count:rows.length});
      editor.guard();
      const details=decisionBudget(request,finishOnly,decisionSource.digest,decisionSource.firstCalls);
      const reservation={claim:newLeseGuid(),...details};
      await commit(current,[dataProgram("Study-decision.lese",reservation)]);
      reserved=true;
      return {...reservation,revision:finishBaseRevision+1};
    },
    async beforeSolve() {
      check(!finishOnly && !unconfirmed,"checkpoint_write");
      if (rows.length>handoffAt) {
        check(current?.revision===revision());
        await c.beforeDispatch(recheck);
        return;
      }
      check(rows.length===handoffAt && current?.revision===1);
      // Different nonces prevent an idempotent retry from making two
      // concurrent sessions look like the same continuation to the CAS.
      await commit(current,[claim()]);
    },
    async record() {
      const count=rows.length, row=rows[count-1];
      check(!finishOnly && count>handoffAt && row.trial===count && current?.revision===revision()-1 &&
        (!row.inspect || sameRecords(row.inspect,row.inspected)));
      const names=count===handoffAt+1 ? drivers : [];
      await savePrograms({type:"trialArchive",count},[...names,"Study-trial-"+count+".lese"],
        dataProgram("Study-receipt-"+count+".lese",row));
      check(await c.decide({type:"trialSaved",count})===true);
      editor.guard();
    },
    async finish(selection:number) {
      // A selection can be final without a new solve. In that case the claim
      // and conclusion share one compare-and-set against the original archive.
      const restoredOnly = rows.length===handoffAt;
      check(!finishOnly || reserved);
      check(current?.revision===(restoredOnly ? 1 : revision()+Number(reserved)) && rows.length>=handoffAt && rows[selection-1]);
      const names = restoredOnly ? [...drivers,"Study-finish.lese"] : ["Study-finish.lese"];
      await savePrograms({type:"finalArchive",selection,count:rows.length},names,
        dataProgram("Study-completed.lese",{selection,count:rows.length}), restoredOnly ? [claim()] : []);
      check(await c.decide({type:"finalSaved",selection,count:rows.length})===true);
    },
  };
}
