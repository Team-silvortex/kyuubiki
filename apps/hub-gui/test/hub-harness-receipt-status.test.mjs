import assert from "node:assert/strict";
import test from "node:test";
import { harnessStatus, reviewProjectId } from "../ui/hub-harness-panel.js";
import { bindHarnessContinuation, harnessBookmarks } from "../ui/hub-harness-continuation.js";

function resumed(jobs,archivedThrough) {
  const history=Array.from({length:jobs},(_,i)=>({
    trial:i+1,projectId:"p1",modelId:"m"+i,versionId:"v"+i,jobId:"j"+i,
  }));
  return {phase:"failed",reason:"unconfirmed",issue:"checkpoint_write",jobs,archivedThrough,history};
}

test("a verified trial can be ahead of the last archive receipt",()=>{
  for (const jobs of [4,5,6]) {
    const outcome=resumed(jobs,jobs-1);
    const en=harnessStatus("en",outcome,{stage:"verified"});
    const zh=harnessStatus("zh-CN",outcome,{stage:"verified"});
    assert.match(en,new RegExp(jobs+" trials verified.*archive receipts.*"+(jobs-1)+".*trial #"+jobs+".*unconfirmed","i"));
    assert.match(zh,new RegExp("已核对 "+jobs+" 组.*"+(jobs-1)+" 组.*存档回执.*第 "+jobs+" 组.*未确认"));
    assert.match(en,/Workbench.*do not resubmit/i);
    assert.match(zh,/Workbench.*勿重复提交/);
    assert.doesNotMatch(en+zh,/failed|not saved|final|失败|未保存|最终/i);
    assert.equal(reviewProjectId(outcome),undefined);
  }
});

