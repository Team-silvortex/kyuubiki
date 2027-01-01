import { objectWith, toolFor } from "./shared/harness-tools.js";
import { registeredVisit, runNativeLese, runObservedLese } from "./shared/lese-visit.js";
import { navigation, observation } from "./shared/leselang-gui-observation.js";
import { decode } from "./shared/lese-json.js";
import { syntaxHint } from "./hub-harness-cards.js";

const fail=issue=>{throw Error("harness:"+issue);};
const uuid=()=>crypto.randomUUID().replaceAll("-","");
const scope=()=>({window:"hub",epoch:uuid(),session:uuid()});

function source(text) {
  if (typeof text!=="string" || !text.trim() || new TextEncoder().encode(text).length>8192)
    fail("lese_source");
  return text.trim();
}

// Prove the model's two reusable procedures first on inert, fresh objects.
// No editor, Installer, project access or real command exists at this point.
export async function checkDrivers(content,env) {
  let pair;
  try {
    decode(content,18000,8192);
    pair=objectWith(JSON.parse(content),["activate","observe"]);
  } catch { fail("lese_driver_format"); }
  const activate=source(pair.activate), observe=source(pair.observe);
  const control="probe_"+uuid();
  let token="pending";
  const receipt=observation("Receipt",()=>token);
  const button=navigation("Test action",receipt,(s,k)=>s==="pending" && !k,()=>{token=uuid();});
  try {
    const value=await runObservedLese({...env,scope:scope(),source:activate,controls:{receipt,[control]:button},
      output:"receipt",action:control,control});
    if (value!==token || token==="pending") throw Error("lese:readback");
  } catch(error) { translate(error,env.check,"driver_activate",activate); }
  token=uuid();
  try {
    const read=await runObservedLese({...env,scope:scope(),source:observe,controls:{receipt},output:"receipt"});
    if (read!==token) throw Error("lese:readback");
  } catch(error) { translate(error,env.check,"driver_observe",observe); }
  return Object.freeze({activate,observe});
}

function translate(error,check,stage,script) {
  check();
  const code=String(error?.message??error);
  if (code==="lese:admission" || code==="lese:readback" || code==="harness:lese_proposal_readback") {
    let problem="readback";
    if (code==="lese:admission") {
      const detail=error.diagnostic;
      if (!detail || detail==="syntax") problem=["syntax",syntaxHint(script)].filter(Boolean).join(":");
      else problem=(detail.startsWith("lse") ? "syntax:" : "admission:")+detail;
    }
    const issue="lese_"+stage+"_"+problem;
    throw Object.assign(Error("harness:"+issue),{rejected:{stage,source:script}});
  }
  if (code.startsWith("harness:")) throw error;
  // A lost carrier is not a compiler error. Do not bill a retry.
  fail("lese_transport");
}

function parseField(text,key) {
  try {
    decode(text,4096);
    return JSON.parse(text);
  } catch { fail("lese_field:"+key); }
}

function edits(previous,fields,methods) {
  const tool=toolFor(previous.tool,methods);
  const changes=[];
  for (const section of ["nodes","members"]) {
    if (!Object.hasOwn(fields,section)) continue;
    const cols=section==="nodes" ? tool.nodes.map(c=>c[0]) : ["node_i","node_j",...tool.members.map(c=>c[0])];
    const rows=parseField(fields[section],section);
    if (!Array.isArray(rows) || rows.length!==previous[section].length) fail("edit_row");
    for (const [i,row] of rows.entries()) {
      if (!Array.isArray(row) || row.length!==cols.length) fail("columns:"+section+":"+i);
      row.forEach((v,j)=>{
        if (v!==previous[section][i][j]) changes.push([section,i,cols[j],v]);
      });
    }
  }
  if (!changes.length) fail("duplicate");
  return changes;
}

