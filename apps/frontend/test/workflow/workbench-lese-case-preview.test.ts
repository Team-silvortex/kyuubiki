import test from "node:test";
import assert from "node:assert/strict";
import { casePreviewControls,type PreviewGrant } from "../../src/lib/scripting/leselang-case-preview.ts";
import { caseReviewControls,type ReviewGrant } from "../../src/lib/scripting/leselang-case-review.ts";
import { loadCaseReport } from "../../src/lib/workbench/load-case-report.ts";
import { createCaseSeries } from "../../src/lib/workbench/load-case-series.ts";
import { editLoadCases } from "../../src/lib/workbench/load-cases.ts";
import { modelingFixture } from "../support/modeling-fixtures.ts";

const commit={commit:<T>(action:()=>T)=>action()};
async function trial() {
  const mesh=modelingFixture(4);
  const create=(name:string)=>({op:"create" as const,name});
  const model=editLoadCases("truss_3d",editLoadCases("truss_3d",mesh,create("low")),create("high"));
  const series=createCaseSeries("truss_3d",model);
  series.attach();
  let solves=0,views=0,lists=0,lose=false,wrong=false;
  await series.compare(async (_,run)=>run(async ()=>({
    jobId:"job-"+(++solves), displacement:0.001,stress:3,
    readFields:()=>({displacement:new Float64Array(model.nodes.length*3),stress:new Float64Array(model.elements.length).fill(solves===1?3:-1),
      spatial:{strain:new Float64Array(model.elements.length),force:new Float64Array(model.elements.length)}}),
  })));
  const host={
    surface:"workbench" as const,
    state:()=>({loadCaseBatch:series.summary()}),
    async invoke(action:string,p:Record<string,unknown>) {
      series.assertScope(p);
      if (action==="state/loadCaseReport") return {
        report:loadCaseReport(series,{projectId:null,modelId:null,selectedVersionId:null}),
      };
      if (action==="state/listLoadCases") {
        ++lists;
        const progress=structuredClone(series.getSnapshot());
        if (wrong && progress.preview) progress.preview.jobId="other";
        return {progress};
      }
      assert.equal(action,"state/previewLoadCase");
      views++;
      const preview=series.preview(p.name as string|null,p.field as "stress",
        p.mode ? {name:p.compareWith as string,mode:p.mode as "split"}:undefined);
      if (lose) throw Error("lost");
      return {preview};
    },
  };
  const grant=():PreviewGrant=>{
    const {contextId,runId,previewRevision}=series.summary();
    return {action:"preview",name:"low",field:"stress",jobId:"job-1",contextId,runId:runId!,previewRevision};
  };
  return {series,grant,host,counts:()=>[solves,views,lists],lose:()=>{lose=true;},wrong:()=>{wrong=true;},
    visit:(p=grant())=>casePreviewControls(host,p)};
}

test("Lese case review: exact named pair, same run, independent readback; close requires fresh approval",async()=>{
  const t=await trial();
  const comparison={name:"high",jobId:"job-2",mode:"difference" as const};
  const c=await t.visit({...t.grant(),comparison});
  comparison.name="mutated";
  assert.equal(JSON.parse(c.case_report.read().value).phase,"prepared");
  assert.equal(t.series.getSnapshot().preview,null);
  await c.preview_case.click({commit(fn) {
    fn();
    assert.equal(c.preview_case.read().enabled,false);
    assert.throws(()=>c.case_report.read(),/preview_unconfirmed/);
  }});
  const receipt=JSON.parse(c.case_report.read().value);
  assert.equal(receipt.phase,"confirmed");
  assert.equal(receipt.comparison.name,"high");
  assert.equal(receipt.difference.value,-4);
  assert.equal(receipt.difference.unit,"Pa");
  assert.equal(receipt.difference.location,t.series.model.elements[0].id);
  assert.equal(t.series.getSnapshot().preview?.comparison?.name,"high");
  assert.deepEqual(t.counts(),[2,1,2]);
  await assert.rejects(c.preview_case.click(commit),/unavailable/);
  await assert.rejects(t.visit({...t.grant(),close:true}),/stale_preview/);
  const done=await t.visit({...t.grant(),comparison:receipt.comparison,close:true});
  await done.preview_case.click(commit);
  assert.equal(t.series.getSnapshot().preview,null);
  assert.throws(()=>c.case_report.read(),/stale_preview/);
  assert.deepEqual(t.counts(),[2,2,5]);
});

