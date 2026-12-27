import { harness, poolMethods, availableTools, objectWith } from "../../../../desktop-shared/src/harness-tools.ts";
import { checkInspection, instruction, prepareProof, readTrial, type RecordOfTrial, type Trial } from "../../../../desktop-shared/src/harness-decision.ts";
import { observation, navigation } from "../../../../desktop-shared/src/leselang-gui-observation.ts";
import { readThermalLimits, type ThermalLimits } from "../../../../desktop-shared/src/harness-thermal.ts";
import { harnessEditorSession, prepareImport, type HarnessEditor, type SolveRevision } from "./harness-editor-session";
import { mountEditorStudy, type StudyControls, type EditorStudyView } from "./editor-study-port";
import { pairStudy, observeEditorVisit } from "./lese-study-visit";

export type HarnessProgress={
  phase:"pair"|"planning"|"prepare"|"project"|"preview"|"save"|"solve"|"inspect"|"verify"|"finish";
  rows:RecordOfTrial[]; trial?:Trial; selected?:number; issue?:string; solve?:SolveRevision;
};
type Control=StudyControls<HarnessProgress,HarnessEditor>;
function check(value:unknown):asserts value {
  if (!value) throw Error("harness:unconfirmed");
}
function decodeGrant(grant:Record<string,unknown>) {
  const methods=poolMethods(grant.methods);
  check(grant.observePause===true && !grant.bindScripts && methods.length===availableTools(methods).length);
  return {methods,limits:readThermalLimits(grant.thermal)};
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

export async function driveHarness({methods,limits}:{methods:string[]; limits:ThermalLimits},
  c:Control, inspect:(result:boolean)=>void, host:Window) {
  c.show({phase:"pair",rows:[]});
  const pair=await pairStudy(c,"harness");
  const session=harnessEditorSession(c,pair.recheck,pair.agents);
  const rows=session.history;
  const show=(phase:HarnessProgress["phase"],detail:Omit<HarnessProgress,"phase"|"rows">={})=>{
    c.show({phase,rows:rows.slice(),...detail});
  };
  let index=0;
  try {
    for (;;) {
      await c.beforeDispatch(session.verifyHistory);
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
        try { await inspectResult(c,pair,session,trial,host); }
        catch (error) {
          if (!c.valid()) throw error;
          throw Error("harness:viewport_unconfirmed");
        }
      }
      show("verify",{trial});
      await c.checkpoint(700);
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
  } finally { pair.close(); }
}

export function mountHarness(host:Window,view:EditorStudyView<HarnessProgress,HarnessEditor>) {
  return mountEditorStudy(host,view,{...harness,parse:decodeGrant,
    drive:(grant,c)=>driveHarness(grant,c,view.revealInspector,host)});
}