// Only convert field shapes. Both modes still pass the same instruction(),
// Workbench import, pool, version, physical readback and selection checks.
export function proposedAction(button,fields,methods,history) {
  const only=(...keys)=>{
    if (Object.keys(fields).some(k=>!keys.includes(k))) fail("lese_extra_field");
  };
  if (button==="ask" || button==="unsupported") {
    only("note");
    return {action:button,note:fields.note};
  }
  if (button==="finish") {
    only("selection","note");
    return {action:"finish",selection:parseField(fields.selection,"selection"),note:fields.note};
  }
  const view=fields.inspect===undefined ? {} : {inspect:fields.inspect.split(",").map(s=>s.trim())};
  const label=fields.label??button;
  if (button==="revise") {
    only("nodes","members","label","base","inspect");
    const base=parseField(fields.base,"base");
    if (!Number.isSafeInteger(base) || base<1 || base>history.length) fail("missing_receipt");
    return {action:"revise",label,base,changes:edits(history[base-1].input,fields,methods),...view};
  }
  only("nodes","members","label","inspect","temperatureFrom");
  if (!methods.includes(button)) fail("unsupported_tool");
  const input={tool:button,nodes:parseField(fields.nodes,"nodes"),members:parseField(fields.members,"members")};
  let transfer;
  if (fields.temperatureFrom!==undefined) {
    const pair=parseField(fields.temperatureFrom,"temperatureFrom");
    if (!Array.isArray(pair) || pair.length!==2) fail("temperature_source");
    transfer={temperatureFrom:{trial:pair[0],referenceC:pair[1]}};
  }
  return {action:"solve",label,input,...view,...transfer};
}

// One disposable draft per call. A VM click seals the draft, never performs
// the write: Workbench must prepare and verify that same input separately.
export async function runProposal(content,methods,history,{invoke,check,signal,finishOnly=false}) {
  const script=source(content), visit=scope();
  const fields=Object.create(null);
  let token="pending", chosen;
  const receipt=observation("Proposal receipt",()=>token);
  const controls={receipt};
  const fieldNames=finishOnly ? ["selection","note"] : ["nodes","members","label","note"];
  if (!finishOnly && methods.includes("solve_truss_3d")) fieldNames.push("inspect");
  if (!finishOnly && history.length) fieldNames.push("base","selection");
  if (!finishOnly && methods.includes("solve_thermal_bar_1d") && history.some(r=>r.input.tool==="solve_heat_bar_1d"))
    fieldNames.push("temperatureFrom");
  for (const key of fieldNames) {
    const editable=()=>!chosen && !Object.hasOwn(fields,key);
    controls[key]={
      read:()=>({role:"text_field",title:key,value:fields[key]??"",enabled:editable(),editable:editable(),clicks:0}),
      setText:(text,ctx)=>ctx.commit(()=>{
        if (!editable()) fail("lese_extra_field");
        fields[key]=text;
      }),
    };
  }
  for (const id of finishOnly ? ["finish","ask"] : [...methods,"ask","unsupported",...(history.length?["revise","finish"]:[])]) {
    controls[id]=navigation(id,receipt,()=>!chosen,()=>{chosen=id;token=uuid();});
  }
  const bridge=registeredVisit(visit,controls,check);
  try {
    const raw=await runNativeLese(invoke,visit,script,bridge.handle,signal);
    check();
    const result=raw?.result;
    if (!chosen || result?.type!=="string" || result.value!==token) fail("lese_proposal_readback");
    const trace=bridge.verify(result.value,"receipt",chosen);
    const writes=trace.filter(([op])=>op==="gui.set_text").map(([,name])=>name);
    if (writes.length!==Object.keys(fields).length || writes.some(name=>!Object.hasOwn(fields,name)))
      fail("lese_proposal_readback");
    return {source:script,button:chosen,fields:writes,raw:proposedAction(chosen,fields,methods,history)};
  } catch(error) { translate(error,check,"proposal",script); }
  finally { bridge.close(); }
}
