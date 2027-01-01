import { bookmark, checkpointPrograms, checkedStudyCall, handoffAt, handoffMode, inspectCheckpoint } from "./shared/harness-checkpoint.js";
import { decisionBudget, finishBaseRevision, inspectFinishCheckpoint } from "./shared/harness-finish-checkpoint.js";
import { changedGoal, requirements } from "./shared/harness-assessment.js";
import { harness, objectWith } from "./shared/harness-tools.js";
import { publicModelId } from "./hub-lese-planners.js";
import { studyUsage } from "./hub-study-usage.js";

function requireMatch(ok) { if (!ok) throw Error("harness:checkpoint_invalid"); }

// Each outstanding trial needs a proposal. A new visit also needs its
// drivers, and a final decision must fit inside the original grant.
export function resumeShortfall(minimum,verified,used,needsDrivers=true) {
  const missing=Math.max(0,(minimum??0)-verified);
  const needed=missing+1+Number(needsDrivers);
  const available=harness.maxCalls-used;
  if (needed>available) return needed+":"+available;
}

// Collect only accepted programs, never a connection, chat transcript,
// provider response, previous session handle or unconfirmed draft.
export function harnessHandoff(options,methods,history) {
  const mode=handoffMode(options.handoff);
  const agents=options.pool.members.map(m=>m.id);
  const {model}=options.connection;
  requireMatch(mode && options.authoredLese && publicModelId(model));
  const programs=[],calls=[];
  function resumedDrivers() {
    requireMatch(drivers);
    return [{name:"Study-next-activate.lese",source:drivers.activate},
      {name:"Study-next-observe.lese",source:drivers.observe}];
  }
  let drivers,prior,ref,archive,claimed=false,reserved=false;
  const planner={
    ...options,
    record(entry) { calls.push(entry);options.record(entry); },
    notify(event) {
      if (event.phase==="drivers") drivers=event.drivers;
      if (event.phase==="program") programs.push(event.source);
      options.notify(event);
    },
  };
  return {
    mode,planner,
    async offer() {
      requireMatch(mode.stopAfter===history.length && drivers && !ref);
      const data={goal:options.goal,model,history,usage:studyUsage(calls).modelCalls};
      const files=checkpointPrograms(data,drivers,programs);
      const checked=await inspectCheckpoint(JSON.parse(JSON.stringify(files)),methods,agents);
      ref=checked.ref;
      return files;
    },
    pauseIssue() {
      requireMatch(ref && history.length===handoffAt);
      const gap=resumeShortfall(requirements(options.goal).minTrials,history.length,calls.length);
      if (gap) return "resume_budget:"+gap;
    },
    confirm(raw) {
      const saved=bookmark(raw);
      requireMatch(ref && saved.projectId===ref.projectId && saved.digest===ref.digest);
      return ref;
    },
    async restore(raw,check,review) {
      requireMatch(mode.resume && !prior && !history.length);
      if (mode.finish) {
        requireMatch(review===undefined);
        const {data,goal,digest,change}=await inspectFinishCheckpoint(raw,methods,agents,mode.resume);
        check();
        requireMatch(publicModelId(data.model));
        const decisionRecovery=decisionBudget({...mode.finish,digest,model},mode.finish,digest,data.usage.length);
        const {priorAttempts,ceiling}=decisionRecovery;
        prior={goal:data.goal,model:data.model,usage:data.usage,count:handoffAt,decisionRecovery,...(change && {change})};
        history.push(...data.history);
        archive={verifiedThrough:history.length};
        options.notify({phase:"restored",goal,change,history,model:data.model,calls:priorAttempts,ceiling});
        return {...planner,goal,startingCalls:priorAttempts,decisionRecovery};
      }
      const {data,programs}=await inspectCheckpoint(raw,methods,agents,mode.resume);
      check();
      requireMatch(publicModelId(data.model));
      let goal=data.goal, change;
      if (mode.review) {
        const confirmation=objectWith(review,["change","goal"]);
        if (confirmation.change!==null) {
          change=confirmation.change;
          goal=changedGoal(data.goal,change);
        }
        requireMatch(goal===confirmation.goal);
      } else requireMatch(review===undefined);
      history.push(...data.history);
      prior={goal:data.goal,model:data.model,usage:data.usage,count:history.length,...(change && {change})};
      options.notify({phase:"restored",goal,change,history,model:data.model,calls:data.usage.length});
      archive={verifiedThrough:history.length,lastVerifiedLese:programs.at(-1).source};
      return {...planner,goal,startingCalls:data.usage.length,archive};
    },
    previous() { return prior; },
    reserveDecision() {
      requireMatch(mode.finish && prior?.decisionRecovery && !reserved && history.length===harness.maxSolves);
      return {...prior.decisionRecovery};
    },
    confirmDecision(raw) {
      const {claim,revision,...details}=objectWith(raw,["claim","revision","model","priorAttempts","ceiling","digest"]);
      requireMatch(mode.finish && !reserved && prior?.decisionRecovery && revision===finishBaseRevision+1 &&
        typeof claim==="string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(claim) &&
        Object.entries(prior.decisionRecovery).every(([k,v])=>details[k]===v));
      reserved=true;
    },
    confirmClaim(raw,revision) {
      const receipt=bookmark(raw);
      requireMatch(!claimed && mode.resume && archive?.verifiedThrough===handoffAt &&
        history.length===handoffAt && revision===2 && receipt.projectId===mode.resume.projectId &&
        receipt.digest===mode.resume.digest);
      claimed=true;
    },
    recordedThrough() {
      return claimed || archive?.verifiedThrough>handoffAt ? archive.verifiedThrough : undefined;
    },
    trialPrograms() {
      const n=history.length;
      requireMatch(drivers && archive?.verifiedThrough===n-1 && programs.length===n-handoffAt);
      const files=n===handoffAt+1 ? resumedDrivers() : [];
      return [...files,{name:"Study-trial-"+n+".lese",source:programs.at(-1)}];
    },
    recorded() {
      // Only advance the syntax reference after Workbench has re-read the
      // matching program, result and inspected views from the project.
      requireMatch(archive?.verifiedThrough===history.length-1 && programs.length===history.length-handoffAt);
      archive.verifiedThrough=history.length;
      archive.lastVerifiedLese=programs.at(-1);
    },
    finalPrograms() {
      if (mode.finish) {
        requireMatch(reserved && programs.length===1 && calls.length===1 && calls[0].model===model);
        const {round,ms,status,tokens}=calls[0];
        const call=checkedStudyCall({round,ms,status,...(tokens && {tokens})},mode.finish.ceiling);
        return {programs:[{name:"Study-finish.lese",source:programs[0]}],call};
      }
      requireMatch(archive?.verifiedThrough===history.length && history.length>=handoffAt &&
        programs.length===history.length-handoffAt+1);
      return [...(history.length===handoffAt ? resumedDrivers() : []),
        {name:"Study-finish.lese",source:programs.at(-1)}];
    },
  };
}
