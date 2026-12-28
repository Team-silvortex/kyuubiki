import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runStudyVisit } from "../ui/hub-study-channel.js";
import { workbenchVisit } from "../ui/hub-study-window.js";
import { editorVisit, studyRoute } from "../../workbench-gui/ui/study-visit.js";
import { standMission } from "../ui/shared/stand-mission.js";
import { fieldMission } from "../ui/shared/field-mission.js";
import { beamMission, guidedBeam, leseBeam } from "../ui/shared/beam-mission.js";
import { trussStudy, trussLeseStudy } from "../ui/shared/truss-study.js";

const scope={window:"workbench",session:"1".repeat(32),epoch:"a".repeat(32)};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test("all native study profiles resolve to owned Workbench routes, never caller-selected URLs",()=>{
  for (const profile of [beamMission,guidedBeam,leseBeam,trussStudy,trussLeseStudy,fieldMission,standMission])
    assert.equal(studyRoute(profile.protocol,"zh"),profile.path+(profile===beamMission?"":"&desktopLanguage=zh"));
  assert.throws(()=>studyRoute("https://example.invalid","en"));
  assert.throws(()=>studyRoute(standMission.protocol,"en&x=1"));
});

test("Hub cannot silently open a second editor, including when the native channel is unavailable", () => {
  const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json",import.meta.url)));
  assert.match(config.app.security.csp, /(?:^|; )frame-src 'none';/);
  const unavailable = workbenchVisit(() => assert.fail("must not dispatch"), null);
  assert.throws(() => unavailable.open({}), /study:unavailable/);
});

function local(execute) {
  const upstream=[],editor=[],status=[];
  const visit=editorVisit({execute,post:m=>editor.push(m),send:m=>upstream.push(m),describe:m=>status.push(m)});
  visit.begin({approvedAt:Date.now()});
  return {visit,upstream,editor,status};
}

test("the VM runs at the editor; widget requests and replies never leave Workbench",async()=>{
  const {visit,upstream,editor}=local(async(_,current,source,exchange)=>{
    assert.deepEqual(current,scope);
    assert.equal(source,"demo");
    const reply=await exchange({...current,request_id:1});
    return {result:{type:"string",value:reply.value}};
  });
  visit.fromEditor({type:"script",scope});
  const running=visit.fromHub({type:"program",scope,source:"demo"});
  assert.equal(editor[0].choice.op,"effect");
  visit.fromEditor({type:"reply",reply:{...scope,request_id:1,value:"receipt"}});
  await running;
  assert.deepEqual(upstream.map(m=>m.type),["event","result"]);
  assert.equal(upstream.at(-1).value,"receipt");
  assert.throws(()=>visit.fromHub({type:"choice",choice:{op:"effect"}}));
  await assert.rejects(visit.fromHub({type:"program",scope,source:"demo"}));
  visit.fromEditor({type:"end",phase:"done"});
  visit.fromHub({type:"settled",phase:"done"});
  assert.equal(editor.at(-1).confirmStudy,true);
  assert.equal(upstream.at(-1).type,"event");
  visit.fromEditor({type:"committed",phase:"done"});
  assert.deepEqual(upstream.at(-1),{type:"ack",phase:"done"});
});

test("the shell calls a confirmed checkpoint saved, never complete or ready to export",()=>{
  const {visit,status}=local();
  visit.fromEditor({type:"saved",ref:{projectId:"study"}});
  assert.equal(status.at(-1),"archive");
  visit.fromEditor({type:"end",phase:"done"});
  visit.fromHub({type:"settled",phase:"done"});
  assert.equal(status.at(-1),"archive");
  visit.fromEditor({type:"committed",phase:"done"});
  assert.equal(status.at(-1),"checkpoint");
  assert.ok(!status.includes("done"));
  const done=local();
  done.visit.fromEditor({type:"finalArchive"});
  done.visit.fromEditor({type:"end",phase:"done"});
  done.visit.fromHub({type:"settled",phase:"done"});
  done.visit.fromEditor({type:"committed",phase:"done"});
  assert.equal(done.status.at(-1),"done");
});

