import { observation, navigation } from "./shared/leselang-gui-observation.js";
import { readHandoff, readObjectReference } from "./shared/lese-handoff.js";
import { registeredVisit, runNativeLese } from "./shared/lese-visit.js";

const uuid=()=>crypto.randomUUID().replaceAll("-","");
const validId=id=>typeof id==="string" && /^[a-f0-9]{32}$/.test(id);

// The user approves a read-only inspection. A Hub script can request that
// specific operation; it cannot pick the executable, path, agent, or command.
export async function inspectRoute({kind="truss",offer,pool,peers,author,invoke,check,signal,status,execute=runNativeLese}) {
  const target=readObjectReference(offer?.target);
  if (!["truss","stand","beam","field"].includes(kind) || target.host!=="workbench" ||
      target.object!=="blank_"+kind || target.revision!=="0" ||
      !validId(offer.id) || !validId(target.instance) || !validId(target.visit)) throw Error("lese:offer");
  const members=pool?.members;
  if (pool?.kind!==kind || !Array.isArray(members) || !members.length || members.length>8 ||
      !members.every(p=>typeof p?.id==="string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(p.id) &&
        typeof p.address==="string" && typeof p.build==="string" && /^[a-fA-F0-9]{64}$/.test(p.build)) ||
      JSON.stringify(peers)!==JSON.stringify(members.map(p=>[p.id,p.address]))) throw Error("lese:pool");
  const agents=members.map(p=>p.id);
  if (new Set(agents).size!==agents.length) throw Error("lese:pool");
  const verify=data=>{
    check();
    if (data?.kind!==kind || data.members?.length!==members.length || !members.every(({id,address,build},i)=>
        data.members[i]?.id===id && data.members[i]?.address===address && data.members[i]?.build===build))
      throw Error("lese:changed");
  };
  const instance=uuid();
  let repair;
  for (;;) {
    check();
    const program=await author.write("inspect",[],repair);
    check();
    const scope={window:"hub",epoch:instance,session:uuid()};
    let receipt="ready";
    const read=observation("Inspection request",()=>receipt);
    const controls={
      receipt:read,
      inspect_services:navigation("Inspect running solvers",read,(p,n)=>p==="ready" && n===0,
        ()=>{receipt=uuid();}),
    };
    const visit=registeredVisit(scope,controls,check);
    try {
      const result=await execute(invoke,scope,program.source,visit.handle,signal);
      check();
      visit.verify(result?.result?.value,"receipt","inspect_services");
      if (!validId(receipt)) throw Error("lese:readback");
      author.accept(program);
      break;
    } catch (e) {
      check();
      const reason=String(e?.message??e);
      if (!["lese:admission","lese:readback"].includes(reason)) throw e;
      repair={issue:reason==="lese:admission" ? "syntax" : "readback"};
    } finally {visit.close();}
  }
  check();
  status("installer");
  // A visible Installer window alone never produces this native confirmation.
  verify(await invoke("inspect_study_pool",{offer:offer.id,kind}));
  const source = {host:"hub",instance,object:"installer_inspection",visit:uuid(),revision:"1"};
  const envelope = readHandoff({schema_version:1,profile:"lese.handoff",id:offer.id,
    source,target,source_task:"inspect_services",target_task:"build_"+kind,input:"pool",
    value:JSON.stringify(peers)});
  let spent=false;
  return {envelope,agents:Object.freeze(agents),async recheck() {
    check();
    verify(await invoke("check_study_pool",{kind}));
  },claim(id) {
    check();
    if (spent) throw Error("lese:spent");
    spent=true;
    if (id!==offer.id) throw Error("lese:claim");
    return envelope;
  }};
}

// Scope and session come from the editor. Only one registered-object effect
// can be awaiting a reply; deadlines are bounded independently in the VM.
export function editorCarrier({send,invoke,signal,check,execute=runNativeLese}) {
  let pending, active;
  function close() {
    active=undefined;
    pending?.reject(Error("lese:closed"));
    pending=undefined;
  }
  function reply(value) {
    const debt=pending;
    if (!debt || !active || value?.session!==active.session || value.epoch!==active.epoch ||
        value.window!=="workbench" || value.request_id!==debt.id) throw Error("lese:stale");
    pending=undefined;
    debt.resolve(value);
  }
  async function run(scope,source) {
    check();
    if (active || scope?.window!=="workbench" || !validId(scope.session)) throw Error("lese:scope");
    active=scope;
    try {
      const report=await execute(invoke,scope,source,request=>new Promise((resolve,reject)=>{
        check();
        if (pending || active!==scope) throw Error("lese:busy");
        pending={id:request.request_id,resolve,reject};
        send({op:"effect",request});
      }),signal);
      check();
      if (report?.result?.type==="string") return report.result.value;
      return null;
    } catch (e) {
      if (String(e?.message??e)==="lese:admission") return null;
      throw e;
    } finally {close();}
  }
  return {run,reply,close};
}
