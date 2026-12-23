import { inspectBeamIntent, leseBeam, type BeamReading, type GuidedLoad } from "../../../../desktop-shared/src/beam-mission.ts";
import type { Adapter } from "../../../../desktop-shared/src/lese-bridge.ts";
import { createBeamSession, type BeamStage } from "./beam-authoring-session.ts";
import type { BeamEditor } from "../workbench/beam-editor";
import type { StudyControls } from "./editor-study-port";
import { observeEditorVisit, type pairStudy } from "./lese-study-visit.ts";

type Visit = Awaited<ReturnType<typeof pairStudy>>;
type Controls = Pick<StudyControls<unknown,BeamEditor>,
  "host"|"editor"|"valid"|"decide"|"beforeDispatch"|"requireActive">;

// The VM can prepare at most one card. The independent Hub comparison below
// must finish while that card is still current, before any editor mutation.
export function createLeseBeamAuthor(control:Controls, visit:Visit, forceN:GuidedLoad) {
  const session = createBeamSession(control.host,control.editor,control.valid,{kind:"study"});
  let pending: {step:BeamStage; value:string; read():string} | undefined;
  let repairCount=0;
  const check=()=>{
    visit.check();
    if (!session.isCurrent()) throw Error("beam:context_changed");
  };
  async function prepare(step:BeamStage, first?:BeamReading) {
    check();
    if (pending || step!==session.next) throw Error("beam:stale_stage");
    let feedback: {issue:string} | undefined;
    while (true) {
      const controls=session.controls(step);
      const button=step==="result" ? undefined : leseBeam.buttons[step];
      const result=await observeEditorVisit(control,visit,step,controls as Record<string,Adapter>,button,feedback);
      check();
      let issue=result.issue;
      let depthMm: number | undefined;
      if (!issue && step!=="result") {
        ({depthMm,issue}=inspectBeamIntent(step,result.receipt,forceN,first));
      }
      if (issue) {
        if (++repairCount>3) throw Error("beam:repair_limit");
        feedback={issue};
        continue;
      }
      const value=result.value;
      if (!value || controls.receipt.read().value!==value) throw Error("beam:readback");
      if (await control.decide({type:"authorize",stage:step,observation:value})!==true)
        throw Error("beam:unconfirmed");
      check();
      pending={step,value,read:()=>controls.receipt.read().value};
      return depthMm;
    }
  }
  return {
    get next() { return session.next; },
    isCurrent:session.isCurrent, close:session.close, prepare,
    async commit(step:BeamStage) {
      check();
      const card=pending;
      if (!card || card.step!==step || card.read()!==card.value) throw Error("beam:missing_receipt");
      pending=undefined;
      if (step!=="result") await session.commitPrepared(card.value);
      const observed=card.read();
      await session.confirm(observed);
      return observed;
    },
  };
}
