import { harness, objectWith } from "../../../../desktop-shared/src/harness-tools.ts";
import { checkInspection, instruction, prepareProof, readTrial, type RecordOfTrial, type Trial } from "../../../../desktop-shared/src/harness-decision.ts";
import { observation, navigation } from "../../../../desktop-shared/src/leselang-gui-observation.ts";
import { thermalLimits, type ThermalLimits } from "../../../../desktop-shared/src/harness-thermal.ts";
import { handoffAt, type Handoff } from "../../../../desktop-shared/src/harness-checkpoint.ts";
import { requirements, selectionConflict, type LimitChange, type Requirements } from "../../../../desktop-shared/src/harness-assessment.ts";
import type { StudyArchive } from "../workbench/study-archive";
import type { spatialVisit } from "./leselang-spatial";
import { checkpointStore } from "./harness-project-checkpoint";
import { harnessEditorSession, prepareImport, type HarnessEditor, type SolveRevision } from "./harness-editor-session";
import { StudyResultMismatch } from "../workbench/study-trial-record.ts";
import type { StudyControls } from "./editor-study-port";
import { observePool, pairStudy, observeEditorVisit } from "./lese-study-visit";

export type LimitReview={goal:string; calls:number; confirm:(change:LimitChange|null)=>void};
export type HarnessProgress={
  phase:"pair"|"restore"|"review"|"archive"|"planning"|"prepare"|"project"|"preview"|"save"|"solve"|"inspect"|"verify"|"finish";
  review?:LimitReview; change?:LimitChange; mismatchTrial?:number;
  rows:RecordOfTrial[]; trial?:Trial; selected?:number; issue?:string; solve?:SolveRevision;
};
type Control=StudyControls<HarnessProgress,HarnessEditor>;
function check(value:unknown):asserts value {
  if (!value) throw Error("harness:unconfirmed");
}
type HarnessPorts = {
  signal: AbortSignal;
  archive(): StudyArchive;
  inspect(result: boolean): void;
  openInspection(actions: NonNullable<Trial["inspect"]>): ReturnType<typeof spatialVisit>;
};

// Execute only camera/selection controls on the solution just read back.
// No model code, selector, job input or general GUI handle enters the VM.
async function inspectResult(c:Control, pair:Awaited<ReturnType<typeof pairStudy>>,
  session:ReturnType<typeof harnessEditorSession>, trial:Trial, open:HarnessPorts["openInspection"]) {
  const steps=trial.inspect;
  if (!steps) return;
  await c.beforeDispatch(session.verifyHistory);
  session.guard();
  const visit=await open(steps);
  try {
    for (const [index,id] of steps.entries()) {
      await c.beforeDispatch();
      session.guard();
      const proposal=visit.open();
      check(Object.hasOwn(proposal.card().options,id));
      const prepared=await observeEditorVisit(c,pair,"viewport",proposal.controls,id);
      checkInspection(trial,index,prepared.receipt,false);
      check(typeof prepared.value==="string" &&
        await c.decide({type:"authorize",stage:"viewport",observation:prepared.value})===true);
      await c.beforeDispatch();
      session.guard();
      const confirmed=await proposal.confirm(prepared.value);
      const visible=await observeEditorVisit(c,pair,"visible",visit.observe(),undefined);
      check(visible.value===confirmed);
      checkInspection(trial,index,visible.receipt,true);
      check(await c.decide({type:"authorize",stage:"visible",observation:visible.value})===true);
      session.guard();
      await c.checkpoint(350);
    }
  } finally { visit.close(); }
}

