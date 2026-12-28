import { editorVisit, studyRoute } from "./study-visit.js";
import { installWorkbenchCheckpointHost } from "./shared/checkpoint-recovery-bridge.js";

const { invoke: invokeTauri, Channel } = window.__TAURI__.core;
const origin="http://127.0.0.1:3000";
const frame=document.getElementById("workbench-frame");
const status=document.getElementById("study-state");
const labels={
  loading:["Opening the editor","正在打开编辑器"],
  inspection:["Installer · Checking solvers","Installer · 正在检查求解器"],
  workbench:["Workbench · Running","Workbench · 执行中"],
  model:["Hub · Waiting for the model","Hub · 等待模型回复"],
  script:["Workbench · Running Lese","Workbench · 执行 Lese"],
  manual:["Manual control","已交还人工操作"],
  paused:["Paused","已暂停"],
  archive:["Saving project scripts","正在保存项目脚本"],
  checkpoint:["Saved · Resume study in Hub","已存档 · 回到 Hub 接续试算"],
  failed:["Stopped · Check Hub before retrying","已停止 · 重试前请先查看 Hub"],
  disconnected:["Connection lost · Check the project before retrying","连接中断 · 重试前请先核对项目"],
  done:["Complete · Export report in Hub","已完成 · 前往 Hub 导出报告"],
};
let id,protocol,language,port,channels,timer,deadline,early=[],queue=Promise.resolve(),ready=false;
function describe(phase) {
  status.dataset.phase=phase;
  status.textContent=labels[phase][language?.startsWith("zh") ? 1 : 0];
}
const editor=editorVisit({invoke:invokeTauri,post:data=>port?.postMessage(data),describe,send});
function release() {
  clearInterval(timer);
  clearTimeout(deadline);
  window.removeEventListener("message",handshake);
  port?.close();
  if (!port) {channels?.port1.close();channels?.port2.close();}
}
function lost() {
  if (!editor.closed()) {
    editor.leave();
    if (id) send({type:"leave"});
  }
  release();
}
function send(data) {
  queue=queue.then(()=>invokeTauri("write_study_visit",{id,data}));
  void queue.catch(()=>{
    if (data.type==="ack") describe("disconnected");
    lost();
  });
}
function handshake(event) {
  if (event.origin!==origin || event.source!==frame.contentWindow || !event.source ||
    event.data?.type!==protocol || event.data.operation!=="ready" || ready) return;
  if (event.data.confirmStudy!==true) return lost();
  ready=true;
  clearInterval(timer);
  window.removeEventListener("message",handshake);
  send({type:"ready",protocol,capabilities:event.data});
}
function open(data) {
  const path=studyRoute(data.protocol,data.language);
  protocol=data.protocol;
  language=data.language;
  document.documentElement.lang=language;
  document.getElementById("study-source").textContent=protocol.includes("-lese/") ? "Hub / Installer / Lese" : "Hub";
  describe("loading");
  channels=new MessageChannel();
  window.addEventListener("message",handshake);
  // The operator can keep editing after the study channel has handed back.
  const detach=installWorkbenchCheckpointHost(frame,(action,payload)=>
    invokeTauri("study_checkpoint",{request:{action,...payload}}));
  window.addEventListener("pagehide",detach,{once:true});
  frame.src=origin+path+"#desktopCheckpoint=1";
  timer=setInterval(()=>frame.contentWindow?.postMessage({type:protocol,operation:"probe",confirmStudy:true},origin),180);
  void invokeTauri("focus_study_visit").catch(()=>{});
}
function begin(data) {
  if (data.grant?.language!==language || !frame.contentWindow) throw Error("study:grant");
  editor.begin(data.grant);
  clearTimeout(deadline);
  port=channels.port1;
  port.onmessage=event=>{
    try {editor.fromEditor(event.data);}
    catch {return lost();}
    if (editor.closed()) release();
  };
  port.onmessageerror=lost;
  frame.contentWindow.postMessage({...data.grant,type:protocol,operation:"begin"},origin,[channels.port2]);
  describe("workbench");
}
async function receive(data) {
  if (editor.closed()) return;
  if (data?.type==="leave") return lost();
  if (data?.type==="open" && !protocol) return open(data);
  if (data?.type==="focus" && protocol) {
    await invokeTauri("focus_study_visit").catch(()=>{});
    return;
  }
  if (data?.type==="begin" && ready && !port) return begin(data);
  if (!port) throw Error("study:unpaired");
  await editor.fromHub(data);
  if (editor.closed()) release();
}
window.addEventListener("pagehide",lost,{once:true});
deadline=setTimeout(lost,26_000);
async function attach() {
  const events=new Channel();
  events.onmessage=data=>{
    if (id) void receive(data).catch(lost);
    else if (early.length<4) early.push(data);
    else lost();
  };
  id=await invokeTauri("attach_study_visit",{events});
  for (const data of early) await receive(data);
  early=[];
}
void attach().catch(lost);
