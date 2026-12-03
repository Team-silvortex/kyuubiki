import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { faceVector, projectSolidSupport, solidSide, type FaceVector, type ProjectSolidSupport, type SolidSide } from "../models/solid-face-case.ts";
import { meshReportParts } from "./leselang-report-parts.ts";

type Host = ReturnType<typeof installGuiAutomation>["host"];
export function solidControlAccess(host:Pick<Host,"state">,scope:string) {
  const state=host.state() as {solidFaceScope?:string;solidFaceDraftConflict?:boolean};
  return state.solidFaceScope!==scope ? "stale" : state.solidFaceDraftConflict ? "draft_conflict" : "ready";
}
export type SolidEdit = FaceVector | null | {support:ProjectSolidSupport};
type Receipt = {scope:string;faceToken:string;side:SolidSide;total_force_n:FaceVector|null;projectId:string;support:ProjectSolidSupport};
export async function createSolidFaceControls(host:Host, side:SolidSide, edit?:SolidEdit) {
  if (host.surface !== "workbench") throw new Error("Expected Workbench.");
  solidSide(side);
  const support = edit && !Array.isArray(edit) ? projectSolidSupport(edit.support) : undefined;
  const force = support || edit == null ? undefined : faceVector(edit);
  const inspect = await host.invoke("model/inspectSolidFace",{side}) as {solid:Receipt};
  let receipt = inspect.solid, consumed = false;
  const access=()=>solidControlAccess(host,receipt.scope);
  const observation = {read() {
    if (access()==="stale") throw new Error("Solid face observation is stale.");
    return {role:"text_field",title:"Solid face force",enabled:true,editable:false,clicks:0,
      value:JSON.stringify({projectId:receipt.projectId,side:receipt.side,total_force_n:receipt.total_force_n,support:receipt.support})};
  }};
  if (edit === undefined) {
    const {check}=await host.invoke("model/inspectSolidMeshes",{}) as {check:unknown};
    const reports=Object.entries(meshReportParts(JSON.stringify(check))).map(([id,value])=>
      [id,{read:()=>({...observation.read(),title:"Solid displacement check snapshot",value})}]);
    return {face_report:observation,...Object.fromEntries(reports)};
  }
  return {face_report:observation, [support ? "set_support" : "set_face"]:{
    read:()=>({role:"button",title:support ? "Set project support" : "Set solid face force",value:support ?? side,enabled:!consumed && access()==="ready",editable:false,clicks:Number(consumed)}),
    async click(context:{commit(fn:()=>void):void}) {
      let result:Promise<unknown> | undefined;
      context.commit(()=>{
        const reason=access();
        if (reason==="draft_conflict") throw new Error(reason);
        if (consumed || reason!=="ready") throw new Error("Solid face grant is stale.");
        consumed = true;
        result = support ? host.invoke("model/setSolidSupport",{side,faceToken:receipt.faceToken,support})
          : host.invoke("model/setSolidFace",{side,faceToken:receipt.faceToken,total_force_n:force ?? null});
      });
      receipt = (await result as {solid:Receipt}).solid;
    },
  }};
}
