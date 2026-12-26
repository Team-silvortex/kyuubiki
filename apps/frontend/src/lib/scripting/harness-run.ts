import { harness, poolMethods, availableTools, objectWith } from "../../../../desktop-shared/src/harness-tools.ts";
import { instruction, prepareProof, readTrial, type RecordOfTrial, type Trial } from "../../../../desktop-shared/src/harness-decision.ts";
import { observation, navigation } from "../../../../desktop-shared/src/leselang-gui-observation.ts";
import { readThermalLimits, type ThermalLimits } from "../../../../desktop-shared/src/harness-thermal.ts";
import { harnessEditorSession, prepareImport, type HarnessEditor } from "./harness-editor-session";
import { mountEditorStudy, type StudyControls, type EditorStudyView } from "./editor-study-port";
import { pairStudy, observeEditorVisit } from "./lese-study-visit";

export type HarnessProgress={
  phase:"pair"|"planning"|"prepare"|"project"|"preview"|"save"|"solve"|"verify"|"finish";
  rows:RecordOfTrial[]; trial?:Trial; selected?:number; issue?:string;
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

export async function driveHarness({methods,limits}:{methods:string[]; limits:ThermalLimits},
  c:Control, inspect:(result:boolean)=>void) {
  c.show({phase:"pair",rows:[]});
  const pair=await pairStudy(c,"harness");
  const session=harnessEditorSession(c,pair.recheck,pair.agents);
  const rows=session.history;
  const show=(phase:HarnessProgress["phase"],trial?:Trial,selected?:number,issue?:string)=>{
    c.show({phase,trial,rows:rows.slice(),selected,issue});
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
        await c.beforeDispatch(session.verifyHistory);
        show("finish",undefined,end.selection);
        return;
      }
      check(++index<=harness.maxSolves);
      const decision=objectWith(raw,["action","trial"]);
      const trial=readTrial(decision.trial,methods,rows,limits);
      // Parse through Workbench's own file import contract before any write.
      prepareImport(trial.input,"Harness");
      show("prepare",trial);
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
      const outcome=await session.execute(trial,phase=>{
        show(phase,trial);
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
      show("verify",trial);
      await c.checkpoint(700);
    }
  } catch (error) {
    if (c.valid()) {
      const message=error instanceof Error ? error.message : "";
      // Only a bounded host diagnostic, never a raw error from an editor or provider.
      const issue=/^harness:[a-z_]{1,36}$/.test(message) ? message.slice(8) : "editor";
      c.send({type:"issue",issue});
      show("verify",undefined,undefined,issue);
    }
    throw error;
  } finally { pair.close(); }
}

export function mountHarness(host:Window,view:EditorStudyView<HarnessProgress,HarnessEditor>) {
  return mountEditorStudy(host,view,{...harness,parse:decodeGrant,
    drive:(grant,c)=>driveHarness(grant,c,view.revealInspector)});
}
