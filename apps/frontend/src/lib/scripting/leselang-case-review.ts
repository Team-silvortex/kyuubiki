import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import { caseDifferenceRule, casePreviewControls, type PreviewGrant } from "./leselang-case-preview.ts";
import { caseEvidence } from "./leselang-case-evidence.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

type Host=Parameters<typeof casePreviewControls>[0];
type View=Pick<PreviewGrant,"name"|"jobId"|"field"|"comparison">;
export type ReviewGrant=Pick<PreviewGrant,"contextId"|"runId"|"previewRevision"> & {
  action:"review"; scope?:"cases"; views:View[];
};

// The host, not the author, bounds the choices. A choice cannot change a
// model, dispatch work, or expose solver fields from a different case.
export async function caseReviewControls(host:Host,grant:ReviewGrant,valid=()=>true) {
  if (grant.action!=="review" || (grant.scope!==undefined && grant.scope!=="cases") ||
      !Array.isArray(grant.views) || grant.views.length<1 || grant.views.length>6 ||
      Object.keys(grant).some(k=>!["contextId","runId","previewRevision","action","scope","views"].includes(k)))
    throw Error("load_case:invalid_grant");
  const {contextId,runId,previewRevision}=grant;
  const views=Array.from(grant.views,view=>{
    if (!view || typeof view!=="object" || Object.keys(view).some(k=>!["name","jobId","field","comparison"].includes(k)))
      throw Error("load_case:invalid_grant");
    return structuredClone(view);
  });
  const scope={contextId,runId,previewRevision};
  const entries=await Promise.all(views.map(v=>casePreviewControls(host,{...v,...scope,action:"preview"},valid)));
  const total=(host.state() as WorkbenchScriptSnapshot).loadCaseBatch?.total;
  if (!total || !valid()) throw Error("load_case:stale_preview");
  const {report}=await host.invoke("state/loadCaseReport",scope) as {report:Parameters<typeof caseEvidence>[1]};
  entries[0].preview_case.read();
  const facts=({name,jobId}:Pick<View,"name"|"jobId">)=>{
    const row=caseEvidence({action:"evidence",runId,name},report,total);
    if (row.jobId!==jobId) throw Error("load_case:row_unavailable");
    return {name,jobId,maxDisplacement:row.maxDisplacement,maxStress:row.maxStress};
  };
  const options=Object.fromEntries(views.map((v,i)=>["view_"+(i+1),{
    field:v.field,A:facts(v),...(v.comparison && {mode:v.comparison.mode,B:facts(v.comparison)}),
    ...(v.comparison?.mode==="difference" && {formula:caseDifferenceRule}),
  }]));
  const initial=JSON.stringify({phase:"ready",runId,previewRevision,study:report.study,
    units:report.units,stressMeasure:report.stressMeasure,options});
  if (new TextEncoder().encode(initial).length>4096) throw Error("load_case:report_too_large");
  let chosen=-1;
  const controls:Record<string,Adapter>={receipt:{read() {
    if (chosen<0) {
      entries[0].preview_case.read();
      return {role:"text_field",title:"Approved views",enabled:true,editable:false,clicks:0,value:initial};
    }
    const result=entries[chosen].case_report.read();
    return {...result,value:JSON.stringify({...JSON.parse(result.value),choice:"view_"+(chosen+1)})};
  }}};
  entries.forEach(({preview_case:button},i)=>{
    const name="view_"+(i+1);
    const before=button.read();
    controls[name]={
      read() {
        const row=chosen<0 || chosen===i ? button.read() : before;
        return {...row,title:name,enabled:chosen<0 && row.enabled};
      },
      async click(ctx) {
        await button.click({commit:fn=>ctx.commit(()=>{
          if (chosen>=0) throw Error("load_case:unavailable");
          chosen=i;
          fn();
        })});
      },
    };
  });
  return controls;
}
