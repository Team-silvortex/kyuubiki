import { sameStudyHead, studyScripts } from "./shared/lese-study-assets.js";

const ensure=ok=>{ if (!ok) throw Error("lese:unconfirmed"); };
export function matchesRejection(observed,feedback) {
  if (observed===null || feedback.issue==="readback")
    return feedback.issue===(observed===null ? "syntax" : "readback") &&
      feedback.member===undefined && feedback.crossing===undefined && feedback.segments===undefined;
  let detail;
  try { detail=JSON.parse(observed); } catch { return false; }
  return detail?.status==="invalid" && typeof detail.issue==="string" && detail.issue===feedback.issue &&
    ["member","crossing","segments"].every(key=>JSON.stringify(detail[key])===JSON.stringify(feedback[key]));
}

export function studyTurns({author,carrier,check,waitVisible,send}) {
  const visits=new Set();
  let program,observed;
  async function run(msg,route,stage,trials,onExecute,afterExecute,validate=matchesRejection) {
    ensure(msg.stage===stage && msg.scope?.window==="workbench" && /^[a-f0-9]{32}$/.test(msg.scope.session) &&
      msg.scope.epoch===route.envelope.target.visit && !visits.has(msg.scope.session));
    visits.add(msg.scope.session);
    if (msg.feedback) {
      ensure(program?.stage===stage && validate(observed,msg.feedback));
    } else ensure(!program);
    await waitVisible();
    program=await author.write(stage,trials,msg.feedback);
    await waitVisible();
    onExecute();
    observed=await carrier.run(msg.scope,program.source,program.control);
    check();
    afterExecute();
    send(observed===null ? {op:"rejected"} : {op:"observed",result:observed});
  }
  function read(msg,stage) {
    ensure(program?.stage===stage && msg.stage===stage && observed && msg.observation===observed);
    return JSON.parse(observed);
  }
  function accept() {
    ensure(program && observed);
    author.accept(program);
    program=undefined;
    observed=undefined;
    send(true);
  }
  return {run,read,accept};
}

export function verifyStudyArchive(msg,archive,programs,stages,binding="model") {
  const files=studyScripts(programs,stages,binding);
  ensure(sameStudyHead(msg,archive) && msg.revision===1 && Array.isArray(msg.scripts) &&
    msg.scripts.length===files.length && new Set(msg.scripts.map(s=>s.guid)).size===files.length);
  files.forEach(({name,bytes,project},i)=>{
    const file=msg.scripts[i];
    ensure(typeof file.guid==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(file.guid) &&
      file.path==="Assets/Scripts/"+name &&
      file.bytes===bytes && file.project===project && Array.isArray(file.model_ids) &&
      (project ? file.model_ids.length===0 : file.model_ids.length===1 && file.model_ids[0]===archive.modelId));
  });
  return {...archive,revision:1,scripts:msg.scripts};
}
