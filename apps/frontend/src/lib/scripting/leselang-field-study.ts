import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import { fieldEntries } from "./leselang-field-entry.ts";
import { projectionVisits, type ProjectionHost, type ProjectionWorkspace, type ProjectionGrant } from "./leselang-projection.ts";
import { sameFieldInput } from "../models/field-input.ts";
import { verifyFieldVersion, verifyFieldResult, type FieldReads, type FieldVersion } from "./field-study-proof.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

type Entry = ReturnType<ReturnType<typeof fieldEntries>>;
type Transfer = ReturnType<ReturnType<typeof projectionVisits>>;
export type FieldScope = {goal:"free_potential"|"prescribed_potentials"; maxJobs:2|3};
type Write = "project"|"save"|"solve";
type Step = "entry"|Write|"transfer"|"done";
type StepRecord = Omit<FieldVersion,"input"> & {jobId:string; workerId:string; reading:{metric:string;peak:number}};
type Mutation = { commit(body:()=>void):void };
function id(value:unknown):string {
  if (typeof value!=="string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) throw Error("field:identity");
  return value;
}

function writeProposal(step:Write, studyKind:string, current:()=>boolean) {
  const action={project:"create_project",save:"save_model",solve:"run_solver"}[step];
  const receipt=(phase:string)=>JSON.stringify({step,studyKind,phase,nonce:crypto.randomUUID()});
  let requested=false, value=receipt("ready");
  const button={
    read:()=>({role:"button",title:action,value:step,enabled:current() && !requested,editable:false,clicks:Number(requested)}),
    click(ctx:Mutation) {
      ctx.commit(()=>{
        if (!current() || requested) throw Error("field:expired");
        requested=true;
        value=receipt("prepared");
      });
    },
  };
  return {
    controls:{[action]:button,receipt:{read(){
      if (!current()) throw Error("field:expired");
      return {role:"text_field",title:"Proposed operation",enabled:true,editable:false,clicks:0,value};
    }}},
    verify(observed:string){
      if (!requested || !current() || value!==observed) throw Error("field:receipt");
    },
  };
}

// The host holds the session. Every VM receives only the current controls.
// Each write needs a fresh host confirmation, even the solve following a
// successful save. There is no resume or blind retry after an unknown write.
export function fieldStudy(host:ProjectionHost, editor:()=>ProjectionWorkspace, reads:FieldReads,
    authorized:()=>boolean, scope:FieldScope,
    hooks: {
      beforeDispatch?:(verify:()=>Promise<void>)=>Promise<void>;
      pending?:(action:Write|null)=>void;
    } = {}) {
  const {goal,maxJobs}=scope;
  if ((goal!=="free_potential" && goal!=="prescribed_potentials") ||
      maxJobs!==(goal==="free_potential"?3:2) || Object.keys(scope).length!==2) throw Error("field:grant");
  const start=fieldEntries(host,editor);
  const transfer=projectionVisits(host,editor);
  const alive=captureWorkbenchDocumentAuthority();
  const name="Field transfer "+crypto.randomUUID().slice(0,8);
  const rows:StepRecord[]=[];
  const sources:FieldVersion[]=[];
  let step:Step="entry", closed=false, busy=false, issued=0;
  let pending:Write|null=null;
  let confirmed="";
  let saved:FieldVersion|undefined;
  let projectId:string|undefined;
  let visit:Entry|Transfer|undefined;
  const state=()=>host.state() as WorkbenchScriptSnapshot;
  const active=()=>!closed && alive() && authorized();
  function capture() {
    const s=state(), e=editor();
    return {project:s.selectedProjectId,model:s.selectedModelId,version:s.selectedVersionId,kind:s.studyKind,
      mode:s.frontendRuntimeMode,history:e.history,material:e.activeMaterial,plane:e.planeModel,heat:e.heatPlaneModel,
      job:e.job,result:e.result,context:e.projectContext};
  }
  let prior=capture();
  let binding=prior.context.capture();
  function current() {
    if (!active() || !binding() || prior.context.navigation.current()) return false;
    const now=capture();
    return (Object.keys(prior) as (keyof typeof prior)[]).every(key=>now[key]===prior[key]);
  }
  function guard() {
    if (!current()) throw Error("field:context_changed");
  }
  function adopt(next:ReturnType<typeof capture>) {
    if (!active() || next.context!==prior.context || next.context.navigation.current() || next.mode!==prior.mode ||
        next.material!==prior.material || (projectId && next.project!==projectId)) throw Error("field:context_changed");
    prior=next;
    binding=next.context.capture();
  }
  const mesh=()=>prior.kind.startsWith("heat_") ? prior.heat : prior.plane;
  async function checkHeads() {
    guard();
    for (const version of sources) await verifyFieldVersion(version,reads,guard);
    guard();
  }
  async function ready() {
    if (hooks.beforeDispatch) await hooks.beforeDispatch(checkHeads);
    else await checkHeads();
    guard();
  }
  async function perform(action:Write) {
    guard();
    const input=structuredClone(mesh());
    if (action==="solve") {
      if (!saved || rows.length>=maxJobs || !sameFieldInput(saved.input,input)) throw Error("field:save_mismatch");
    }
    await ready();
    // The approval and preflight are read-only. Reconciliation starts at dispatch,
    // not when the model first proposes a write.
    pending=action;
    hooks.pending?.(action);
    const response=await (action==="project" ? host.invoke("project/create",{name}) : action==="save"
      ? host.invoke("model/save",{name:prior.kind}) : host.invoke("job/run")) as {ok:boolean;contextChanged?:boolean;
        projectId?:string;modelId?:string;jobId?:string;completion?:string;status?:string};
    if (!response?.ok || response.contextChanged || !active()) throw Error("field:reconcile_"+action);
    const next=capture();
    if (next.kind!==prior.kind || next.plane!==prior.plane || next.heat!==prior.heat || next.history!==prior.history)
      throw Error("field:context_changed");
    if (action==="project") {
      if (next.project!==id(response.projectId) || next.model || next.version || next.job || next.result)
        throw Error("field:reconcile_project");
      projectId=next.project;
      adopt(next);
      step="save";
    } else if (action==="save") {
      if (!projectId || prior.model || prior.version || next.model!==id(response.modelId) || next.job || next.result ||
          rows.some(r=>r.modelId===next.model || r.versionId===next.version)) throw Error("field:reconcile_save");
      saved={projectId,kind:next.kind,modelId:next.model,versionId:id(next.version),input};
      adopt(next);
      await verifyFieldVersion(saved,reads,guard);
      sources.push(saved);
      step="solve";
    } else {
      const jobId=id(response.jobId);
      if (!saved || response.completion!=="terminal" || response.status!=="completed" || !next.result ||
          next.job?.job_id!==jobId || next.job.status!=="completed" || next.version!==saved.versionId ||
          next.job.model_version_id!==saved.versionId || next.job.project_id!==projectId || next.model!==saved.modelId ||
          rows.some(r=>r.jobId===jobId)) throw Error("field:reconcile_solve");
      adopt(next);
      const proof=await verifyFieldResult(saved,jobId,next.result,reads,guard);
      if (proof.workerId!==next.job.worker_id) throw Error("field:wrong_worker");
      rows.push({projectId:saved.projectId,modelId:saved.modelId,versionId:saved.versionId,kind:saved.kind,jobId,...proof});
      step=prior.kind.startsWith("thermal_")?"done":"transfer";
    }
    pending=null;
    hooks.pending?.(null);
    return JSON.stringify({step:action,phase:"confirmed",studyKind:prior.kind,nonce:crypto.randomUUID(),
      ...(action==="solve" && {reading:rows.at(-1)!.reading})});
  }
  function grant():ProjectionGrant {
    const {jobId,versionId,projectId,kind}=rows.at(-1)!;
    const heat=kind.startsWith("heat_");
    return {jobId,versionId,projectId,from:kind,to:heat ? kind.replace(/^heat_/,"thermal_") :
      kind.replace(/^electrostatic_/,"heat_"),...(heat && {objective:"free_temperature_response"})} as ProjectionGrant;
  }
  function close() { closed=true; visit?.close(); }
  function open() {
    guard();
    if (busy || step==="done") throw Error("field:unavailable");
    visit?.close();
    confirmed="";
    const token=++issued, at=step;
    const live=()=>token===issued && !busy && current() && step===at;
    const proposal=step==="entry" || step==="transfer" ? undefined : writeProposal(step,prior.kind,live);
    const local=visit=step==="entry" ? start(goal) : step==="transfer" ? transfer(grant()) : undefined;
    const controls=local?.controls ?? proposal!.controls;
    function available() {
      if (!live()) throw Error("field:expired");
      return Object.entries(controls).filter(([,target])=>{
        const view=target.read();
        return view.role==="button" && view.enabled;
      }).map(([key])=>key);
    }
    return {step:at,controls,available,async confirm(observed:string){
      if (!live()) throw Error("field:expired");
      try {proposal?.verify(observed);}
      catch (error) { close(); throw error; }
      busy=true;
      try {
        if (!local) {
          confirmed=await perform(at as Write);
          return confirmed;
        }
        await ready();
        const proof=await local.confirm(observed);
        const result=JSON.parse(proof);
        if (at==="entry") {
          if (result.phase!=="selected") throw Error("field:reconcile_entry");
          adopt(capture());
          step="project";
        } else if (result.phase==="held") {
          guard();
          if (rows.length!==maxJobs || goal!=="prescribed_potentials") throw Error("field:unexpected_hold");
          step="done";
        } else {
          if (result.phase!=="draft" || rows.length>=maxJobs) throw Error("field:unexpected_draft");
          adopt(capture());
          saved=undefined;
          step="save";
        }
        confirmed=proof;
        return confirmed;
      } catch(error) {
        close();
        throw error;
      } finally {
        busy=false;
      }
    }};
  }
  function observe() {
    const token=issued;
    return {receipt:{read(){
      guard();
      if (!confirmed || token!==issued || busy || pending) throw Error("field:unconfirmed");
      return {role:"text_field",title:"Confirmed field step",value:confirmed,enabled:true,editable:false,clicks:0};
    }}};
  }
  return {open,close,observe,checkHeads,status:()=>({step,pending,closed,completed:rows.length}),
    // Confirmed prefix only. Not exposed as a script control or a finished study.
    checkpoint(){guard(); return structuredClone(rows);},
    results(){
      guard();
      if (step!=="done" || busy || rows.length!==maxJobs) throw Error("field:incomplete");
      return structuredClone(rows);
  }};
}
