import { hubActionBinding } from "./hub-app-config.js";
import { observation, navigation } from "./shared/leselang-gui-observation.js";
import { readHandoff, readObjectReference } from "./shared/lese-handoff.js";
import { runObservedLese, visitProgram } from "./shared/lese-visit.js";

const uuid=()=>crypto.randomUUID().replaceAll("-","");
// The carrier is bound to one window incarnation. Visits, unlike this
// endpoint, must never share a session or an action receipt.
let windowId;
const hubInstance=()=>windowId??=uuid();
const validId=id=>typeof id==="string" && /^[a-f0-9]{32}$/.test(id);

// A click only prepares this visit. No long-running native work or modal
// confirmation is allowed inside the VM's short effect deadline.
async function claim({invoke,signal,check,epoch,action,title,source,control}) {
  let receipt="ready";
  const read=observation("Action request",()=>receipt);
  const controls={
    receipt:read,
    [action]:navigation(title,read,(p,n)=>p==="ready" && n===0,()=>{receipt=uuid();}),
  };
  const value=await runObservedLese({invoke,signal,check,scope:{window:"hub",epoch,session:uuid()},
    controls,source,output:"receipt",action,control});
  if (!validId(receipt) || value!==receipt) throw Error("lese:readback");
  return receipt;
}

const readStep=visitProgram("receipt");

// A reviewed plan binds exactly one action at a time. The script sees neither
// its private parameters nor a general-purpose command executor.
export async function runApprovedStep({action,invoke,signal,current,dispatch}) {
  const epoch=hubInstance();
  const check=()=>{
    if (signal.aborted || !current()) throw Error("lese:revoked");
  };
  let dispatched=false;
  try {
    const binding=hubActionBinding(action);
    if (!binding) throw Error("lese:control");
    const ticket=await claim({invoke,signal,check,epoch,action:binding.control,
      title:binding.summary,source:visitProgram("receipt",binding.control)});
    check();
    const outcome=await dispatch(()=>{
      check();
      if (dispatched) throw Error("lese:spent");
      dispatched=true;
    });
    if (outcome?.action!==action) throw Error("lese:changed");
    if (outcome.status!=="completed") return outcome;
    check();
    if (!dispatched) throw Error("lese:unclaimed");
    const receipt=JSON.stringify({ticket,action,status:outcome.status});
    await runObservedLese({invoke,signal,check,scope:{window:"hub",epoch,session:uuid()},
      source:readStep,controls:{receipt:observation("Action result",()=>receipt)},output:"receipt"});
    check();
    return outcome;
  } catch {
    if (signal.aborted) return {action,status:"cancelled"};
    // Never replay a command after losing its acknowledgement.
    throw Error(dispatched ? "lese:unconfirmed" : "lese:not-started");
  }
}

// Only classify a denial during the read-only Installer visit. An unknown
// reply to a later Workbench mutation must still go through reconciliation.
export function inspectionIssue(error) {
  const code=typeof error==="string" ? error : error?.message;
  return ["study:unverified","study:changed","lese:changed"].includes(code) ? "poolMismatch" : "ticket";
}

// The user approves a read-only inspection. A Hub script can request that
// specific operation; it cannot pick the executable, path, agent, or command.
export async function inspectRoute({kind="truss",offer,pool,peers,author,invoke,check,signal,status}) {
  const target=readObjectReference(offer?.target);
  if (!["truss","stand","beam","field","harness"].includes(kind) || target.host!=="workbench" ||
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
    if (data?.kind!==kind || data.members?.length!==members.length ||
        (kind==="harness" && JSON.stringify(data.solvers)!==JSON.stringify(pool.solvers)) ||
        !members.every(({id,address,build},i)=>
        data.members[i]?.id===id && data.members[i]?.address===address && data.members[i]?.build===build))
      throw Error("lese:changed");
  };
  const instance=hubInstance();
  let repair;
  for (;;) {
    check();
    const program=await author.write("inspect",[],repair);
    check();
    try {
      await claim({invoke,signal,check,epoch:instance,action:"inspect_services",
        title:"Inspect running solvers",source:program.source,control:program.control});
      check();
      author.accept(program);
      break;
    } catch (e) {
      check();
      const reason=String(e?.message??e);
      if (!["lese:admission","lese:readback"].includes(reason)) throw e;
      repair={issue:reason==="lese:admission" ? "syntax" : "readback"};
    }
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
