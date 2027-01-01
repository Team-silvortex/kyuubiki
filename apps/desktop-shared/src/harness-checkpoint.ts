import { harness, objectWith } from "./harness-tools.ts";
import { readTrial, checkedOutcome, shortText, type RecordOfTrial } from "./harness-decision.ts";
import { thermalLimits } from "./harness-thermal.ts";

// A bookmark identifies the archive, never grants permission to open a study.
// Keep transferable data separate from transport, native sessions and prompts.
export const handoffAt = 3;
export type Bookmark = {projectId:string; digest:string};
export type FinishBudget = {priorAttempts:number; ceiling:number};
export type Handoff = {stopAfter:typeof handoffAt} |
  {resume:Bookmark; review?:true; finish?:never} | {resume:Bookmark; finish:FinishBudget; review?:never};
export type Program = {name:string; source:string};
type Usage = {round:number; ms:number; status:number; tokens?:{input:number; output:number}};
export type Checkpoint = {goal:string; model:string; history:RecordOfTrial[]; usage:Usage[]};
const schema="kyuubiki.harness-checkpoint/v1";
const entry="fn main() = ";
const encoder=new TextEncoder();

function check(ok:unknown):asserts ok {
  if (!ok) throw Error("harness:checkpoint_invalid");
}

export function bookmark(value:unknown):Bookmark {
  const {projectId,digest}=objectWith(value,["projectId","digest"]);
  check(typeof projectId==="string" && /^[\w-]{1,128}$/.test(projectId) &&
    typeof digest==="string" && /^[0-9a-f]{64}$/.test(digest));
  return {projectId,digest};
}

// A transport-neutral locator, not a launch URL. Do not infer a project from
// a partial digest or accept extra fields such as a model, approval or target.
export function bookmarkText(value: Bookmark): string {
  const { projectId, digest } = bookmark(value);
  return projectId + "#" + digest;
}

export function readBookmarkText(value: string): Bookmark {
  check(typeof value === "string" && value.length <= 256);
  const parts = value.trim().split("#");
  check(parts.length === 2);
  return bookmark({ projectId: parts[0], digest: parts[1] });
}

export function handoffMode(raw:unknown):Handoff|undefined {
  if (raw===undefined) return;
  if (raw && Object.hasOwn(raw,"resume")) {
    if (Object.hasOwn(raw,"finish")) {
      const {resume,finish}=objectWith(raw,["resume","finish"]);
      const {priorAttempts,ceiling}=objectWith(finish,["priorAttempts","ceiling"]);
      // A separately approved, single decision. Never increase the ordinary planner's cap.
      check(typeof priorAttempts==="number" && Number.isSafeInteger(priorAttempts) &&
        priorAttempts>=harness.maxSolves+2 && priorAttempts<=11 && ceiling===priorAttempts+1);
      return {resume:bookmark(resume),finish:{priorAttempts,ceiling}};
    }
    const review=Object.hasOwn(raw,"review");
    const mode=objectWith(raw,review?["resume","review"]:["resume"]);
    if (review) check(mode.review===true);
    return {resume:bookmark(mode.resume),...(review?{review:true as const}:{})};
  }
  check(objectWith(raw,["stopAfter"]).stopAfter===handoffAt);
  return {stopAfter:handoffAt};
}

export function checkedStudyCall(raw:unknown,round:number):Usage {
  const withTokens=raw!=null && Object.hasOwn(raw,"tokens");
  const fields=objectWith(raw,["round","ms","status",...(withTokens?["tokens"]:[])]);
  function integer(value:unknown):value is number {
    return typeof value==="number" && Number.isSafeInteger(value) && value>=0;
  }
  const {ms,status}=fields;
  check(fields.round===round && integer(round) && round>0 && integer(ms) && integer(status) && status>=200 && status<300);
  if (!withTokens) return {round,ms,status};
  const {input,output}=objectWith(fields.tokens,["input","output"]);
  check(integer(input) && integer(output));
  return {round,ms,status,tokens:{input,output}};
}

function readCheckpoint(raw:unknown,methods:string[],agents:string[]):Checkpoint {
  const p=objectWith(raw,["schema","goal","model","history","usage"]);
  const goal=shortText(p.goal,1000), model=shortText(p.model,128);
  // The first visit can repair its drivers and each trial once. A second
  // visit can finish from existing readings with just drivers + a decision.
  check(p.schema===schema && Array.isArray(p.history) && p.history.length===handoffAt &&
    Array.isArray(p.usage) && p.usage.length>=handoffAt+1 && p.usage.length<=Math.min(2*(handoffAt+1),harness.maxCalls-2));
  const history:RecordOfTrial[]=[];
  for (const item of p.history) {
    const {trial,jobId,versionId,modelId,projectId,workerId,metrics,readings,inspected,...recipe}=item;
    const input=readTrial(recipe,methods,history,thermalLimits(goal));
    const row=checkedOutcome({trial,jobId,versionId,modelId,projectId,workerId,metrics,readings},input,history,agents);
    check(JSON.stringify(input.inspect)===JSON.stringify(inspected));
    if (input.inspect) row.inspected=input.inspect.slice();
    history.push(row);
  }
  return {goal,model,history,usage:p.usage.map((entry,i)=>checkedStudyCall(entry,i+1))};
}

// A literal-only Lese program is portable in the existing project format.
// Never execute archived code to discover or restore a checkpoint.
export function dataProgram(name:string,value:object):Program {
  return {name,source:entry+JSON.stringify(JSON.stringify(value))};
}

export function checkpointPrograms(data:Checkpoint,drivers:{activate:string; observe:string},trials:string[]) {
  check(trials.length===handoffAt);
  return [
    dataProgram("Study-checkpoint.lese",{schema,...data}),
    {name:"Study-activate.lese",source:drivers.activate},
    {name:"Study-observe.lese",source:drivers.observe},
    ...trials.map((source,i)=>({name:"Study-trial-"+(i+1)+".lese",source})),
  ];
}

export async function inspectCheckpoint(raw:unknown,methods:string[],agents:string[],expected?:Bookmark) {
  try {
    check(Array.isArray(raw) && raw.length===handoffAt+3);
    const programs=raw.map((item,i):Program=>{
      const {name,source}=objectWith(item,["name","source"]);
      check(typeof name==="string" && typeof source==="string" && source.trim() &&
        encoder.encode(source).length<=(i===0?65536:8192));
      return {name,source};
    });
    const bytes=encoder.encode(JSON.stringify(programs));
    const hash=await crypto.subtle.digest("SHA-256",bytes);
    const digest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
    if (expected) check(digest===expected.digest);
    const literal=programs[0].source;
    check(literal.startsWith(entry));
    const json=JSON.parse(literal.slice(entry.length));
    check(typeof json==="string" && entry+JSON.stringify(json)===literal);
    const data=readCheckpoint(JSON.parse(json),methods,agents);
    const names=checkpointPrograms(data,{activate:"",observe:""},data.history.map(()=>""));
    check(programs.every((s,i)=>s.name===names[i].name));
    const projectId=data.history[0].projectId;
    if (expected) check(projectId===expected.projectId);
    return {programs,data,ref:{projectId,digest}};
  } catch {
    throw Error("harness:checkpoint_invalid");
  }
}
