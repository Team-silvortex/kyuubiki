import { harness, poolMethods, availableTools, objectWith } from "../../../../desktop-shared/src/harness-tools.ts";
import { checkInspection, instruction, prepareProof, readTrial, type RecordOfTrial, type Trial } from "../../../../desktop-shared/src/harness-decision.ts";
import { observation, navigation } from "../../../../desktop-shared/src/leselang-gui-observation.ts";
import { readThermalLimits, thermalLimits, type ThermalLimits } from "../../../../desktop-shared/src/harness-thermal.ts";
import { handoffMode, type Handoff } from "../../../../desktop-shared/src/harness-checkpoint.ts";
import { localStudyScripts } from "../api/beam-mission-client";
import { checkpointStore } from "./harness-project-checkpoint";
import { harnessEditorSession, prepareImport, type HarnessEditor, type SolveRevision } from "./harness-editor-session";
import { mountEditorStudy, type StudyControls, type EditorStudyView } from "./editor-study-port";
import { observePool, pairStudy, observeEditorVisit } from "./lese-study-visit";

export type HarnessProgress={
  phase:"pair"|"restore"|"archive"|"planning"|"prepare"|"project"|"preview"|"save"|"solve"|"inspect"|"verify"|"finish";
  rows:RecordOfTrial[]; trial?:Trial; selected?:number; issue?:string; solve?:SolveRevision;
};
type Control=StudyControls<HarnessProgress,HarnessEditor>;
function check(value:unknown):asserts value {
  if (!value) throw Error("harness:unconfirmed");
}
function decodeGrant(grant:Record<string,unknown>) {
  const methods=poolMethods(grant.methods);
  check(grant.observePause===true && !grant.bindScripts && methods.length===availableTools(methods).length);
  return {methods,limits:readThermalLimits(grant.thermal),handoff:handoffMode(grant.handoff)};
}

// Execute only camera/selection controls on the solution just read back.
// No model code, selector, job input or general GUI handle enters the VM.
async function inspectResult(c:Control, pair:Awaited<ReturnType<typeof pairStudy>>,
  session:ReturnType<typeof harnessEditorSession>, trial:Trial, host:Window) {
  const steps=trial.inspect;
  if (!steps) return;
  const open=host.__kyuubikiSpatialLeseVisit;
  if (!open) throw Error("harness:inspection_unavailable");
  await c.beforeDispatch(session.verifyHistory);
  session.guard();
  const visit=await open({actions:steps,maxSteps:steps.length});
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

export async function driveHarness({methods,limits,handoff}:{methods:string[]; limits:ThermalLimits; handoff?:Handoff},
  c:Control, inspect:(result:boolean)=>void, host:Window) {
  const resume=handoff && "resume" in handoff ? handoff.resume : undefined;
  c.show({phase:resume?"restore":"pair",rows:[]});
  let paired:Awaited<ReturnType<typeof pairStudy>>|undefined;
  const agents=(await observePool(c)).map(p=>p[0]);
  const session=harnessEditorSession(c,()=>{check(paired);return paired.recheck();},agents);
  const rows=session.history;
  const show=(phase:HarnessProgress["phase"],detail:Omit<HarnessProgress,"phase"|"rows">={})=>{
    c.show({phase,rows:rows.slice(),...detail});
  };
  try {
    const archive=handoff && checkpointStore(c,session,methods,agents);
    if (archive) await localStudyScripts().checkImport({requireHeads:true});
    if (resume && archive) {
      const snapshot=await archive.load(resume);
      limits=thermalLimits(snapshot.goal);
      inspect(true);
      show("restore");
      await c.checkpoint(550);
      await c.beforeDispatch(archive.recheck);
      check(await c.decide({type:"restore",programs:snapshot.programs})===true);
      session.guard();
      show("pair");
    }
    const pair=paired=await pairStudy(c,"harness");
    check(agents.length===pair.agents.length && agents.every(id=>pair.agents.includes(id)));
    let index=rows.length;
    for (;;) {
      await c.beforeDispatch(archive?.recheck ?? session.verifyHistory);
      session.guard();
      show("planning");
      const raw=await c.decide({type:"decide",count:rows.length});
      session.guard();
      if ((raw as {action?:unknown})?.action!=="solve") {
        const end=instruction(raw,methods,rows);
        check(end.action==="finish");
        show("finish");
        try {
          const selected=await session.select(end.selection);
          // The last trial already has a live receipt. Switching back needs
          // a new read-only observation of the committed editor, not a solve.
          if (end.selection!==rows.length) {
            const proof=JSON.stringify(selected);
            const observed=await observeEditorVisit(c,pair,"selection",{
              receipt:observation("Displayed saved trial",()=>{session.guard();return proof;}),
            },undefined);
            check(observed.value===proof);
            check(await c.decide({type:"authorize",stage:"selection",observation:observed.value})===true);
            // The visit confirms what was displayed, not that another editor
            // left the library untouched while the acknowledgement was in flight.
            await c.beforeDispatch(session.verifyHistory);
            session.guard();
          }
        } catch (error) {
          if (!c.valid() || (error instanceof Error &&
              (error.message==="harness:superseded" || error.message==="harness:result_mismatch"))) throw error;
          throw Error("harness:selection_unconfirmed");
        }
        if (archive && resume) {
          show("archive");
          await archive.finish(end.selection);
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
          await inspectResult(c,pair,session,trial,host);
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
      c.send({type:"issue",issue});
      show("verify",{issue});
    }
    throw error;
  } finally { paired?.close(); }
}

export function mountHarness(host:Window,view:EditorStudyView<HarnessProgress,HarnessEditor>) {
  return mountEditorStudy(host,view,{...harness,scriptBindings:true,parse:decodeGrant,
    drive:(grant,c)=>driveHarness(grant,c,view.revealInspector,host)});
}
