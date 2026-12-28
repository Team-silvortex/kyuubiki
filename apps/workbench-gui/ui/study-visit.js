import { beamMission, guidedBeam, leseBeam, beamApprovalActive } from "./shared/beam-mission.js";
import { trussStudy, trussLeseStudy } from "./shared/truss-study.js";
import { standMission } from "./shared/stand-mission.js";
import { fieldMission } from "./shared/field-mission.js";
import { runNativeLese } from "./shared/lese-visit.js";

import { harness } from "./shared/harness-channel.js";
const routes=[beamMission,guidedBeam,trussStudy,leseBeam,trussLeseStudy,standMission,fieldMission,harness];
const validId=id=>typeof id==="string" && /^[a-f0-9]{32}$/.test(id);
const ensure=value=>{ if (!value) throw Error("study:invalid"); };

// No URL, command, object or widget is selected by the caller. The visit
// belongs to the editor; only its latest scope can open the native VM.
export function studyRoute(protocol,language) {
  const route=routes.find(item=>item.protocol===protocol);
  ensure(route && typeof language==="string" && /^[\w-]{1,16}$/.test(language));
  return route.path+(route===beamMission ? "" : "&desktopLanguage="+encodeURIComponent(language));
}

export function editorVisit({invoke,send,post,describe,execute=runNativeLese}) {
  const owner=new AbortController();
  const {signal}=owner;
  let scope, debt, running=false, stopped=false, end, settling=false;
  let approval, checkpointSaved=false;
  const live=()=>!signal.aborted && !stopped && beamApprovalActive(approval);
  function stop() {
    if (signal.aborted) return;
    owner.abort();
    debt?.reject(Error("study:closed"));
    debt=undefined;
    scope=undefined;
  }
  function leave() {
    if (signal.aborted) return;
    stop();
    post({type:"stop",reason:"disconnected"});
    describe("disconnected");
  }
  async function program(msg) {
    const target=scope;
    ensure(live() && !running && !end && target && target.session===msg.scope?.session &&
      target.epoch===msg.scope.epoch && msg.scope.window==="workbench" && typeof msg.source==="string");
    const {control}=msg;
    ensure(control===undefined || (typeof control==="string" && /^[a-z][a-z0-9_]{0,63}$/.test(control)));
    running=true;
    scope=undefined;
    const {session,epoch}=target;
    let result;
    describe("script");
    try {
      const raw=await execute(invoke,target,msg.source,request=>new Promise((resolve,reject)=>{
        ensure(live() && !debt && request.window==="workbench" && request.session===session && request.epoch===epoch);
        debt={id:request.request_id,session,epoch,resolve,reject};
        post({type:"choice",choice:{op:"effect",request}});
      }),signal,control ? {control} : {});
      result={value:raw?.result?.type==="string" ? raw.result.value : null};
    } catch(error) {
      if (signal.aborted || stopped) return;
      if (String(error?.message??error)!=="lese:admission") throw error;
      result={issue:"admission"};
    } finally { running=false; }
    ensure(live() && !debt);
    send({type:"result",session,epoch,...result});
  }
  function fromEditor(data) {
    if (signal.aborted) return;
    if (data?.type==="committed") {
      ensure(settling && end==="done" && data.phase==="done" && live());
      send({type:"ack",phase:"done"});
      stop();
      describe(checkpointSaved?"checkpoint":"done");
      return;
    }
    if (data?.type==="reply") {
      const r=data.reply;
      ensure(live() && running && debt && r?.request_id===debt.id && r.window==="workbench" &&
        r.session===debt.session && r.epoch===debt.epoch);
      const {resolve}=debt;
      debt=undefined;
      resolve(r);
      return;
    }
    if (data?.type==="script") {
      const next=data.scope;
      ensure(live() && !scope && !running && !end && next?.window==="workbench" &&
        validId(next.session) && validId(next.epoch));
      scope={window:"workbench",session:next.session,epoch:next.epoch};
      describe("model");
    } else if (data?.type==="manual" || data?.type==="leaving") {
      send({type:"event",data});
      send({type:"leave"});
      stop();
      describe(data.type==="manual"?"manual":"disconnected");
      return;
    } else if (data?.type==="end") {
      ensure(!end);
      end=data.phase;
    } else if (data?.type==="saved") {
      checkpointSaved=true;
      describe("archive");
    } else if (data?.type==="trialArchive" || data?.type==="finalArchive") describe("archive");
    else if (data?.type==="reserve") describe("inspection");
    else if (data?.type==="pause") describe(data.paused || data.hidden ? "paused" : "workbench");
    else if (data?.type==="archive") describe("archive");
    else if (data?.type==="decide") describe("model");
    else if (data?.type==="progress" || data?.type==="authorize") describe("workbench");
    send({type:"event",data});
  }
  function begin(grant) {
    ensure(!approval && !signal.aborted && beamApprovalActive(grant?.approvedAt));
    approval=grant.approvedAt;
  }
  function fromHub(msg) {
    if (signal.aborted) return;
    if (msg?.type==="program") return program(msg);
    if (msg?.type==="stop") {
      stopped=true;
      post(msg);
      return;
    }
    if (msg?.type==="settled") {
      ensure(!settling);
      if (msg.phase==="done") {
        ensure(live() && end==="done" && !running && !scope && !debt);
        settling=true;
        post({...msg,confirmStudy:true});
      } else {
        post(msg);
        send({type:"leave"});
        stop();
        describe(msg.phase==="stopped"?"manual":"failed");
      }
      return;
    }
    if (msg?.type==="choice") {
      ensure(live() && !settling && !running && !debt && !scope && !end && msg.choice?.op!=="effect");
    } else ensure(msg?.type==="pulse");
    post(msg);
  }
  return {begin,fromEditor,fromHub,leave,closed:()=>signal.aborted};
}
