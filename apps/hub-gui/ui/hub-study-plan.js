import { studyRoute } from "./hub-study-routes.js";
import { harness } from "./shared/harness-channel.js";
import { beamMission, leseBeam, validRounds } from "./shared/beam-mission.js";
import { fieldMission, fieldPlan } from "./shared/field-mission.js";
import { checkStandGoal, standMission } from "./shared/stand-mission.js";
import { checkLeseTrussBrief, checkTrussBrief, trussLeseStudy } from "./shared/truss-study.js";

// A preview is data, never an executable. The controller resolves the
// approved route against its own closed set of host implementations.
const budgets = {
  harness({goal}) {
    if (typeof goal !== "string" || !goal.trim() || goal.length > 1000) throw Error("study:goal");
    return [harness.maxCalls, harness.maxSolves];
  },
  stand({goal}) {
    const b = checkStandGoal(goal);
    return [standMission.modelLimit, b.designs * b.loadsN.length];
  },
  field: ({goal}) => [fieldMission.modelLimit, fieldPlan(goal).maxJobs],
  beam: () => [leseBeam.modelLimit, 2],
  rack({brief}) {
    const b = checkLeseTrussBrief(brief);
    return [trussLeseStudy.modelLimit(b.calls), b.calls * b.forcesN.length];
  },
  truss({brief}) {
    const b = checkTrussBrief(brief);
    return [b.calls, b.calls * b.forcesN.length];
  },
  follow: () => [1, 2],
  batch({rounds}) {
    if (!validRounds(rounds)) throw Error("study:rounds");
    return [rounds, rounds * beamMission.jobsPerRound];
  },
};

export function studyPlan(mode, input = {}) {
  const route = studyRoute(mode);
  const [calls, jobs] = budgets[route.procedure](input);
  return Object.freeze({route, calls, jobs, allowStart: !route.lese && input.boot === true});
}
