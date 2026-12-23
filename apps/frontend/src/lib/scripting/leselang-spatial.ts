import type { Truss3dJobInput } from "../api/fem-3d";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import type { SpatialObservation } from "../workbench/spatial-observation";
import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";

type Host=Pick<ReturnType<typeof installGuiAutomation>["host"],"surface"|"state"|"invoke">;
export type SpatialEditor = {model:Truss3dJobInput; context:WorkbenchProjectContext; scene:SpatialObservation|null};
export type SpatialGrant = {target:"loads"|"supports"; view:"front"|"right"|"top"|"iso"} | {target:"overview"};
type Step="select"|"view"|"focus"|"reset"|"done";

const planes={front:"XZ",right:"YZ",top:"XY",iso:"isometric"} as const;
const views=Object.keys(planes);
const groupsForInspection={loads:"nodes with an applied load",supports:"nodes with a restrained axis"} as const;
function spatialCard(grant:SpatialGrant, step:Exclude<Step,"done">) {
  const mission=grant.target==="overview" ? "Return to the isometric overview without changing selection." :
    "Inspect "+groupsForInspection[grant.target]+" in the "+planes[grant.view]+" view.";
  const task=step==="select" ? "Choose the requested group of nodes." :
    step==="view" ? "Choose the requested orthographic view. The view to select is not determined by the current camera." :
    step==="focus" ? "Center the selected nodes." : "Restore the overview.";
  const options:Record<string,string>=step==="select" ? {select_loads:groupsForInspection.loads,select_supports:groupsForInspection.supports} :
    step==="view" ? Object.fromEntries(Object.entries(planes).map(([name,plane])=>["view_"+name,plane])) :
    {[step]:task};
  return {mission,step,task:task+' Propose one button. Then read "receipt".',options};
}
function requireState(ok:unknown,reason="context_changed"):asserts ok {
  if (!ok) throw Error("spatial:"+reason);
}
const same=(a:readonly number[],b:readonly number[])=>a.length===b.length && a.every((n,i)=>n===b[i]);
function targets(model:Truss3dJobInput) {
  const loads:number[]=[], supports:number[]=[];
  for (const [i,n] of model.nodes.entries()) {
    requireState([n.load_x,n.load_y,n.load_z].every(Number.isFinite) &&
      [n.fix_x,n.fix_y,n.fix_z].every(b=>typeof b==="boolean"),"invalid_node");
    if (n.load_x!==0 || n.load_y!==0 || n.load_z!==0) loads.push(i);
    if (n.fix_x || n.fix_y || n.fix_z) supports.push(i);
    requireState(loads.length<=256 && supports.length<=256,"selection_limit");
  }
  return {loads,supports};
}

