import { checkAxialProof } from "./shared/truss-study.js";
import { checkLegs, instrumentStand, standBase, standStages, standReading, standSummary, standDecision } from "./shared/stand-mission.js";
import { matchesRejection } from "./hub-lese-turn.js";

const ensure=ok=>{if (!ok) throw Error("stand:missing_evidence");};
export function checkStandGoal(goal) {
  ensure(goal==="minimum_volume");
  return instrumentStand();
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const writes=step=>["project","save","solve"].includes(step);

// Rejected model text is never reflected into another prompt. Only a
// narrowly classified, pre-dispatch issue crosses the window boundary.
export function standLedger(goal,progress) {
  const b=checkStandGoal(goal), sequence=standStages(b);
  const seen=new Set(), proofs=[], trials=[];
  let index=0, phase="before", checked=false, proposal, trial;
  const step=()=>sequence[index];
  const stage=()=>phase==="action"?step():"read";
  const canRun=()=>!!step() && (phase!=="after" || !writes(step()) || checked);
  const facts=()=>stage()==="design"?structuredClone(trials):[];
  function reject(observed,feedback) {
    if (Object.keys(feedback).length!==1) return false;
    if (["syntax","readback"].includes(feedback.issue)) return matchesRejection(observed,feedback);
    if (phase!=="action" || step()!=="design" || !observed) return false;
    const raw=JSON.parse(observed);
    return raw?.stage==="design" && raw.base===standBase(b,trials) && raw.phase==="rejected" && raw.reason===feedback.issue &&
      ["encoding","duplicate","stock","disconnect","unchanged","sections"].includes(feedback.issue);
  }
  function accept(observed,row,agents) {
    const action=step();
    ensure(canRun() && observed?.stage===action && typeof observed.nonce==="string" &&
      uuid.test(observed.nonce) && !seen.has(observed.nonce));
    const expected=phase==="before"?"ready":phase==="action"?"prepared":"confirmed";
    ensure(observed.phase===expected && !Object.hasOwn(observed,"issue"));
    ensure(observed.base===(action==="design"?standBase(b,trials):undefined));
    if (action!=="design" || phase==="before") ensure(observed.areas===undefined);
    if (phase==="after" && action==="solve") {
      ensure(trial && row && agents.some(agent=>row.workerId==="rust-agent-rpc@"+agent));
      const valid=checkAxialProof(row,trial.areas.filter(Boolean).length,proofs);
      ensure(same(observed.reading,standReading(valid,trial.proofs.length)));
      const next={areas:trial.areas,proofs:[...trial.proofs,structuredClone(valid)]};
      ensure(next.proofs.length<=b.loadsN.length);
      if (next.proofs.length===b.loadsN.length) {
        standSummary(b,next);
        trials.push(next);
        trial=undefined;
      } else trial=next;
      proofs.push(structuredClone(valid));
    } else ensure(row===undefined && observed.reading===undefined);

    if (action==="design" && phase!=="before") {
      if (phase==="action") {
        ensure(Array.isArray(observed.areas) && !trial && !proposal);
        const parsed=checkLegs(JSON.stringify(observed.areas),b,trials);
        ensure(parsed.areas);
        proposal=parsed.areas;
      } else {
        ensure(proposal && same(proposal,observed.areas));
        trial={areas:proposal,proofs:[]};
        proposal=undefined;
      }
    }
    seen.add(observed.nonce);
    if (phase==="before") phase="action";
    else if (phase==="action") {
      phase="after";
      checked=false;
      progress({step:index,name:action,jobs:proofs.length,confirmed:false});
    } else {
      progress({step:index,name:action,jobs:proofs.length,confirmed:true});
      index++;
      phase="before";
    }
  }
  const complete=()=>index===sequence.length && trials.length===b.designs && proofs.length===b.designs*b.loadsN.length;
  return {
    stage,canRun,accept,reject,complete,facts,
    recheck(){ensure(phase==="after" && writes(step()));checked=true;},
    head:()=>proofs.length?{...proofs.at(-1)}:undefined,count:()=>proofs.length,
    records(){
      ensure(complete());
      return {trials:structuredClone(trials),...standDecision(b,trials)};
    },
  };
}
