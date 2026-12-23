import { fieldMission, fieldPlan, fieldEvidence, type FieldGoal, type FieldRow, type FieldStage } from "../../../../desktop-shared/src/field-mission.ts";
import type { Adapter } from "../../../../desktop-shared/src/lese-bridge.ts";
import { mountEditorStudy, type EditorStudyView, type StudyControls } from "./editor-study-port";
import { fieldStudy } from "./leselang-field-study.ts";
import { observeEditorVisit, pairStudy, readStudyReceipt as readFresh } from "./lese-study-visit";
import type { ProjectionWorkspace } from "./leselang-projection";
import { preflightStudyScripts } from "./study-script-preflight";
import { archiveStudyScripts } from "./study-script-archive";

export type FieldProgress = {
  stage:FieldStage; index:number; total:number; rows:FieldRow[];
  phase:"waiting"|"working"|"confirmed"; held?:boolean; correction?:string;
  goal:FieldGoal;
  choices?:ReturnType<typeof fieldEvidence>["choices"];
};
type Control = StudyControls<FieldProgress, ProjectionWorkspace>;
type Registry = Record<string,Adapter>;

export async function driveLeseField(goal:FieldGoal,r:Control,archive:boolean,showResult:()=>void) {
  const plan=fieldPlan(goal);
  const scripts=await preflightStudyScripts(r,archive,true);
  const pair=await pairStudy(r,"field");
  let closeSession:(()=>void)|undefined;
  let checking=false;
  const authorize=async(stage:string,observation:string,row?:FieldRow)=>{
    if (await r.decide({type:"authorize",stage,observation,...(row && {row})})!==true)
      throw Error("field:rejected");
    await r.beforeDispatch();
    pair.check();
  };
  try {
    const session=fieldStudy(r.host,r.editor,r,r.valid,{goal,maxJobs:plan.maxJobs},{
      pending:value=>r.pending(value),
      beforeDispatch:verify=>r.beforeDispatch(async()=>{
        pair.check();
        if (checking) await pair.recheck();
        await verify();
        pair.check();
      }),
    });
    closeSession=session.close;
    for (const [index,stage] of plan.stages.entries()) {
      let choices:FieldProgress["choices"];
      const progress=(phase:FieldProgress["phase"],correction?:string,held?:boolean)=>
        r.show({stage,index,total:plan.stages.length,goal,choices,phase,correction,held,rows:session.checkpoint()});
      let feedback:{issue:string}|undefined;
      progress("waiting");
      for (let attempt=0;;attempt++) {
        if (attempt>3) throw Error("field:budget");
        const visit=session.open();
        const {projection_report,...others}=visit.controls as Registry;
        const controls:Registry=projection_report ? {...others,receipt:projection_report} : others;
        const source=feedback ? undefined : await readFresh(r,pair,controls.receipt);
        const card=fieldEvidence(plan,index,"before",source?.proof ?? JSON.parse(controls.receipt.read().value));
        const buttons=visit.available();
        if (buttons.length!==card.buttons.length || buttons.some(k=>!card.buttons.includes(k)))
          throw Error("field:buttons_changed");
        if (card.choices) {
          choices=card.choices;
          progress("waiting",feedback?.issue);
        }
        if (source) await authorize("read",source.value);
        const action=await observeEditorVisit(r,pair,stage,controls,buttons,feedback);
        const wrongHold=action.receipt?.phase==="hold_requested" && plan.maxJobs===3;
        if (action.issue || action.receipt?.phase==="boundary_mismatch" || wrongHold) {
          feedback={issue:action.issue ?? (wrongHold ? "hold_mismatch" : "boundary_mismatch")};
          progress("waiting",feedback.issue);
          await r.checkpoint(600);
          continue;
        }
        if (!action.value) throw Error("field:unconfirmed");
        fieldEvidence(plan,index,"action",action.receipt);
        await authorize(stage,action.value);
        checking=stage==="save" || stage==="solve" || stage==="project";
        progress("working");
        // No repair loop after a write. A lost receipt leaves the UI pending
        // until the user reconciles the server-side project or job.
        const actual=await visit.confirm(action.value);
        const confirmed=await readFresh(r,pair,session.observe().receipt);
        if (actual!==confirmed.value) throw Error("field:readback");
        fieldEvidence(plan,index,"after",confirmed.proof);
        const row=stage==="solve" ? session.checkpoint().at(-1) : undefined;
        if (stage==="solve" && !pair.agents.some(id=>row?.workerId==="rust-agent-rpc@"+id))
          throw Error("field:wrong_worker");
        await authorize("read",actual,row);
        if (row) showResult();
        progress("confirmed",undefined,confirmed.proof.phase==="held");
        await r.checkpoint(row ? 1100 : 450);
        break;
      }
    }
    const rows=session.results();
    await r.beforeDispatch(session.checkHeads);
    if (scripts) await archiveStudyScripts(r,scripts,rows.at(-1)!,fieldMission.programs,session.checkHeads,rows);
    pair.check();
  } catch (error) {
    if (error instanceof Error && error.message==="field:superseded" && r.valid()) r.superseded();
    throw error;
  } finally {
    closeSession?.();
    pair.close();
  }
}

export function mountLeseField(host:Window,view:EditorStudyView<FieldProgress,ProjectionWorkspace>) {
  return mountEditorStudy(host, view, {
    ...fieldMission, scriptBindings:true,
    parse(grant) {
      if (grant.bindScripts!==undefined && grant.bindScripts!==true) throw Error("field:binding");
      return {goal:fieldPlan(grant.goal).goal,archive:grant.bindScripts===true};
    },
    drive:({goal,archive},r)=>driveLeseField(goal,r,archive,()=>view.revealInspector(true)),
  });
}
