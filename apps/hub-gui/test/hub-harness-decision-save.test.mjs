import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { harnessBookmarks } from "../ui/hub-harness-continuation.js";

// Isolate only the lazy runner imported by this test's Hub controller. Keep
// the real composer, approval, usage meter, report and save event handlers.
const controller=new URL("../ui/hub-research.js?decision-save-test",import.meta.url).href;
register("data:text/javascript,"+encodeURIComponent(`
  export function resolve(name,context,next) {
    if (context.parentURL===${JSON.stringify(controller)} && name==="./hub-harness.js")
      return {shortCircuit:true,url:"data:text/javascript,export const runHarness=o=>globalThis.fixtureDecision(o)"};
    return next(name,context);
  }
`));
const {bindResearch}=await import(controller);

const ref={projectId:"synthetic",digest:"a".repeat(64)};
const recovery={digest:"b".repeat(64),priorAttempts:11,ceiling:12,model:"final"};
const first=[1,2,3,4,5].map(round=>({round,status:200,ms:10*round}));
const history=[1,2,3,4,5,6].map(trial=>({
  trial,base:0,label:"sample",projectId:ref.projectId,jobId:"j"+trial,versionId:"v"+trial,
  modelId:"m"+trial,workerId:"rust-agent-rpc@fixture",metrics:{max_force:trial,max_displacement:trial/100},
  readings:[[0],[trial/100]],input:{tool:"solve_spring_1d",nodes:[[0,true,0],[1,false,trial]],members:[[0,1,100]]},
}));

function controls(t) {
  const elements=new Map(),values=new Map();
  class Element {
    value=""; textContent=""; dataset={}; parentElement={closest:()=>null,before() {}};
    children=[]; options=[]; events=new Map(); attrs=new Map();
    set id(id) { elements.set(id,this); }
    addEventListener(name,fn) {
      if (!this.events.has(name)) this.events.set(name,[]);
      this.events.get(name).push(fn);
    }
    async emit(name) { for (const fn of this.events.get(name)??[]) await fn({target:this}); }
    setAttribute(k,v) { this.attrs.set(k,v); }
    removeAttribute(k) { this.attrs.delete(k); }
    toggleAttribute(k,v) { if (v) this.setAttribute(k,""); else this.removeAttribute(k); }
    hasAttribute(k) { return this.attrs.has(k); }
    add(option) { this.options.push(option); if (this.options.length===1) this.value=option.value; }
    replaceChildren(...items) { this.children=items; this.value=items[0]?.value??""; }
    append(...items) { this.children.push(...items); }
    prepend(...items) { this.children.unshift(...items); }
    contains(item) { return this.children.includes(item); }
    querySelector(tag) { return this.children.find(child=>child.tag===tag); }
    closest() { return this.parentElement; }
    before() {}
    after() {}
    remove() {}
    showModal() { this.open=true; }
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
  }
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  const globals={
    document:{getElementById:get,createElement:tag=>Object.assign(new Element(),{tag})},
    Option:class { constructor(text,value) { Object.assign(this,{text,value}); } },
    MutationObserver:class { observe() {} }, HTMLInputElement:class extends Element {},
    window:{},localStorage:storage,fetch:()=>assert.fail("offline only"),
  };
  for (const [key,value] of Object.entries(globals)) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if (previous) Object.defineProperty(globalThis,key,previous); else delete globalThis[key];});
  }
  const index=harnessBookmarks(()=>storage);
  index.remember(ref);
  return {get,index};
}

