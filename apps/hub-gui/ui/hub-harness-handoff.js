import { bookmark, checkpointPrograms, handoffAt, handoffMode, inspectCheckpoint } from "./shared/harness-checkpoint.js";
import { publicModelId } from "./hub-lese-planners.js";
import { studyUsage } from "./hub-study-usage.js";

function requireMatch(ok) { if (!ok) throw Error("harness:checkpoint_invalid"); }

// Collect only accepted programs, never a connection, chat transcript,
// provider response, previous session handle or unconfirmed draft.
export function harnessHandoff(options,methods,history) {
  const mode=handoffMode(options.handoff);
  const agents=options.pool.members.map(m=>m.id);
  const {model}=options.connection;
  requireMatch(mode && options.authoredLese && publicModelId(model));
  const programs=[],calls=[];
  let drivers,prior,ref,archive;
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
    confirm(raw) {
      const saved=bookmark(raw);
      requireMatch(ref && saved.projectId===ref.projectId && saved.digest===ref.digest);
      return ref;
    },
    async restore(raw,check) {
      requireMatch(mode.resume && !prior && !history.length);
      const {data,programs}=await inspectCheckpoint(raw,methods,agents,mode.resume);
      check();
      requireMatch(publicModelId(data.model));
      history.push(...data.history);
      prior={goal:data.goal,model:data.model,usage:data.usage,count:history.length};
      options.notify({phase:"restored",goal:data.goal,history,model:data.model,calls:data.usage.length});
      archive={verifiedThrough:history.length,lastVerifiedLese:programs.at(-1).source};
      return {...planner,goal:data.goal,startingCalls:data.usage.length,archive};
    },
    previous() { return prior; },
    recordedThrough() {
      return archive?.verifiedThrough>handoffAt ? archive.verifiedThrough : undefined;
    },
    trialPrograms() {
      const n=history.length;
      requireMatch(drivers && archive?.verifiedThrough===n-1 && programs.length===n-handoffAt);
      const files=n===handoffAt+1 ? [
        {name:"Study-next-activate.lese",source:drivers.activate},
        {name:"Study-next-observe.lese",source:drivers.observe},
      ] : [];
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
      requireMatch(archive?.verifiedThrough===history.length && history.length>handoffAt &&
        programs.length===history.length-handoffAt+1);
      return [{name:"Study-finish.lese",source:programs.at(-1)}];
    },
  };
}
