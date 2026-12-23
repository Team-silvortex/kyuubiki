import { fieldEvidence, fieldMission, fieldPlan, fieldValue, verifyFieldRow } from "./shared/field-mission.js";
import { studyScripts } from "./shared/lese-study-assets.js";
import { studyUsage } from "./hub-study-usage.js";
import { matchesRejection } from "./hub-lese-turn.js";

const ensure=value=>{ if (!value) throw Error("field:missing_evidence"); };
const corrections=["syntax","readback","boundary_mismatch","hold_mismatch"];

export function fieldLedger(goal,progress) {
  const plan=fieldPlan(goal);
  const seen=new Set(), rows=[];
  let index=0, phase="before", card, checked=false;
  const step=()=>plan.stages[index];
  const stage=()=>phase==="action" ? step() : "read";
  const write=()=>["project","save","solve"].includes(step());
  const canRun=()=>!!step() && (phase!=="after" || !write() || checked);
  const facts=()=>stage()==="read" ? [] : [card, rows.at(-1)?.reading];

  function reject(observed,feedback) {
    if (Object.keys(feedback).length!==1 || !corrections.includes(feedback.issue)) return false;
    if (feedback.issue==="syntax" || feedback.issue==="readback") return matchesRejection(observed,feedback);
    if (phase!=="action" || !observed) return false;
    const proof=JSON.parse(observed);
    return feedback.issue==="boundary_mismatch" ?
      step()==="entry" && proof?.phase==="boundary_mismatch" && proof.selected!==plan.shape :
      step()==="heat_transfer" && proof?.phase==="hold_requested" && card.boundary?.free>0;
  }
  function accept(observed,row,agents) {
    ensure(canRun() && !seen.has(observed?.nonce));
    const data=fieldEvidence(plan,index,phase,observed);
    if (phase==="after" && step()==="solve") {
      rows.push(verifyFieldRow(row,plan,rows,agents,observed.reading));
    } else ensure(row===undefined);
    seen.add(observed.nonce);
    if (phase==="before") {
      card=data;
      phase="action";
    } else if (phase==="action") {
      phase="after";
      checked=false;
      progress({step:index,name:step(),jobs:rows.length,confirmed:false});
    } else {
      progress({step:index,name:step(),jobs:rows.length,confirmed:true});
      index++;
      phase="before";
    }
  }
  return {
    stage, facts, accept, reject,
    // Pausing while the route is being read forces another read, not another write.
    recheck() { ensure(phase==="after" && write()); checked=true; },
    canRun,
    complete:()=>index===plan.stages.length && rows.length===plan.maxJobs,
    head:()=>rows.at(-1),
    count:()=>rows.length, rows:()=>rows.slice(), records:()=>rows.slice(),
  };
}

export function fieldReport(language,goal,rows,usage,lese) {
  const plan=fieldPlan(goal);
  const held=plan.maxJobs===2;
  const zh=language.startsWith("zh");
  const {modelCalls,ms,counts}=studyUsage(usage,corrections);
  studyScripts(lese.programs,fieldMission.programs,"project");
  let offset=0;
  for (const program of lese.programs) {
    const calls=modelCalls.slice(offset,program.round);
    ensure(calls.length===program.round-offset && calls.every(c=>c.stage===program.stage));
    offset=program.round;
  }
  ensure(offset===modelCalls.length && rows.length===plan.maxJobs);
  rows.forEach((row,i)=>verifyFieldRow(row,plan,rows.slice(0,i),lese.agents,row.reading));
  const decision=held ? (zh ? "所有温度均已指定，保留热场，未提交热弹性求解。" :
    "All temperatures prescribed. Retained heat result; no thermoelastic job.") :
    (zh ? "一个节点的温度自由，继续核对热弹性响应。" : "One free temperature. Checked the thermoelastic response.");
  return JSON.stringify({
    format:fieldMission.protocol,sample:"single-cell-transfer",goal,jobGroup:rows[0].projectId,
    progress:{phase:"done",jobs:rows.length},rows,held,lese,modelCalls,
    readout:{
      language,title:zh?"场传递验证":"Field transfer check",
      caption:decision,details:zh?"任务回执":"Job receipts",
      spec:plan.shape+" · "+(held?"E → T":"E → T → σ")+" · mean |E| × 50",
      caution:zh ? "单元合成算例，非焦耳热计算，不可用于制造决策。" :
        "Synthetic single-cell transfer, not Joule heating. Not for manufacturing decisions.",
      facts:rows.flatMap((row,i)=>[
        ["#"+(i+1)+" · "+row.kind,fieldValue(row.reading)],[row.workerId,row.jobId],
      ]),
      notes:[decision,"Lese "+lese.version+" · "+lese.model+" × "+modelCalls.length+" · "+ms+" ms"+
        (counts?" · ↑ "+counts.input+" ↓ "+counts.output+" tokens":"")],
    },
  },null,2);
}
