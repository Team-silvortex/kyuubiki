import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import type { JobState } from "../api/fem-shared";
import type { Truss3dJobInput } from "../api/fem-3d";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import { sameTrussInput, trussProof } from "../models/truss-study-proof.ts";
import { standInput } from "../models/stand-study.ts";
import { packReviewFrame, type ReviewFrame } from "../models/study-review.ts";
import { checkStandBrief, standDecision, standSummary, type StandBrief, type StandTrial } from "../../../../desktop-shared/src/stand-mission.ts";
import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import type { ProjectionHost } from "./leselang-projection";
import type { FieldReads } from "./field-study-proof";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { standProposal } from "./leselang-stand-controls.ts";
import { standBase, standReading, type StandStage as Stage } from "../../../../desktop-shared/src/stand-mission.ts";

export type StandEditor = {
  context:WorkbenchProjectContext; pristine:boolean; model:Truss3dJobInput;
  history:readonly unknown[]; result:unknown; job:JobState|null;
};
function ensure(ok:unknown,code="context_changed"):asserts ok {
  if (!ok) throw Error("stand:"+code);
}
function id(v:unknown) {
  ensure(typeof v==="string" && /^[a-zA-Z0-9_-]{1,160}$/.test(v),"identity");
  return v;
}

export function standStudy(host:ProjectionHost,editor:()=>StandEditor,reads:FieldReads,
  authorized:()=>boolean,grant:StandBrief,hooks:{
    pending?:(step:"project"|"save"|"solve"|null)=>void;
    beforeDispatch?:(verify:()=>Promise<void>)=>Promise<void>;
    verifyWorker?:(workerId:string)=>void;
    reviewed?:(frame:ReviewFrame)=>void;
  }={}) {
  const brief=checkStandBrief(grant);
  const trials:StandTrial[]=[];
  let current:StandTrial|undefined, step:Stage|"done"="design";
  let busy=false,closed=false,revision=0,confirmed="";
  let pending:"project"|"save"|"solve"|null=null;
  let expected:Truss3dJobInput|undefined;
  const name="Stand "+crypto.randomUUID().slice(0,8);
  const alive=captureWorkbenchDocumentAuthority();
  const active=()=>!closed && alive() && authorized();
  function capture() {
    ensure(active());
    const s=host.state() as WorkbenchScriptSnapshot, e=editor(), selection=e.context.current();
    ensure(host.surface==="workbench" && s.frontendRuntimeMode==="orchestrated_gui" &&
      !e.context.navigation.current() && selection.projectId===s.selectedProjectId &&
      selection.modelId===s.selectedModelId && selection.versionId===s.selectedVersionId &&
      !s.truss3dLinkMode && !s.truss3dBoxSelectMode && !s.memberDraftNodeIndices.length);
    return {project:s.selectedProjectId,model:s.selectedModelId,version:s.selectedVersionId,kind:s.studyKind,
      mesh:e.model,history:e.history,job:e.job,result:e.result,context:e.context,material:s.activeMaterial};
  }
  let before=capture(), bound=before.context.capture();
  const initial=host.state() as WorkbenchScriptSnapshot;
  ensure(initial.projectCatalogLoaded && !initial.projectCatalogReadFailed && !initial.jobStatus &&
    !initial.hasResult && !before.job && !before.result && !before.project && !before.version &&
    !before.model && before.kind==="axial_bar_1d" && !before.history.length && editor().pristine,"blank_required");

  const all=()=>[...trials.flatMap(t=>t.proofs),...current?.proofs??[]];
  function guard() {
    const now=capture();
    ensure(bound() && (Object.keys(now) as (keyof typeof now)[]).every(k=>now[k]===before[k]) &&
      (!expected || sameTrussInput(now.mesh,expected)));
  }
  async function verifyHead() {
    guard();
    if (!before.model) return;
    const {model}=await reads.readModel(id(before.model));
    guard();
    ensure(model?.project_id===before.project && model.model_id===before.model && model.kind==="truss_3d" &&
      model.latest_version_id===before.version,"superseded");
  }
  async function verifySaved() {
    guard();
    const {version}=await reads.readVersion(id(before.version));
    guard();
    ensure(expected && version?.kind==="truss_3d" && version.project_id===before.project && version.model_id===before.model &&
      version.version_id===before.version && version.version_number===all().length+1 &&
      sameTrussInput(version.payload,expected),"save_mismatch");
    await verifyHead();
  }
  function mark(next:typeof pending) {
    pending=next;
    hooks.pending?.(next);
  }

  async function commit(at:Exclude<Stage,"design">) {
    ensure(current && current.proofs.length<brief.loadsN.length && trials.length<brief.designs,"budget");
    const index=current.proofs.length;
    const input=standInput(brief,current.areas,index);
    const preflight=at==="solve"?verifySaved:verifyHead;
    if (hooks.beforeDispatch) await hooks.beforeDispatch(preflight);
    else await preflight();
    guard();
    if (at==="save" || at==="solve") ensure(sameTrussInput(before.mesh,input),"mesh");
    if (at!=="geometry") mark(at);
    const response=await (at==="project"?host.invoke("project/create",{name}):
      at==="geometry"?host.invoke("state/replaceTruss3dModel",structuredClone(input)):
      at==="save"?host.invoke("model/save",{name,material:String(brief.modulusGPa),
        ...(before.version?{expected_version_id:before.version}:{})}):host.invoke("job/run")) as
      {ok:boolean;action?:string;contextChanged?:boolean;modelId?:string;versionId?:string;
        projectId?:string;jobId?:string;status?:string;completion?:string};
    ensure(response?.ok && !response.contextChanged,"reconcile_"+at);
    const next=capture();
    ensure(next.context===before.context && (at==="project"?next.project===id(response.projectId):next.project===before.project) &&
      (at==="geometry" || (next.kind===before.kind && next.mesh===before.mesh && next.history===before.history)) &&
      (at==="save" || (next.model===before.model && next.version===before.version)) &&
      (at==="solve" || (!next.result && !next.job)));
    if (at==="project") {
      ensure(!before.project && !next.model && !next.version && next.kind==="axial_bar_1d");
      step="geometry";
    } else if (at==="geometry") {
      ensure(next.kind==="truss_3d" && next.history!==before.history && sameTrussInput(next.mesh,input),"geometry");
      expected=input;
      step="save";
    } else if (at==="save") {
      ensure(next.model===(before.model || id(response.modelId)) && next.version!==before.version &&
        (!before.model || next.version===id(response.versionId)) &&
        !all().some(p=>p.versionId===next.version),"reconcile_save");
      step="solve";
    } else {
      ensure(response.completion==="terminal" && response.status==="completed" && next.job?.job_id===id(response.jobId) &&
        next.job.status==="completed" && next.result && !all().some(p=>p.jobId===next.job?.job_id),"reconcile_solve");
    }
    before=next;
    bound=next.context.capture();
    if (at==="save") await verifySaved();
    let reading;
    if (at==="solve") {
      const job=next.job!;
      const ids={jobId:id(job.job_id),projectId:id(next.project),versionId:id(next.version),
        modelId:id(next.model),version:all().length+1};
      const stored=await reads.readJob(ids.jobId);
      await verifySaved();
      const proof=trussProof(ids,input,stored);
      const shown=trussProof(ids,input,{job,result:next.result});
      ensure(JSON.stringify(proof)===JSON.stringify(shown),"readback");
      hooks.verifyWorker?.(proof.workerId);
      if (hooks.reviewed) {
        const frame=packReviewFrame({kind:"truss_3d",model:input},proof,stored.result);
        if (frame) hooks.reviewed(frame);
      }
      current.proofs.push(proof);
      reading=standReading(proof,index);
      if (current.proofs.length===brief.loadsN.length) {
        standSummary(brief,current);
        trials.push(current);
        current=undefined;
        step=trials.length<brief.designs?"design":"done";
      } else step="geometry";
    }
    guard();
    mark(null);
    return reading;
  }

  function open() {
    guard();
    ensure(!busy && step!=="done","unavailable");
    const at=step,token=++revision;
    confirmed="";
    const live=()=>{guard();return !busy && revision===token && step===at;};
    const {controls,card,verify}=standProposal(at,brief,trials,live);
    return {step:at,controls,card,async confirm(observed:string){
      ensure(live(),"expired");
      const areas=verify(observed);
      busy=true;
      try {
        let reading;
        if (at==="design") {
          await verifyHead();
          ensure(areas && !current && trials.length<brief.designs,"budget");
          current={areas,proofs:[]};
          step=before.project?"geometry":"project";
        } else reading=await commit(at);
        guard();
        confirmed=JSON.stringify({stage:at,phase:"confirmed",base:at==="design"?standBase(brief,trials):undefined,
          nonce:crypto.randomUUID(),areas,reading});
        return confirmed;
      } catch(error) {
        closed=true;
        throw error;
      } finally {busy=false;}
    }};
  }
  function observe():Record<string,Adapter> {
    const token=revision;
    return {receipt:{read(){
      guard();
      ensure(revision===token && confirmed && !busy && !pending,"unconfirmed");
      return {role:"text_field",title:"Stand confirmation",value:confirmed,enabled:true,editable:false,clicks:0};
    }}};
  }
  return {
    open,observe,close(){closed=true;},verifyHead,
    status:()=>({step,closed,pending,completed:all().length,designs:trials.length}),
    checkpoint:()=>structuredClone(all()),
    progress:()=>({base:standBase(brief,trials),areas:current?.areas.slice(),designs:trials.map(t=>standSummary(brief,t)),load:current?.proofs.length??0}),
    results(){
      guard();
      ensure(step==="done" && !pending && !busy,"incomplete");
      return {brief:structuredClone(brief),trials:structuredClone(trials),...standDecision(brief,trials)};
    },
  };
}
