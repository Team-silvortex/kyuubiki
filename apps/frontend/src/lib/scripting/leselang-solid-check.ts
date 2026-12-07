import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { faceVector, projectSolidSupport, solidSide, type FaceVector, type SolidClamp, type SolidSide } from "../models/solid-face-case.ts";
import { solidControlAccess } from "./leselang-solid-face.ts";
import { elementOrder } from "../models/solid-element-order.ts";

type Host = Pick<ReturnType<typeof installGuiAutomation>["host"],"surface"|"state"|"invoke">;
export type SolidCheckGrant = {side:SolidSide; force:FaceVector; support:SolidClamp;elementOrder?:"P1"|"P2";resumeFrom?:string}|{study:"cantilever_axes"};
type Face = {scope:string; faceToken:string; side:SolidSide; total_force_n:FaceVector|null; pressure_pa?:number; support:string};
type Stage = "support"|"load"|"start"|"submitting"|"submitted"|"failed";

// The admission grant is single-use. Only Orchestra can issue a recoverable runId.
export async function createSolidCheckControls(host:Host, grant:SolidCheckGrant) {
  const fixed="study" in grant;
  if (fixed && (grant.study!=="cantilever_axes" || Object.keys(grant).length!==1)) throw new Error("Invalid cantilever study grant.");
  const order=fixed?"P1":elementOrder(grant.elementOrder);
  const resumeFrom=fixed?undefined:grant.resumeFrom;
  if (resumeFrom!==undefined && (order!=="P2" || typeof resumeFrom!=="string" || !/^[A-Za-z0-9_-]{1,256}$/.test(resumeFrom)))
    throw new Error("Expected a failed Tet10 study ID.");
  const side=fixed?"x_max":solidSide(grant.side), force=fixed?null:faceVector(grant.force), support=fixed?null:projectSolidSupport(grant.support);
  if (host.surface!=="workbench" || (!fixed && (support==="three_points" || support==="clamp_"+side || !force?.some(v=>v!==0))))
    throw new Error("Expected a nonzero face load and a different clamped face.");
  let face=(await host.invoke("model/inspectSolidFace",{side}) as {solid:Face}).solid;
  const access=()=>solidControlAccess(host,face.scope);
  let stage:Stage=fixed?"start":"support", value=JSON.stringify({status:"ready"});
  const fail=(error:unknown)=>{
    stage="failed";
    value=JSON.stringify({status:"failed",error:String(error).slice(0,400)});
  };
  function button(step:Stage, title:string, act:()=>Promise<void>|void) {
    let used=false;
    return {
      read:()=>({role:"button",title,value:step,enabled:!used && stage===step && access()==="ready",editable:false,clicks:Number(used)}),
      async click(ctx:{commit(fn:()=>void):void}) {
        let pending:Promise<void>|void=undefined;
        ctx.commit(()=>{
          const reason=access();
          if (reason==="draft_conflict") throw new Error(reason);
          if (used || stage!==step || reason!=="ready") throw new Error("Solid study grant is stale.");
          used=true;
          pending=act();
        });
        try { await pending; } catch (error) { fail(error); throw error; }
      },
    };
  }
  return {
    ...(fixed?{}:{study_support:button("support","Set study support",async()=>{
      if (face.support!==support) face=(await host.invoke("model/setSolidSupport",{side,faceToken:face.faceToken,support}) as {solid:Face}).solid;
      stage="load";
    }),
    study_load:button("load","Set study face load",async()=>{
      if (face.pressure_pa!==undefined || !force!.every((v,i)=>face.total_force_n?.[i]===v))
        face=(await host.invoke("model/setSolidFace",{side,faceToken:face.faceToken,total_force_n:force}) as {solid:Face}).solid;
      stage="start";
    })}),
    study_start:button("start",fixed?"Submit directional cantilever comparison":"Submit three mesh levels",async()=>{
      stage="submitting"; value=JSON.stringify({status:stage});
      const {study}=await host.invoke("model/startSolidStudy",{side,faceToken:face.faceToken,...(fixed?{study:"cantilever_axes"}:{elementOrder:order}),...(resumeFrom && {resumeFrom})}) as {study:{runId:string;status:string}};
      if (study?.status!=="submitted" || typeof study.runId!=="string" || !/^[A-Za-z0-9_-]{1,256}$/.test(study.runId))
        throw new Error("Unconfirmed admission; inspect job history before retrying.");
      stage="submitted";value=JSON.stringify(study);
    }),
    study_report:{read:()=>{
      const reason=access();
      if (reason==="stale") throw new Error("Solid study observation is stale.");
      return {role:"text_field",title:"This solid study",value:reason==="draft_conflict" && ["support","load","start"].includes(stage) ?
        JSON.stringify({status:reason}) : value,enabled:true,editable:false,clicks:0};
    }},
  };
}

export async function createSolidStudyObservation(host:Host,runId:string) {
  const scope=(host.state() as {solidFaceScope?:string}).solidFaceScope;
  if (host.surface!=="workbench" || !scope) throw new Error("Select a Workbench project.");
  const {study}=await host.invoke("model/readSolidStudy",{runId}) as {study:{runId:string}};
  if (study?.runId!==runId) throw new Error("Study receipt mismatch.");
  const value=JSON.stringify(study);
  return {study_report:{read() {
    if (solidControlAccess(host,scope)==="stale") throw new Error("Study observation is stale.");
    return {role:"text_field",title:"Orchestra study",value,enabled:true,editable:false,clicks:0};
  }}};
}
