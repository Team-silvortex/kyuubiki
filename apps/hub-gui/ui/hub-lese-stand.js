import { standMission, standButtons, standDesignCard, standBase, checkStandGoal, standSpec, standDemandLabel } from "./shared/stand-mission.js";
import { studyScripts } from "./shared/lese-study-assets.js";
import { lesePrimer } from "./shared/lese-primer.js";
import { studyUsage } from "./hub-study-usage.js";
import { startBoundStudy } from "./hub-lese-bound-study.js";
import { standLedger } from "./hub-lese-stand-ledger.js";

const corrections={
  syntax:"Match the helper definitions and nested bind example exactly.",
  readback:"Return the fresh receipt text after the action. Observe the control named receipt.",
  encoding:"Double encoded. Use the array in a Lese string literal. No escaped quotes, no backslashes.",
  duplicate:"These exact areas were solved before. Try a distinct design.",
  stock:"Use only the listed stock areas, or zero to omit a leg.",
  disconnect:"Three or more legs must still be attached after applying all edits.",
  unchanged:"A socket already has that area. Send only changed entries; use current, not an unsuccessful design.",
  sections:"First design: four integer areas. Later: a list of [socket ID, new area] pairs without duplicate IDs. Even one edit needs an outer list: [[socket,newArea]], NOT [socket,newArea]. Use integers.",
};
const actions={
  inspect:"Inspect only the already running solvers in Installer, without changing anything.",
  read:"Read and return receipt. No clicks or edits.",
  geometry:"Assemble the approved legs and apply the current load.",
  project:"Create the project for the approved 3D stand.",
  save:"Save this 3D truss version.",
  solve:"Solve exactly the saved version.",
};

export function standMessages({stage,brief,feedback,last,trials}) {
  const b=checkStandGoal(brief);
  if (!standMission.programs.includes(stage)) throw Error("stand:stage");
  const design=stage==="design";
  const button=stage==="inspect"?"inspect_services":standButtons[stage];
  const available={receipt:"observe"};
  if (design) available[trials.length?"leg_edits_mm2":"sections_mm2"]="set_text";
  if (button) available[button]="click";
  const {mission,task,...observation}=design ? standDesignCard(b,trials) : {
    mission:"Analyze a 3D instrument stand.",task:actions[stage]+(button?' Click once and read "receipt".':""),
  };
  const messages=[
    {role:"system",content:lesePrimer(Number(design),!!button).join("\n")},
    {role:"user",content:JSON.stringify({mission,current:{stage,task,available},observation})},
  ];
  if (feedback) {
    if (!Object.hasOwn(corrections,feedback.issue)) throw Error("stand:feedback");
    if (last) messages.push({role:"assistant",content:last});
    messages.push({role:"user",content:"This step was not dispatched. "+corrections[feedback.issue]+
      " Return a complete corrected Lese program."});
  }
  return messages;
}

function report(language,goal,records,usage,lese) {
  const brief=checkStandGoal(goal), zh=language.startsWith("zh");
  const {modelCalls,ms,counts}=studyUsage(usage,Object.keys(corrections));
  const {trials,best,designs}=records;
  const rows=trials.flatMap(t=>t.proofs);
  studyScripts(lese.programs,standMission.programs);
  let offset=0;
  for(const p of lese.programs) {
    const calls=modelCalls.slice(offset,p.round);
    if (!calls.length || calls.length!==p.round-offset ||
        !calls.every((c,i)=>c.stage===p.stage && (!!c.repair===(i>0)))) throw Error("stand:calls");
    offset=p.round;
  }
  if (offset!==modelCalls.length || rows.length!==brief.designs*brief.loadsN.length) throw Error("stand:evidence");
  const labels=designs.map(d=>[
    "#"+d.index+" · "+d.areas.join(" / ")+" mm²",
    [d.volumeCm3.toFixed(2)+" cm³",d.maxMm.toFixed(6)+" mm",d.peakMPa.toFixed(4)+" MPa",
      standDemandLabel(brief,d.cases,zh),d.passes?(zh?"达标":"Pass"):(zh?"未达标":"Fail")].join(" · "),
  ]);
  const caption=best ? (zh?"模拟达标方案中体积最小：":"Least volume among tested passing designs: ")+"#"+best :
    zh?"未找到达标设计":"No design passed";
  const bases=trials.map((_,i)=>standBase(brief,trials.slice(0,i)));
  return JSON.stringify({
    format:standMission.protocol,sample:"instrument-stand",goal,jobGroup:rows[0].projectId,
    progress:{phase:"done",jobs:rows.length},brief,bases,designs,best,rows,lese,modelCalls,
    readout:{
      language,title:zh?"三维支架 · 多载荷比较":"3D stand · load envelope",caption,
      details:zh?"各工况与任务":"Load cases and jobs",
      spec:standSpec(brief)+" · "+(zh?"可选截面":"Stock")+" "+brief.stockMm2.join(" / ")+" mm²",
      caution:zh?"线弹性铰接杆系，不含屈曲、接头或制造偏差。不能直接用于制造。":
        "Linear pin-jointed truss. Buckling, connection details and tolerances excluded. Not for fabrication.",
      facts:[...labels,...rows.map((r,i)=>["#"+(1+Math.floor(i/brief.loadsN.length))+" · ["+
        brief.loadsN[i%brief.loadsN.length].join(", ")+"] N",r.maxMm.toFixed(6)+" mm · "+r.peakMPa.toFixed(4)+" MPa · "+r.workerId+" / "+r.jobId])],
      notes:[caption,"Lese "+lese.version+" · "+lese.model+" × "+modelCalls.length+" · "+ms+" ms"+
        (counts?" · ↑ "+counts.input+" ↓ "+counts.output+" tokens":"")],
    },
  },null,2);
}

const profile={kind:"stand",mission:standMission,binding:"model",checkGoal:checkStandGoal,
  ledger:standLedger,messages:standMessages,report};
export const startLeseStand=options=>startBoundStudy(profile,options);