export async function driveHarness({methods,limits,handoff,rules}:{
  methods:string[]; limits:ThermalLimits; handoff?:Handoff; rules:Requirements|undefined;
},
  c:Control, ports:HarnessPorts) {
  const { inspect } = ports;
  const resume=handoff && "resume" in handoff ? handoff : undefined;
  let change:LimitChange|undefined;
  c.show({phase:resume?"restore":"pair",rows:[]});
  let paired:Awaited<ReturnType<typeof pairStudy>>|undefined;
  const agents=(await observePool(c)).map(p=>p[0]);
  const session=harnessEditorSession(c,()=>{check(paired);return paired.recheck();},agents);
  const rows=session.history;
  const show=(phase:HarnessProgress["phase"],detail:Omit<HarnessProgress,"phase"|"rows">={})=>{
    c.show({phase,rows:rows.slice(),change,...detail});
  };
  try {
    const storage=handoff && ports.archive();
    if (storage) {
      await storage.checkSupport(!!resume);
      session.guard();
    }
    const archive=storage && checkpointStore(c,session,methods,agents,storage,resume?.finish);
    if (resume && archive) {
      const snapshot=await archive.load(resume.resume);
      change=snapshot.change;
      inspect(true);
      show("restore");
      await c.checkpoint(550);
      let review;
      if (resume.review) {
        const {signal}=ports;
        const decision=await new Promise<LimitChange|null>((resolve,reject)=>{
          const stop=()=>reject(Error("harness:superseded"));
          if (signal.aborted) return stop();
          signal.addEventListener("abort",stop,{once:true});
          show("review",{review:{goal:snapshot.goal,calls:snapshot.calls,confirm(value) {
            signal.removeEventListener("abort",stop);
            resolve(value);
          }}});
        });
        review=snapshot.confirm(decision);
        change=review.change ?? undefined;
        show("restore");
      }
      const goal=review?.goal ?? snapshot.goal;
      rules=requirements(goal);
      limits=thermalLimits(goal);
      // Human deliberation is not a lease on the project. Verify again
      // before sending any of it to a new planner or claiming the archive.
      await c.beforeDispatch(archive.recheck);
      session.guard();
      check(await c.decide({type:"restore",programs:snapshot.programs,...(review && {review})})===true);
      session.guard();
      show("pair");
    }
    const pair=paired=await pairStudy(c,"harness");
    check(agents.length===pair.agents.length && agents.every(id=>pair.agents.includes(id)));
    const reservation=resume?.finish && archive ? await archive.reserveDecision() : undefined;
    check(!resume?.finish || reservation);
    let index=rows.length;
    for (;;) {
      await c.beforeDispatch(archive?.recheck ?? session.verifyHistory);
      session.guard();
      show("planning");
      const raw=await c.decide({type:"decide",count:rows.length,...(reservation && {reservation})});
      session.guard();
      if (resume?.finish && (raw as {action?:unknown})?.action!=="finish")
        throw Error("harness:decision_only");
      if ((raw as {action?:unknown})?.action!=="solve") {
        const end=instruction(raw,methods,rows);
        check(end.action==="finish");
        if (!rules || selectionConflict(rows,end.selection,rules))
          throw Error("harness:selection_unconfirmed");
        show("finish");
        try {
          const selected=await session.select(end.selection,archive?.verifyArchive);
          // Restored trials, including the last one, have no live observation yet.
          if (end.selection!==rows.length || resume?.finish || (resume && rows.length===handoffAt)) {
            const proof=JSON.stringify(selected);
            const observed=await observeEditorVisit(c,pair,"selection",{
              receipt:observation("Displayed saved trial",()=>{session.guard();return proof;}),
            },undefined);
            check(observed.value===proof);
            check(await c.decide({type:"authorize",stage:"selection",observation:observed.value})===true);
            // The visit confirms what was displayed, not that another editor
            // left the library untouched while the acknowledgement was in flight.
            await c.beforeDispatch(session.verifyDisplayedComparison);
            session.guard();
          }
        } catch (error) {
          if (!c.valid() || (error instanceof Error &&
              (error.message==="harness:superseded" || error.message==="harness:result_mismatch" ||
                error.message.startsWith("harness:checkpoint_")))) throw error;
          throw Error("harness:selection_unconfirmed");
        }
        if (archive && resume) {
          show("archive");
          await archive.finish(end.selection);
          // The write can be final even if the user switched projects while
          // Hub acknowledged it. Never publish that choice in a rebound view.
          session.guard();
        }
        show("finish",{selected:end.selection});
        return;
      }
      check(++index<=harness.maxSolves);
      const decision=objectWith(raw,["action","trial"]);
      const trial=readTrial(decision.trial,methods,rows,limits);
      // Parse through Workbench's own file import contract before any write.
      prepareImport(trial.input,"Harness");
      show("prepare",{trial});
      const expected=JSON.stringify(prepareProof(trial,rows.length));
      let draft="pending";
      const receipt=observation("Proposed input",()=>draft);
      const action=trial.input.tool;
      const controls={
        receipt,
        [action]:navigation("Prepare experiment",receipt,(v,n)=>v==="pending" && !n,()=>{
          session.guard();
          draft=expected;
        }),
      };
      const prepared=await observeEditorVisit(c,pair,"prepare",controls,action);
      check(prepared.value===expected && draft===expected);
      check(await c.decide({type:"authorize",stage:"prepare",observation:prepared.value})===true);
      session.guard();
      if (archive && resume) await archive.beforeSolve();
      const outcome=await session.execute(trial,(phase,solve)=>{
        show(phase,{trial,solve});
        c.send({type:"progress",phase,index});
        if (phase==="preview") inspect(false);
      });
      inspect(true);
      const result=JSON.stringify(outcome);
      const observed=await observeEditorVisit(c,pair,"read",{
        receipt:observation("Verified saved result",()=>result),
      },undefined);
      check(observed.value===result);
      check(await c.decide({type:"authorize",stage:"read",observation:observed.value})===true);
      session.guard();
      if (trial.inspect) {
        show("inspect",{trial});
        try {
          await inspectResult(c,pair,session,trial,ports.openInspection);
          rows[rows.length-1].inspected=trial.inspect.slice();
        }
        catch (error) {
          if (!c.valid()) throw error;
          throw Error("harness:viewport_unconfirmed");
        }
      }
      if (archive && resume) {
        show("archive",{trial});
        await archive.record();
      }
      show("verify",{trial});
      await c.checkpoint(700);
      if (handoff && "stopAfter" in handoff && rows.length===handoff.stopAfter && archive) {
        show("archive");
        await archive.save();
        return;
      }
    }
  } catch (error) {
    if (c.valid()) {
      const message=error instanceof Error ? error.message : "";
      // Only a bounded host diagnostic, never a raw error from an editor or provider.
      const issue=/^harness:[a-z_]{1,36}$/.test(message) ? message.slice(8) : "editor";
      const mismatch=error instanceof StudyResultMismatch && error.trial ? {mismatchTrial:error.trial} : {};
      c.send({type:"issue",issue,...mismatch});
      show("verify",{issue,...mismatch});
    }
    throw error;
  } finally { paired?.close(); }
}