test("Lese review card: visible B minus A order, one named choice and no replay",async()=>{
  const t=await trial();
  const {contextId,runId,previewRevision}=t.grant();
  const a={name:"low",jobId:"job-1"},b={name:"high",jobId:"job-2"};
  const approved:ReviewGrant={contextId,runId,previewRevision,action:"review",views:[
    {...a,field:"stress",comparison:{...b,mode:"difference"}},
    {...b,field:"stress",comparison:{...a,mode:"difference"}},
  ]};
  const c=await caseReviewControls(t.host,approved);
  approved.views[1].jobId="other";
  assert.deepEqual(Object.keys(c),["receipt","view_1","view_2"]);
  const card=JSON.parse(c.receipt.read().value);
  assert.equal(card.options.view_2.A.jobId,"job-2");
  assert.equal(card.options.view_2.B.jobId,"job-1");
  assert.match(card.options.view_2.formula,/B - A/);
  assert.equal(card.units.maxStress,"Pa");
  assert.doesNotMatch(c.receipt.read().value,/editor|nodes|elements|plan|conditions/);
  await c.view_2.click!({...commit,signal:new AbortController().signal});
  const after=JSON.parse(c.receipt.read().value);
  assert.equal(after.phase,"confirmed");
  assert.equal(after.difference.value,4);
  assert.equal(after.choice,"view_2");
  assert.equal(c.view_1.read().enabled,false);
  await assert.rejects(async()=>c.view_1.click!({...commit,signal:new AbortController().signal}),/unavailable/);
  assert.equal(t.counts()[1],1);
});

test("Lese review card: revocation and invalid scopes never switch the viewport",async()=>{
  const t=await trial();
  const {contextId,runId,previewRevision,name,jobId,field}=t.grant();
  const g:ReviewGrant={contextId,runId,previewRevision,action:"review",views:[{name,jobId,field}]};
  let allowed=true;
  const c=await caseReviewControls(t.host,g,()=>allowed);
  allowed=false;
  assert.throws(()=>c.receipt.read(),/stale_preview/);
  await assert.rejects(async()=>c.view_1.click!({...commit,signal:new AbortController().signal}),/stale_preview/);
  for (const views of [[],Array(7).fill(g.views[0]),[{...g.views[0],close:true}]])
    await assert.rejects(caseReviewControls(t.host,{...g,views}),/invalid_grant/);
  assert.equal(t.counts()[1],0);
});

test("Lese case review: manual A to B to A invalidates the old view before dispatch",async()=>{
  const t=await trial();
  const c=await t.visit();
  t.series.preview("high","stress");
  t.series.preview(null);
  await assert.rejects(c.preview_case.click(commit),/stale_preview/);
  assert.equal(t.series.getSnapshot().preview,null);
  assert.deepEqual(t.counts(),[2,0,1]);
});

test("Lese case review: a lost or inconsistent readback does not allow replay",async()=>{
  for(const fail of ["lose","wrong"] as const) {
    const t=await trial(), c=await t.visit();
    t[fail]();
    await assert.rejects(c.preview_case.click(commit),/lost|preview_unconfirmed/);
    assert.throws(()=>c.case_report.read(),/preview_unconfirmed/);
    await assert.rejects(c.preview_case.click(commit),/unavailable/);
    assert.equal(t.counts()[1],1);
    assert.equal(t.series.getSnapshot().preview?.jobId,"job-1");
  }
});

test("Lese case review: grants cannot change jobs, replay a previous run or add a model write",async()=>{
  const t=await trial();
  const g=t.grant();
  for(const changes of [{extra:"model/save"},{scope:"design"},{field:"none"},{previewRevision:NaN},
    {comparison:{mode:"split",name:"other",jobId:g.jobId}}])
    await assert.rejects(t.visit({...g,...changes} as PreviewGrant),/invalid_grant/);
  await assert.rejects(t.visit({...g,jobId:"job-2"}),/preview_unavailable/);
  await assert.rejects(t.visit({...g,contextId:"other"}),/stale_model/);
  await assert.rejects(t.visit({...g,runId:"other"}),/stale_run/);
  assert.equal(t.counts()[1],0);
});
