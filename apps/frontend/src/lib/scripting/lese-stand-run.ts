import { checkStandGoal, standMission, standButtons, standStages, type StandBrief, type StandStage } from "../../../../desktop-shared/src/stand-mission.ts";
import { mountEditorStudy, type EditorStudyView, type StudyControls } from "./editor-study-port";
import { standStudy, type StandEditor } from "./leselang-stand";
import { observeEditorVisit, pairStudy, readStudyReceipt } from "./lese-study-visit";
import { preflightStudyScripts } from "./study-script-preflight";
import { archiveStudyScripts } from "./study-script-archive";
import type { ReviewFrame } from "../models/study-review";

type Session=ReturnType<typeof standStudy>;
export type StandProgress = ReturnType<Session["progress"]> & {
  brief:StandBrief;
  stage:StandStage; index:number; total:number; rows:ReturnType<Session["checkpoint"]>;
  phase:"waiting"|"working"|"confirmed"; correction?:string; best?:number|null;
  frames?:ReadonlyMap<string,ReviewFrame>;
};
type Control=StudyControls<StandProgress,StandEditor>;

async function run(brief:StandBrief,archive:boolean,r:Control,showResult:()=>void) {
  const scripts=await preflightStudyScripts(r,archive);
  const pair=await pairStudy(r,"stand");
  const frames=new Map<string,ReviewFrame>();
  let session:Session|undefined, checking=false;
  async function accept(stage:string,observation:string,row?:StandProgress["rows"][number]) {
    if (await r.decide({type:"authorize",stage,observation,...(row && {row})})!==true)
      throw Error("stand:rejected");
    await r.beforeDispatch();
    pair.check();
  }
  try {
    session=standStudy(r.host,r.editor,r,r.valid,brief,{
      pending:value=>r.pending(value),
      reviewed:frame=>frames.set(frame.jobId,frame),
      beforeDispatch:verify=>r.beforeDispatch(async()=>{
        pair.check();
        if (checking) await pair.recheck();
        await verify();
        pair.check();
      }),
      verifyWorker(workerId) {
        if (!pair.agents.some(id=>workerId==="rust-agent-rpc@"+id)) throw Error("stand:wrong_worker");
      },
    });
    const study=session;
    const sequence=standStages(brief);
    for (const [index,stage] of sequence.entries()) {
      const base=study.progress().base;
      const progress=(phase:StandProgress["phase"],correction?:string)=>{
        const done=index===sequence.length-1 && phase==="confirmed";
        r.show({...study.progress(),brief,base,phase,stage,index,total:sequence.length,correction,
          rows:study.checkpoint(),...(done && {best:study.results().best,frames})});
      };
      progress("waiting");
      let feedback:{issue:string}|undefined;
      for (let attempt=0;;attempt++) {
        if (attempt>3) throw Error("stand:budget");
        const visit=study.open();
        if (visit.step!==stage) throw Error("stand:order");
        if (!feedback) {
          const {value}=await readStudyReceipt(r,pair,visit.controls.receipt);
          await accept("read",value);
        }
        const result=await observeEditorVisit(r,pair,stage,visit.controls,standButtons[stage],feedback);
        const issue=result.issue ?? (result.receipt?.phase==="rejected" ? result.receipt.reason : undefined);
        if (issue) {
          feedback={issue};
          progress("waiting",issue);
          await r.checkpoint(600);
          continue;
        }
        if (!result.value || result.receipt?.stage!==stage || result.receipt?.phase!=="prepared")
          throw Error("stand:unconfirmed");
        await accept(stage,result.value);
        checking=stage==="save" || stage==="solve" || stage==="project";
        progress("working");
        // Repair applies to proposals only: never reissue a committed action.
        const reply=await visit.confirm(result.value);
        const confirmed=await readStudyReceipt(r,pair,study.observe().receipt);
        if (reply!==confirmed.value) throw Error("stand:readback");
        const row=stage==="solve"?study.checkpoint().at(-1):undefined;
        await accept("read",reply,row);
        if (row) showResult();
        progress("confirmed");
        await r.checkpoint(row ? 1000 : 320);
        break;
      }
    }
    const {trials}=study.results();
    const last=trials.at(-1)!.proofs.at(-1)!;
    await r.beforeDispatch(study.verifyHead);
    if (scripts) await archiveStudyScripts(r,scripts,last,standMission.programs,study.verifyHead);
    pair.check();
  } catch(error) {
    if (error instanceof Error && error.message==="stand:superseded" && r.valid()) r.superseded();
    throw error;
  } finally {session?.close();pair.close();}
}

export function mountLeseStand(host:Window,view:EditorStudyView<StandProgress,StandEditor>) {
  return mountEditorStudy(host,view,{
    ...standMission,scriptBindings:true,
    parse(grant) {
      if (grant.bindScripts!==undefined && grant.bindScripts!==true) throw Error("stand:scope");
      return {brief:checkStandGoal(grant.goal),archive:grant.bindScripts===true};
    },
    drive:({brief,archive},r)=>run(brief,archive,r,()=>view.revealInspector(true)),
  });
}