// The VM gets only controls for one step. A proposal never changes the
// selection or camera. The host must see the exact observation to confirm.
export async function spatialVisit(host:Host, editor:()=>SpatialEditor, grant:SpatialGrant, valid:()=>boolean) {
  requireState(host.surface==="workbench" && grant && (grant.target==="overview" ?
    Object.keys(grant).length===1 : Object.keys(grant).length===2 &&
      ["loads","supports"].includes(grant.target) && views.includes(grant.view)),"grant");
  const target=grant.target;
  const preset=grant.target==="overview" ? "iso" : grant.view;
  const {model,context}=editor();
  const alive=captureWorkbenchDocumentAuthority(), bound=context.capture();
  const snapshot=()=>host.state() as WorkbenchScriptSnapshot;
  const initial=snapshot(), token=initial.selectionModelToken;
  let closed=false, busy=false, revision=0;
  let step:Step=target==="overview" ? "reset" : "select";
  let last="";
  let selected=initial.selectedTruss3dNodeIndices.slice(), anchor=initial.selectedNode, element=initial.selectedElement;
  function capture() {
    requireState(!closed && alive() && valid() && bound() && !context.navigation.current());
    const s=snapshot(), e=editor();
    requireState(s.studyKind==="truss_3d" && token && s.selectionModelToken===token &&
      s.selectedProjectId===initial.selectedProjectId && s.selectedModelId===initial.selectedModelId &&
      s.selectedVersionId===initial.selectedVersionId && s.hasResult===initial.hasResult &&
      !s.truss3dLinkMode && !s.truss3dBoxSelectMode && !s.memberDraftNodeIndices.length &&
      e.context===context && e.model===model && e.scene);
    return {scene:e.scene,state:s};
  }
  let before={...capture().scene};
  function unchanged() {
    const {scene,state}=capture();
    requireState(scene.camera===before.camera && scene.projection===before.projection &&
      scene.focusRevision===before.focusRevision && scene.resetRevision===before.resetRevision &&
      state.selectedNode===anchor && state.selectedElement===element &&
      same(selected,state.selectedTruss3dNodeIndices) && same(selected,scene.selected));
  }

  const groups=target==="overview" ? {loads:[],supports:[]} : targets(model);
  const indices=target==="overview" ? [] : groups[target];
  const query={kind:"indices",indices};
  let members=0;
  if (target!=="overview") {
    requireState(indices.length,"empty");
    unchanged();
    const reply=await host.invoke("state/inspectModelBatch",{query,token}) as Record<string,unknown>;
    unchanged();
    requireState(reply?.ok && reply.action==="state/inspectModelBatch" && !reply.contextChanged &&
      reply.nodes===indices.length && Number.isSafeInteger(reply.touchingMembers) &&
      Number(reply.touchingMembers)>=0 && Number(reply.touchingMembers)<=model.elements.length,"inspection");
    members=Number(reply.touchingMembers);
  }

  async function commit(at:Exclude<Step,"done">) {
    const action=at==="select" ? "selection/query3d" : at==="view" ? "viewport/set3dView" :
      at==="focus" ? "viewport/focus3d" : "viewport/reset3d";
    const args=at==="select" ? {token,query} : at==="view" ? {preset,projection:"ortho"} : {};
    const response=await host.invoke(action,args) as Record<string,unknown>;
    requireState(response?.ok && response.action===action && !response.contextChanged,"unconfirmed");
    if (at==="select") {
      requireState(response.selectedNodes===indices.length,"unconfirmed");
      selected=indices;
      anchor=indices[0];
      element=null;
    }
    // The camera update is a separate React effect. Wait only for commits,
    // never dispatch the action again if an observation is missing.
    for (let i=0;i<12;i++) {
      const {scene,state}=capture();
      const selection=state.selectedNode===anchor && state.selectedElement===element &&
        same(selected,state.selectedTruss3dNodeIndices) && same(selected,scene.selected);
      const oriented=state.truss3dViewPreset===preset && scene.orientation===preset &&
        state.truss3dProjectionMode==="ortho" && scene.projection==="ortho";
      const {zoom,panX,panY}=scene.camera;
      const ok=at==="select" ? scene.camera===before.camera && scene.projection===before.projection :
        at==="view" ? oriented :
        at==="focus" ? oriented && scene.focusRevision===before.focusRevision+1 && scene.centered(selected) :
        scene.resetRevision===before.resetRevision+1 && scene.orientation==="iso" &&
          state.truss3dViewPreset==="iso" && zoom===1 && panX===0 && panY===0;
      if (selection && ok) {
        before={...scene};
        step=at==="select" ? "view" : at==="view" ? "focus" : "done";
        last=JSON.stringify({step:at,phase:"confirmed",nonce:crypto.randomUUID(),
          selected:selected.length,orientation:scene.orientation,projection:scene.projection,zoom,
          ...(at==="select" && {target,touchingMembers:members}),
          ...(at==="focus" && {centered:true})});
        return last;
      }
      await new Promise(resolve=>setTimeout(resolve,16));
    }
    throw Error("spatial:unconfirmed");
  }
  function receipt(read:()=>string):Adapter {
    return {read:()=>({role:"text_field",title:"Spatial inspection",value:read(),enabled:true,editable:false,clicks:0})};
  }
  function open() {
    unchanged();
    requireState(step!=="done" && !busy,"closed");
    const at=step, id=++revision;
    const card=spatialCard(target==="overview" ? {target} : {target,view:preset},at);
    const buttons=Object.keys(card.options);
    const expected=at==="select" ? "select_"+target : at==="view" ? "view_"+preset : at;
    const facts=at==="select" ? {loads:groups.loads.length,supports:groups.supports.length} :
      {selected:selected.length,orientation:before.orientation,projection:before.projection};
    const check=()=>{requireState(id===revision && !busy && step===at,"expired");unchanged();};
    let chosen="";
    let value=JSON.stringify({step:at,phase:"ready",nonce:crypto.randomUUID(),...facts});
    const controls:Record<string,Adapter>={receipt:receipt(()=>{check();return value;})};
    for (const name of buttons) controls[name]={
      read(){check();return {role:"button",title:name,value:name,enabled:!chosen,editable:false,clicks:Number(chosen===name)};},
      click(ctx){ctx.commit(()=>{
        check();
        requireState(!chosen,"duplicate");
        chosen=name;
        const feedback=name===expected ? undefined :
          "No action dispatched. Proposed: "+card.options[name]+". Requested: "+card.options[expected]+". Choose a different option.";
        value=JSON.stringify({step:at,phase:name===expected?"prepared":"mismatch",choice:name,feedback,nonce:crypto.randomUUID()});
      });},
    };
    return {controls,step:at,card:()=>{check();return {...card,options:{...card.options}};},async confirm(observed:string) {
      check();
      revision++;
      requireState(chosen===expected && value===observed,"receipt");
      busy=true;
      try { return await commit(at); }
      catch(error) { closed=true; throw error; }
      finally { busy=false; }
    }};
  }
  function observe() {
    unchanged();
    const id=revision;
    requireState(!busy && last,"unconfirmed");
    return {receipt:receipt(()=>{
      unchanged();
      requireState(id===revision && !busy,"expired");
      return last;
    })};
  }
  return {open,observe,close(){closed=true;}};
}
