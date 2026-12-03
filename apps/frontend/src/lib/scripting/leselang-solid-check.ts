import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { faceVector, projectSolidSupport, solidSide, type FaceVector, type SolidClamp, type SolidSide } from "../models/solid-face-case.ts";
import type { checkSolidMeshes } from "../workbench/solid-mesh-check";

type Host = Pick<ReturnType<typeof installGuiAutomation>["host"],"surface"|"state"|"invoke">;
export type SolidCheckGrant = {side:SolidSide; force:FaceVector; support:SolidClamp};
type Face = {scope:string; faceToken:string; side:SolidSide; total_force_n:FaceVector|null; support:string};
type Result = Awaited<ReturnType<typeof checkSolidMeshes>>;
type Stage = "support"|"load"|"start"|"running"|"done"|"failed";

// Each grant owns its result promise. Never use the workspace's last report as this run's result.
export async function createSolidCheckControls(host:Host, grant:SolidCheckGrant) {
  const side=solidSide(grant.side), force=faceVector(grant.force), support=projectSolidSupport(grant.support);
  if (host.surface!=="workbench" || support==="three_points" || support==="clamp_"+side || !force.some(v=>v!==0))
    throw new Error("Expected a nonzero face load and a different clamped face.");
  const runId=crypto.randomUUID();
  let face=(await host.invoke("model/inspectSolidFace",{side}) as {solid:Face}).solid;
  const current=()=>(host.state() as {solidFaceScope?:string}).solidFaceScope===face.scope;
  let stage:Stage="support", value=JSON.stringify({runId,status:"ready"});
  const fail=(error:unknown)=>{
    stage="failed";
    value=JSON.stringify({runId,status:"failed",error:String(error).slice(0,400)});
  };
  function button(step:Stage, title:string, act:()=>Promise<void>|void) {
    let used=false;
    return {
      read:()=>({role:"button",title,value:step,enabled:!used && stage===step && current(),editable:false,clicks:Number(used)}),
      async click(ctx:{commit(fn:()=>void):void}) {
        let pending:Promise<void>|void=undefined;
        ctx.commit(()=>{
          if (used || stage!==step || !current()) throw new Error("Solid study grant is stale.");
          used=true;
          pending=act();
        });
        try { await pending; } catch (error) { fail(error); throw error; }
      },
    };
  }
  return {
    study_support:button("support","Set study support",async()=>{
      if (face.support!==support) face=(await host.invoke("model/setSolidSupport",{side,faceToken:face.faceToken,support}) as {solid:Face}).solid;
      stage="load";
    }),
    study_load:button("load","Set study face load",async()=>{
      if (!force.every((v,i)=>face.total_force_n?.[i]===v))
        face=(await host.invoke("model/setSolidFace",{side,faceToken:face.faceToken,total_force_n:force}) as {solid:Face}).solid;
      stage="start";
    }),
    study_start:button("start","Submit three mesh levels",()=>{
      stage="running"; value=JSON.stringify({runId,status:"running"});
      void host.invoke("model/checkSolidMeshes",{side,faceToken:face.faceToken}).then(raw=>{
        const {check}=raw as {check:Result};
        if (!current() || !["stable","unstable"].includes(check.status) || check.projectSupport!==support ||
            check.rows.length!==3 || new Set(check.rows.map(r=>r.jobId)).size!==3 || check.jobId!==check.rows[2].jobId)
          throw new Error("Incomplete or superseded solid study.");
        const rows=check.rows.map(r=>{
          if (!r.balance) throw new Error("Missing solid support balance.");
          return {jobId:r.jobId,nodes:r.nodes,displacement:r.displacement,reaction:r.balance.reaction,reactionMoment:r.balance.reactionMoment};
        });
        value=JSON.stringify({runId,status:check.status,support,probeStatus:check.probeStatus,rows});
        stage="done";
      }).catch(fail);
    }),
    study_report:{read:()=>{
      if (!current()) throw new Error("Solid study observation is stale.");
      return {role:"text_field",title:"This solid study",value,enabled:true,editable:false,clicks:0};
    }},
  };
}
