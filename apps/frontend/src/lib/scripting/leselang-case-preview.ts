import type { installGuiAutomation } from "../../../../desktop-shared/src/gui-automation";
import type { CaseProgress } from "../workbench/load-case-series";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

type Host=Pick<ReturnType<typeof installGuiAutomation>["host"],"surface"|"state"|"invoke">;
type Member={ name:string; jobId:string };
export const caseDifferenceRule="B - A (comparison minus primary), component by component";
type Difference={ formula:typeof caseDifferenceRule; value:number; unit:"Pa"|"m"; location:string|null };
export type PreviewGrant=Member & {
  action:"preview"; scope?:"cases"; contextId:string; runId:string; previewRevision:number;
  field:"stress"|"deformation"; comparison?:Member & {mode:"split"|"difference"};
  close?:true;
};

const text=(s:unknown)=>typeof s==="string" && s.trim().length>0 && s.length<=256;
const allowed=(value:object,keys:string[])=>Object.keys(value).every(key=>keys.includes(key));
function checkedGrant(grant:PreviewGrant) {
  const {contextId,runId,previewRevision,name,jobId,field,comparison:pair,close}=grant;
  if (!allowed(grant,["action","scope","contextId","runId","previewRevision","name","jobId","field","comparison","close"]) ||
      grant.action!=="preview" || (grant.scope!==undefined && grant.scope!=="cases") ||
      !Number.isSafeInteger(previewRevision) || previewRevision<0 ||
      ![contextId,runId,name,jobId].every(text) || (field!=="stress" && field!=="deformation") ||
      (close!==undefined && close!==true) || (pair!==undefined &&
       (!pair || typeof pair!=="object" || !allowed(pair,["mode","name","jobId"]) ||
        (pair.mode!=="split" && pair.mode!=="difference") || !text(pair.name) || !text(pair.jobId) ||
        pair.name===name || pair.jobId===jobId))) throw Error("load_case:invalid_grant");
  const target={name,jobId,field,...(pair && {comparison:{name:pair.name,jobId:pair.jobId,mode:pair.mode}})};
  const request={contextId,runId,previewRevision,close:!!close,...target,
    ...(pair?.mode==="difference" && {formula:caseDifferenceRule})};
  if (new TextEncoder().encode(JSON.stringify(request)).length>3500) throw Error("load_case:report_too_large");
  return request;
}

// The proposal names exact saved jobs. No solver, model write or arbitrary
// command is reachable through this grant. A close is a separate grant.
export async function casePreviewControls(host:Host,grant:PreviewGrant,valid=()=>true) {
  const request=checkedGrant(grant);
  const {contextId,runId,previewRevision,close,comparison:pair,name,jobId,field}=request;
  function current(revision:number) {
    if (!valid()) throw Error("load_case:stale_preview");
    const batch=(host.state() as WorkbenchScriptSnapshot).loadCaseBatch;
    if (host.surface!=="workbench" || batch?.contextId!==contextId) throw Error("load_case:stale_model");
    if (batch.runId!==runId) throw Error("load_case:stale_run");
    if (batch.previewRevision!==revision) throw Error("load_case:stale_preview");
    if (batch.status!=="completed" || batch.active || batch.total<1 || batch.completed!==batch.total)
      throw Error("load_case:report_not_ready");
    return batch.total;
  }
  function matches(view:CaseProgress["preview"]) {
    return view?.name===name && view.jobId===jobId && view.field===field &&
      (pair ? view.comparison?.jobId===pair.jobId && view.comparison.name===pair.name &&
        view.comparison.mode===pair.mode : !view.comparison);
  }
  async function inspect(revision:number) {
    const total=current(revision);
    const {progress}=await host.invoke("state/listLoadCases",{contextId,runId,previewRevision:revision}) as
      {progress:CaseProgress};
    if (current(revision)!==total || progress.contextId!==contextId || progress.runId!==runId ||
        progress.status!=="completed" || progress.active.length || progress.rows.length!==total)
      throw Error("load_case:report_not_ready");
    for (const member of pair?[request,pair]:[request]) {
      const rows=progress.rows.filter(row=>row.name===member.name || row.jobId===member.jobId);
      if (rows.length!==1 || rows[0].name!==member.name || rows[0].jobId!==member.jobId || !rows[0].previewable)
        throw Error("load_case:preview_unavailable");
    }
    return progress.preview;
  }
  const initial=await inspect(previewRevision);
  current(previewRevision);
  if (close && !matches(initial)) throw Error("load_case:stale_preview");
  let consumed=false,confirmed=false;
  let difference:Difference|undefined;
  const state=()=>{
    if (consumed && !confirmed) throw Error("load_case:preview_unconfirmed");
    const revision=previewRevision+Number(confirmed);
    current(revision);
    return {revision,phase:confirmed?"confirmed":"prepared"};
  };
  const preview_case={
    read() {
      // The VM refreshes the button synchronously inside commit. Consumption
      // disables it immediately; only case_report can certify the later readback.
      if (!consumed || confirmed) state();
      return {role:"button",title:close?"Close verified preview":"Preview verified case",value:JSON.stringify(request),
        enabled:!consumed,editable:false,clicks:Number(consumed)};
    },
    async click(context:{commit(mutation:()=>void):void}) {
      let reply:Promise<unknown>|undefined;
      context.commit(()=>{
        if (consumed) throw Error("load_case:unavailable");
        current(previewRevision);
        consumed=true;
        reply=host.invoke("state/previewLoadCase",{contextId,runId,previewRevision,
          ...(close?{name:null}:{name,field,...(pair && {mode:pair.mode,compareWith:pair.name})})});
      });
      if (!consumed) throw Error("load_case:unavailable");
      const {preview}=await reply as {preview:CaseProgress["preview"]};
      const actual=await inspect(previewRevision+1);
      if (close ? preview!==null || actual!==null : !matches(preview) || !matches(actual))
        throw Error("load_case:preview_unconfirmed");
      if (!close && pair?.mode==="difference") {
        const a=preview?.comparison?.delta,b=actual?.comparison?.delta;
        if (!a || !b || a.stress!==b.stress || a.displacement!==b.displacement ||
            a.node!==b.node || a.member!==b.member || !Number.isFinite(b.stress) ||
            !Number.isFinite(b.displacement) || b.displacement<0) throw Error("load_case:preview_unconfirmed");
        // Signed largest absolute stress change, or norm of the vector
        // displacement change. Neither is a difference of unrelated peaks.
        const stress=field==="stress";
        difference={formula:caseDifferenceRule,value:stress?b.stress:b.displacement,unit:stress?"Pa":"m",
          location:stress?b.member:b.node};
        if (new TextEncoder().encode(JSON.stringify(difference)).length>460) throw Error("load_case:report_too_large");
      }
      current(previewRevision+1);
      confirmed=true;
    },
  };
  const case_report={read() {
    const {phase,revision}=state();
    return {role:"text_field",title:"Verified viewport",enabled:true,editable:false,clicks:0,
      value:JSON.stringify({...request,previewRevision:revision,phase,difference})};
  }};
  return {preview_case,case_report};
}