test("a broken window channel stops the editor without impersonating a human takeover",()=>{
  const {visit,editor,status,upstream}=local();
  visit.leave();
  visit.leave();
  assert.deepEqual(editor,[{type:"stop",reason:"disconnected"}]);
  assert.equal(status.at(-1),"disconnected");
  assert.deepEqual(upstream,[]);
  assert.equal(visit.closed(),true);
});

test("manual takeover cancels outstanding effects and rejects old visits without undo",async()=>{
  let release;
  const {visit,editor,upstream,status}=local(()=>new Promise(r=>{release=r;}));
  visit.fromEditor({type:"script",scope});
  await assert.rejects(visit.fromHub({type:"program",scope:{...scope,epoch:"f".repeat(32)}}));
  const pending=visit.fromHub({type:"program",scope,source:"demo"});
  visit.fromEditor({type:"manual"});
  release({result:{type:"string",value:"late"}});
  await assert.rejects(pending);
  visit.fromHub({type:"choice",choice:{op:"observed"}});
  assert.deepEqual(upstream.map(m=>m.data?.type ?? m.type),["script","manual","leave"]);
  assert.equal(status.at(-1),"manual");
  assert.deepEqual(editor,[]);
});

test("a manual receipt retires Hub before EOF, without a second write to the closed pipe",async()=>{
  for (const handback of [true,false]) {
    let events, closed = false;
    const messages = [];
    const frame = workbenchVisit(async(name, payload) => {
      if (name === "open_study_window") events = payload.events;
      if (name === "write_study_window") {
        messages.push(payload.data.type);
        if (closed) throw Error("study:closed");
      }
    }, class {});
    const outcome = runStudyVisit({
      frame, signal:new AbortController().signal, protocol:standMission.protocol,
      begin:{language:"en"}, accepts:()=>true, approved:()=>true, pulseDue:()=>false,
    }, ({settle}) => ({
      receive: data => settle({phase:"stopped",reason:data.type,jobs:4}),
      finish: (phase,reason) => settle({phase,reason,jobs:4}),
    }));
    await tick();
    events.onmessage({type:"ready",protocol:standMission.protocol});
    await tick();
    const pending=frame.run(scope,"demo");
    await tick();
    closed=true;
    if (handback) events.onmessage({type:"event",data:{type:"manual"}});
    events.onmessage({type:"leave"});
    events.onmessage({type:"result",session:scope.session,epoch:scope.epoch,value:"late"});
    await assert.rejects(pending,/study:lost/);
    const {phase,reason,jobs}=await outcome;
    assert.deepEqual([phase,reason,jobs],handback ? ["stopped","manual",4] : ["failed","disconnected",4]);
    assert.deepEqual(messages,["open","begin","program"]);
  }
});

test("no success on missing Workbench, lost settlement or out-of-scope effects",async()=>{
  for (const failure of ["missing","leave","late","valid"]) {
    let events;
    const writes=[];
    const visit=workbenchVisit(async(name,payload)=>{
      if (name==="open_study_window") {
        if (failure==="missing") throw Error();
        events=payload.events;
      } else if (name==="write_study_window") writes.push(payload.data);
    },class {});
    let lost=false;
    visit.open({protocol:standMission.protocol,language:"en",disconnect:()=>{lost=true;},ready:()=>{}});
    await tick();
    if (failure==="missing") {assert.equal(lost,true);assert.deepEqual(writes,[]);continue;}
    events.onmessage({type:"ready",protocol:standMission.protocol});
    const settling=visit.settle({type:"settled",phase:"done"});
    await tick();
    assert.equal(writes.at(-1).type,"settled");
    if (failure==="late") events.onmessage({type:"result",session:"unknown"});
    if (failure==="leave") events.onmessage({type:"leave"});
    events.onmessage({type:"ack",phase:"done"});
    assert.equal(await settling,failure==="valid");
  }
});