async function visit(t,{language="en",round=12}={}) {
  const {get,index}=controls(t);
  await index.charge(ref,11);
  const saves=[],audit=[],runs=[];
  let task,reply,planning;
  globalThis.fixtureDecision=async ({handoff,notify,precharge,record})=>{
    runs.push(handoff);
    const goal="Run at least 6 trials.";
    notify({phase:"restored",goal,history,model:"first",calls:11,ceiling:12});
    notify({phase:"planning",round:12});
    planning=get("mission-status").textContent;
    await precharge(12);
    record({round,model:"final",status:200,ms:250,tokens:{input:8,output:3},requestId:"not-for-export"});
    return {phase:"done",jobs:6,selection:6,history,
      previous:{model:"first",usage:first,count:3,goal,decisionRecovery:recovery}};
  };
  t.after(()=>{delete globalThis.fixtureDecision;});
  const field=value=>Object.assign(get("field-"+value),{value});
  const noop=()=>{};
  const ui=bindResearch({
    e:{assistantModelPreset:field("chat"),assistantModelName:field("final"),
      assistantBaseUrl:field("https://offline.invalid"),assistantApiKey:field(""),assistantPrompt:get("prompt")},
    state:{language},vault:{activate:noop,connection:()=>({}),blocked:()=>false},
    picker:{form:get("form"),fields:[]},show:noop,setAssistantPanelOpen:noop,syncAssistantSettingsFromInputs:noop,
    validateAssistantBaseUrl:normalized=>({normalized}),assistantHostRequiresTrust:()=>false,
    ensureAssistantHostTrust:async()=>true,rememberHubAssistantAudit:event=>audit.push(event),
    active:()=>task,start:()=>task={controller:new AbortController()},finish:()=>{task=null;},
    hubDynamic:()=>"",stops:[],
    async invokeTauri(command,args) {
      if (command==="check_study_pool") return {kind:"harness",members:[{id:"fixture"}]};
      assert.equal(command,"save_study_document");
      saves.push(structuredClone(args));
      return reply;
    },
  });
  const fieldFor=id=>get("mission-"+id);
  await get("home-study-resume").emit("click");
  fieldFor("decision").checked=true;
  await fieldFor("decision").emit("change");
  fieldFor("attempts").value="11";
  await fieldFor("attempts").emit("input");
  assert.equal(fieldFor("start").disabled,false);
  await fieldFor("start").emit("click");
  assert.deepEqual(runs,[{resume:ref,finish:{priorAttempts:11,ceiling:12}}]);
  assert.match(audit[0].note,/calls≤1; final-only; prior=11; total≤12.*solves≤0/);
  assert.equal(index.attempts(ref),12);
  assert.match(planning,/12\/12/);
  assert.equal(ui.controls().read().round,12);
  assert.equal(fieldFor("usage").textContent,"API × 1 · HTTP 200 · 0.25 s · ↑ 8 ↓ 3 tokens");
  const save=async (kind,response)=>{
    fieldFor("format").value=kind;
    reply=response;
    await fieldFor("report").emit("click");
    assert.equal(fieldFor("report").disabled,false);
  };
  return {fieldFor,save,saves,runs};
}

test("Hub saves a single flat decision document as page or report without recharging the visit",async t=>{
  const {fieldFor,save,saves,runs}=await visit(t);
  assert.equal(fieldFor("save").hidden,false);
  const status=fieldFor("status"),summary=status.textContent;
  assert.match(summary,/6 read back, 0 new solves.*12\/12/);
  await save("page",false);
  assert.equal(status.textContent,summary);
  await save("page",undefined);
  assert.equal(status.hasAttribute("data-save-error"),true);
  assert.match(status.textContent,/Not saved/);
  await save("page",true);
  assert.equal(status.hasAttribute("data-save-error"),false);
  assert.match(status.textContent,/Report saved/);
  await save("report",true);
  assert.equal(runs.length,1);
  const content=saves[0].payload.content;
  assert.equal(typeof content,"string");
  assert.deepEqual(saves,["page","page","page","report"].map(kind=>({payload:{kind,content}})));
  assert.doesNotMatch(content,/not-for-export|offline\.invalid/);
  const report=JSON.parse(content);
  assert.deepEqual(Object.keys(report).sort(),
    ["decisionRecovery","format","jobGroup","modelCalls","progress","readout","selection","tools","trials"]);
  assert.equal(report.format,"kyuubiki.harness-lese/v1");
  assert.deepEqual(report.decisionRecovery,recovery);
  assert.deepEqual(report.modelCalls,[...first,{round:12,status:200,ms:250,tokens:{input:8,output:3}}]);
  assert.deepEqual(report.readout.notes.slice(0,2),[
    "first × 5 → [6 calls without details] → final × 1 · API budget used 12/12",
    "6 read back from project · 0 new solves",
  ]);
});

test("a local meter count of one cannot replace ordinal 12 in the export",async t=>{
  const {fieldFor,save,saves}=await visit(t,{language:"zh-CN",round:1});
  assert.equal(fieldFor("save").hidden,true);
  assert.match(fieldFor("status").textContent,/记录不完整，无法导出/);
  await save("page",true);
  assert.deepEqual(saves,[]);
});
