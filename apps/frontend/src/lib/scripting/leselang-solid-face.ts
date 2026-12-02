import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import { faceVector, solidSide, type FaceVector, type SolidSide } from "../models/solid-face-case.ts";

type Host = ReturnType<typeof installGuiAutomation>["host"];
type Receipt = {scope:string;faceToken:string;side:SolidSide;total_force_n:FaceVector|null;projectId:string};
export async function createSolidFaceControls(host:Host, side:SolidSide, edit?:FaceVector|null) {
  if (host.surface !== "workbench") throw new Error("Expected Workbench.");
  solidSide(side);
  const force = edit == null ? edit : faceVector(edit);
  const inspect = await host.invoke("model/inspectSolidFace",{side}) as {solid:Receipt};
  let receipt = inspect.solid, consumed = false;
  const current = () => (host.state() as {solidFaceScope?:string}).solidFaceScope === receipt.scope;
  const observation = {read() {
    if (!current()) throw new Error("Solid face observation is stale.");
    return {role:"text_field",title:"Solid face force",enabled:true,editable:false,clicks:0,
      value:JSON.stringify({projectId:receipt.projectId,side:receipt.side,total_force_n:receipt.total_force_n})};
  }};
  if (force === undefined) {
    const {check}=await host.invoke("model/inspectSolidMeshes",{}) as {check:unknown};
    return {face_report:observation,mesh_report:{read() {
      const observed=observation.read();
      return {...observed,title:"Solid displacement check snapshot",value:JSON.stringify(check)};
    }}};
  }
  return {face_report:observation, set_face:{
    read:()=>({role:"button",title:"Set solid face force",value:side,enabled:!consumed && current(),editable:false,clicks:Number(consumed)}),
    async click(context:{commit(fn:()=>void):void}) {
      let result:Promise<unknown> | undefined;
      context.commit(()=>{
        if (consumed || !current()) throw new Error("Solid face grant is stale.");
        consumed = true;
        result = host.invoke("model/setSolidFace",{side,faceToken:receipt.faceToken,total_force_n:force});
      });
      receipt = (await result as {solid:Receipt}).solid;
    },
  }};
}
