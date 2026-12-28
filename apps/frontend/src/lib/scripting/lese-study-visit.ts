import { createHandoffReceiver, readHandoff } from "../../../../desktop-shared/src/lese-handoff.ts";
import { registeredVisit } from "../../../../desktop-shared/src/lese-visit.ts";
import type { Adapter, Request } from "../../../../desktop-shared/src/lese-bridge.ts";
import type { StudyControls } from "./editor-study-port";
import type { TrussFeedback } from "../../../../desktop-shared/src/truss-study.ts";

type Controls = Pick<StudyControls<unknown,unknown>,"studyPool"|"valid"|"requireActive"|"beforeDispatch"|"decide">;
const random = () => crypto.randomUUID().replaceAll("-","");

type Packet = { op?:string; request?:Request; result?:string; issue?:string };
const packet = (raw:unknown) => raw as Packet | undefined;

export async function observePool(control:Controls) {
  const members = await control.studyPool?.();
  control.requireActive();
  if (!members || members.length < 1 || members.length > 8) throw Error("study:pool");
  const peers = members.map(raw => {
    const item = raw as {id?:string; host?:string; port?:number};
    if (!item || typeof item.id!=="string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(item.id) ||
        !["127.0.0.1","::1"].includes(item.host ?? "") ||
        !Number.isSafeInteger(item.port) || !item.port || item.port<=1024 || item.port>65535)
      throw Error("study:pool");
    return [item.id,(item.host==="::1" ? "[::1]" : item.host)+":"+item.port] as const;
  });
  for (const key of [0,1]) if (new Set(peers.map(p=>p[key])).size!==peers.length) throw Error("study:pool");
  return peers;
}

// Reserve in the editor, *before* the paired Hub invokes Installer. A source
// delivery is distinct from the one-shot claim on the already-private port.
export async function pairStudy(control:Controls, kind:"truss" | "stand" | "beam" | "field" | "harness" = "truss") {
  const task="build_"+kind;
  const target = {host:"workbench",instance:random(),object:"blank_"+kind,visit:random(),revision:"0"};
  const receiver = createHandoffReceiver({id:random(),currentTarget:()=>target,authorized:control.valid});
  try {
    const peers = await observePool(control);
    const delivery = readHandoff(await control.decide({type:"reserve",offer:receiver.offer,peers}));
    control.requireActive();
    if (delivery.source.host!=="hub" || delivery.source.object!=="installer_inspection" ||
        delivery.source_task!=="inspect_services" || delivery.target_task!==task || delivery.input!=="pool")
      throw Error("study:route");
    const samePeers = async () => {
      if (JSON.stringify(peers)!==JSON.stringify(await observePool(control))) throw Error("study:pool_changed");
    };
    await samePeers();
    const evidence = await control.decide({type:"claim",id:receiver.offer.id});
    const check = receiver.accept(delivery,evidence,{task,arguments:{pool:JSON.stringify(peers)}});
    check();
    const recheck = async () => {
      check();
      await samePeers();
      if (await control.decide({type:"recheck"})!==true) throw Error("study:unconfirmed");
      check();
    };
    return {check,agents:peers.map(p=>p[0]),recheck,close:receiver.close,epoch:target.visit};
  } catch (error) {
    receiver.close();
    throw error;
  }
}

// Every effect originates in the bounded native VM. Even during repair the
// only objects in this registry are the new draft and its read-only receipt.
export async function observeEditorVisit(
  control:Controls, pairing:Awaited<ReturnType<typeof pairStudy>>,
  stage:string, controls:Record<string,Adapter>, button:string | readonly string[] | undefined, feedback?:{issue:string},
) {
  const scope = {window:"workbench",epoch:pairing.epoch,session:random()};
  const live = () => { control.requireActive(); pairing.check(); };
  const bridge = registeredVisit(scope,controls,live);
  try {
    await control.beforeDispatch();
    let next = packet(await control.decide({type:"script",stage,scope,feedback}));
    while (next?.op==="effect" && next.request) {
      await control.beforeDispatch();
      const reply = await bridge.handle(next.request);
      next = packet(await control.decide({type:"reply",reply}));
    }
    live();
    if (next?.op==="rejected") return {issue:"syntax"};
    if (next?.op!=="observed") throw Error("lese:disconnected");
    const value = next.result;
    try {
      if (button && typeof button!=="string") {
        const clicked = button.filter(name=>controls[name]?.read().clicks===1);
        if (clicked.length!==1) return {issue:"readback"};
        bridge.verify(value,"receipt",clicked[0]);
      } else bridge.verify(value,"receipt",button);
    } catch {
      return {issue:"readback"};
    }
    if (typeof value!=="string") throw Error("lese:invalid");
    return {value,receipt:JSON.parse(value)};
  } finally { bridge.close(); }
}

export async function readStudyReceipt(control:Controls,pair:Awaited<ReturnType<typeof pairStudy>>,receipt:Adapter) {
  let feedback;
  for (let i=0;i<4;i++) {
    const result=await observeEditorVisit(control,pair,"read",{receipt},undefined,feedback);
    if (!result.issue && result.value) return {value:result.value,proof:result.receipt};
    feedback={issue:result.issue ?? "readback"};
  }
  throw Error("study:readback");
}

export async function runEditorScript(
  control:Controls, pairing:Awaited<ReturnType<typeof pairStudy>>,
  stage:string, controls:Record<string,Adapter>, feedback?:TrussFeedback,
) {
  const button = stage==="read" ? undefined : stage==="select" ? "finish" : "run_cases";
  const result=await observeEditorVisit(control,pairing,stage,controls,button,feedback);
  const { receipt } = result;
  if (result.issue) return {issue:result.issue};
  if (receipt.status==="invalid") {
    const {issue,crossing,member,segments} = receipt as TrussFeedback;
    return {issue,crossing,member,segments};
  }
  if (stage!=="read" && (receipt.stage!==stage || receipt.status!=="prepared")) throw Error("lese:invalid");
  return {value:result.value!,receipt};
}