test("only the final archive receipt is uncertain after all trial receipts",()=>{
  const outcome=resumed(6,6);
  const en=harnessStatus("en",outcome,{stage:"planning"});
  const zh=harnessStatus("zh-CN",outcome,{stage:"planning"});
  assert.match(en,/6 trials verified.*archive receipts.*6.*final.*receipt unconfirmed/i);
  assert.match(zh,/已核对 6 组.*6 组.*存档回执.*最终结论.*回执未确认/);
  assert.match(en,/Workbench.*do not resubmit/i);
  assert.match(zh,/Workbench.*勿重复提交/);
  assert.doesNotMatch(en+zh,/failed|not saved|trial #7|失败|未保存|第 7 组/i);
  assert.equal(reviewProjectId(outcome),undefined);
});

test("a confirmed resume and a manual stop are compatible, even with a proposal on screen",()=>{
  const outcome={...resumed(3,3),phase:"stopped",reason:"manual",issue:undefined};
  const en=harnessStatus("en",outcome,{stage:"proposal"});
  const zh=harnessStatus("zh-CN",outcome,{stage:"proposal"});
  assert.match(en,/3 trials verified.*Archived through trial 3.*do not replay/i);
  assert.match(en,/resume confirmed/i);
  assert.match(en,/stopped/i);
  assert.match(zh,/已核对 3 组.*3 组.*存档回执.*勿从旧存档重跑/);
  assert.match(zh,/接续已确认/);
  assert.match(zh,/已停止/);
  assert.doesNotMatch(en+zh,/failed|unconfirmed|final|失败|未确认|最终|4/i);
  assert.equal(reviewProjectId(outcome),undefined);
});

test("other interruptions and incomplete evidence do not imply a final or extra trial receipt",()=>{
  for (const outcome of [
    resumed(3,3), resumed(3,undefined), {...resumed(3,undefined),phase:"stopped",reason:"manual",issue:undefined},
    {...resumed(6,6),issue:"checkpoint_changed"}, {...resumed(6,6),issue:"selection_unconfirmed"},
    {...resumed(4,3),jobs:undefined}, {...resumed(3,3),jobs:4},
  ]) {
    assert.doesNotMatch(harnessStatus("en",outcome),/resume confirmed|final|trial #4|4 trials verified/i);
    assert.doesNotMatch(harnessStatus("zh-CN",outcome),/接续已确认|最终结论|第 4 组|已核对 4 组/);
  }
  const provider={...resumed(5,5),issue:"provider",reason:"proposal"};
  const hint={title:"Delivery unknown.",action:"Check usage."};
  assert.match(harnessStatus("en",provider,{hint}),/Archived through trial 5.*do not replay.*Delivery unknown.*Check usage/);
  assert.equal(reviewProjectId(provider),"p1");
});

test("an unconfirmed Installer visit after restore keeps the original jobs and discloses this visit's cost",()=>{
  const outcome={...resumed(3,undefined),issue:"inspection_unconfirmed"};
  const en=harnessStatus("en",outcome,{attempts:1});
  const zh=harnessStatus("zh-CN",outcome,{attempts:1});
  assert.match(en,/Installer view not confirmed.*3 trials.*p1.*No new solve.*API × 1.*not in the checkpoint.*usage/i);
  assert.match(zh,/Installer.*已回读.*p1.*3 组.*未提交新求解.*API × 1.*未计入存档.*用量/);
  assert.doesNotMatch(en+zh,/No project created|未创建工程|retry|重试/i);
  assert.equal(reviewProjectId(outcome),"p1");
  for (const partial of [{jobs:0,history:[]},{archivedThrough:3},{history:outcome.history.slice(1)},
    {history:outcome.history.map(r=>r.trial===2?{...r,projectId:"wrong"}:r)}]) {
    assert.equal(reviewProjectId({...outcome,...partial}),undefined);
    assert.doesNotMatch(harnessStatus("en",{...outcome,...partial},{attempts:1}),/read back.*p1|not in the checkpoint/i);
  }
  assert.match(harnessStatus("en",{...outcome,jobs:0,history:[]}),/No project created/);
  assert.doesNotMatch(harnessStatus("en",outcome),/API ×/);
});

test("a failed final planner call is distinct from losing a final write receipt",()=>{
  const outcome={...resumed(6,6),issue:"provider",reason:"proposal"};
  const hint={title:"Delivery unknown.",action:"Check usage."};
  assert.match(harnessStatus("en",outcome,{hint}),/Archived through trial 6.*do not replay.*No final trial selected.*Delivery unknown.*Check usage/);
  assert.match(harnessStatus("zh-CN",outcome,{hint}),/存至第 6 组.*勿从旧存档重跑.*未选定最终方案.*Delivery unknown/);
  assert.doesNotMatch(harnessStatus("en",resumed(6,6)),/No final trial selected/);
});

test("manual takeover between readback and archive does not hide the outstanding receipt",()=>{
  const outcome={...resumed(4,3),phase:"stopped",reason:"manual",issue:undefined};
  const en=harnessStatus("en",outcome,{stage:"verified"});
  const zh=harnessStatus("zh-CN",outcome,{stage:"verified"});
  assert.match(en,/stopped.*4 trials verified.*archive receipts for 3.*trial #4.*unconfirmed.*do not resubmit/i);
  assert.match(zh,/已停止.*已核对 4 组.*3 组存档回执.*第 4 组.*未确认.*勿重复提交/);
  assert.doesNotMatch(en+zh,/failed|final|失败|最终/);
  assert.equal(reviewProjectId(outcome),undefined);
});

const a={projectId:"p1",digest:"a".repeat(64)};
const b={projectId:"study-b",digest:"b".repeat(64)};
const code=ref=>ref.projectId+"#"+ref.digest;

function home(t) {
  const storage=new Map();
  const index=harnessBookmarks(()=>({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}));
  index.remember(a);
  const elements=new Map(), opened=[];
  class Control extends EventTarget {
    value="";
    setAttribute() {}
    toggleAttribute() {}
    replaceChildren(...options) { this.value=options[0]?.value ?? ""; }
    click() { if (!this.disabled) this.dispatchEvent(new Event("click")); }
  }
  function byId(id) {
    if (!elements.has(id)) elements.set(id,new Control());
    return elements.get(id);
  }
  globalThis.document={getElementById:byId};
  globalThis.Option=class { constructor(text,value) { this.value=value; } };
  t.after(()=>{delete globalThis.document;delete globalThis.Option;});
  const composer={resume(label) { this.resuming=true;opened.push(label); }};
  const ui=bindHarnessContinuation({byId,language:()=>"en",composer,busy:()=>false,context(){},index});
  ui.refresh();
  const field=byId("home-study-reference"), button=byId("home-study-resume");
  function paste(ref) {
    byId("home-study-advanced").open=true;
    field.value=code(ref);
    field.dispatchEvent(new Event("input"));
  }
  return {ui,index,field,button,paste,opened,byId,storage};
}

test("decision-only consent is explicit, excludes edits, and never silently falls back to trial mode",t=>{
  const {ui,button,byId}=home(t);
  button.click();
  byId("review").checked=true;
  const decision=byId("decision"), input=byId("attempts");
  decision.checked=true;
  decision.dispatchEvent(new Event("change"));
  for (const value of ["","7","9.5","12","NaN"]) {
    input.value=value;
    ui.preview(true);
    assert.equal(byId("review-field").hidden,true);
    assert.equal(byId("attempts-field").hidden,false);
    assert.ok(ui.choice().finish);
    assert.throws(()=>ui.checkIndex(),/decision_budget/);
  }
  input.value="11";
  ui.preview(true);
  assert.match(byId("scope").textContent,/11 prior attempts.*1 call.*12 total.*No retry/);
  assert.match(byId("intro").textContent,/6 saved results.*No new solves/);
  assert.deepEqual(ui.choice(),{resume:a,finish:{priorAttempts:11,ceiling:12}});
  ui.checkIndex();
  ui.settle({phase:"stopped",reason:"manual",jobs:0},a);
  button.click();
  assert.equal(input.value,"");
  assert.deepEqual(ui.choice(),{resume:a});
});

test("one local slot survives a cold reopen or forgotten bookmark and rejects a competing charge",async t=>{
  const {ui,index,storage,byId,button,paste}=home(t);
  const second=harnessBookmarks(()=>({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}));
  const results=await Promise.allSettled([ui.precharge(a,12),second.charge(a,12)]);
  assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
  assert.match(results.find(x=>x.status==="rejected").reason.message,/attempts_changed/);
  index.forget(a);
  assert.equal(second.attempts(a),12);
  assert.equal(index.attempts(b),0);
  paste(a);
  button.click();
  byId("decision").checked=true;
  byId("attempts").value="11";
  assert.throws(()=>ui.checkIndex(),/attempts_changed/);
  await assert.rejects(ui.precharge(a,13),/attempts_changed/);
  await assert.rejects(ui.precharge(a,6),/attempts_changed/);
});

test("lost local usage storage cannot grant a model request",async()=>{
  const bad=harnessBookmarks(()=>({getItem:()=>null,setItem(){}}));
  await assert.rejects(bad.charge(a,6),/attempts_changed/);
  for (const value of ["", "4.5", "12.0", "-1", "13", "1e1"]) {
    const corrupt=harnessBookmarks(()=>({getItem:()=>value}));
    await assert.rejects(corrupt.charge(a,12),/attempts_changed/);
  }
});

test("a six-result provider interruption offers a separate final choice, never auto-approves it",t=>{
  const {ui,index,byId,button,storage}=home(t);
  const cold=harnessBookmarks(()=>({getItem:k=>storage.get(k)}));
  button.click();
  ui.settle({...resumed(6,6),issue:"provider",reason:"proposal"},a);
  ui.refresh();
  assert.deepEqual(index.read(),[a]);
  assert.equal(cold.pending(a),true);
  assert.match(button.textContent,/Final choice only/);
  button.click();
  ui.preview(true);
  assert.equal(byId("decision").checked,true);
  assert.equal(byId("decision").disabled,true);
  assert.throws(()=>ui.checkIndex(),/decision_budget/);
  byId("attempts").value="11";
  ui.checkIndex();
  const outcome={phase:"done",jobs:6,selection:2,previous:{decisionRecovery:ui.choice().finish}};
  assert.match(harnessStatus("en",outcome),/#2 saved.*6 read back, 0 new solves.*12\/12/);
  assert.match(harnessStatus("zh",outcome),/终选 #2.*新增 0.*12\/12/);
  ui.settle(outcome,a);
  assert.deepEqual(index.read(),[]);
  assert.equal(cold.pending(a),false);
});

test("returning home selects the newly saved project, not an older pending project",t=>{
  const {ui,index,field,button,byId}=home(t);
  ui.settle({phase:"stopped",reason:"checkpoint",saved:b,issue:"resume_budget:5:4"});
  ui.refresh();
  assert.deepEqual(index.read(),[b,a]);
  assert.equal(field.value,code(b));
  assert.match(button.textContent,/Review only.*4 calls left/);
  assert.equal(button.disabled,true);
  const list=byId("home-study-checkpoints");
  list.value=a.digest;
  list.dispatchEvent(new Event("change"));
  ui.refresh();
  button.click();
  assert.deepEqual(ui.choice(),{resume:a});
});

test("withdrawing or cancelling review keeps the project but not the review action",t=>{
  const {ui,button,byId,opened}=home(t);
  button.click();
  for (const review of [true,false,true]) {
    byId("review").checked=review;
    ui.preview(true);
    assert.equal(byId("start").textContent,review?"Open for review":"Approve & resume");
    assert.equal(byId("intro").textContent.includes("until you confirm"),review);
    assert.deepEqual(ui.choice(),review?{resume:a,review:true}:{resume:a});
  }
  ui.settle({phase:"stopped",reason:"manual",jobs:0},a);
  ui.refresh();
  button.click();
  assert.equal(opened.length,2);
  ui.preview(true);
  assert.equal(byId("start").textContent,"Approve & resume");
  assert.deepEqual(ui.choice(),{resume:a});
});

for (const issue of ["checkpoint_write","checkpoint_changed","checkpoint_invalid","result_mismatch"]) {
  test("cold bookmark: "+issue+" requires review without losing the locator",t=>{
    const {ui,index,paste,button,opened,byId}=home(t);
    button.click();
    const outcome=issue==="checkpoint_write" ? resumed(3,undefined) : {phase:"failed",reason:"unconfirmed",issue,jobs:0};
    assert.match(harnessStatus("en",outcome),/do not resubmit/i);
    ui.settle(outcome,a);
    ui.refresh();
    assert.deepEqual(index.read(),[a]);
    assert.equal(button.disabled,true);
    assert.match(button.textContent,/Review only/);
    assert.match(byId("home-study-reference-note").textContent,/not confirmed.*Workbench/i);
    paste(a);
    button.click();
    assert.equal(opened.length,1);
    paste(b);
    button.click();
    assert.deepEqual(ui.choice(),{resume:b});
  });
}

test("a superseded project stays review-only without blocking a different project",t=>{
  const {ui,index,paste,button,opened,byId}=home(t);
  const result={phase:"failed",reason:"unconfirmed",issue:"superseded",jobs:3};
  button.click();
  ui.settle(result,a);
  ui.refresh();
  assert.deepEqual(index.read(),[a]);
  assert.equal(button.disabled,true);
  paste(a);
  assert.equal(byId("home-study-reference-note").textContent,harnessStatus("en",result));
  button.click();
  assert.equal(opened.length,1);
  paste(b);
  button.click();
  assert.deepEqual(ui.choice(),{resume:b});
});

test("pasting a retired reference after manual takeover cannot reopen approval for it",t=>{
  const {ui,index,paste,button,opened}=home(t);
  button.click();
  ui.settle({...resumed(3,3),phase:"stopped",reason:"manual",issue:undefined},a);
  ui.refresh();
  assert.deepEqual(index.read(),[]);
  paste(a);
  button.click();
  assert.equal(opened.length,1);
  assert.equal(button.disabled,true);
  const newer={...a,digest:b.digest};
  paste(newer);
  button.click();
  assert.deepEqual(ui.choice(),{resume:newer});
});
