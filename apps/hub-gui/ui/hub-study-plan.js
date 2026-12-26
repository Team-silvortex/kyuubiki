import { studyRoute } from "./hub-study-routes.js";
import { harness } from "./shared/harness-channel.js";
import { beamMission, leseBeam, validRounds } from "./shared/beam-mission.js";
import { fieldMission, fieldPlan } from "./shared/field-mission.js";
import { checkStandGoal, standMission } from "./shared/stand-mission.js";
import { checkLeseTrussBrief, checkTrussBrief, trussLeseStudy } from "./shared/truss-study.js";

// Only these bundled implementations can run. Looking up a plan for a
// preview neither loads the runner nor opens a window or starts services.
const programs = {
  harness: {
    budget({goal}) {
      if (typeof goal!=="string" || !goal.trim() || goal.length>1000) throw Error("study:goal");
      return [harness.maxCalls,harness.maxSolves];
    },
    load: async () => (await import("./hub-harness.js")).runHarness,
  },
  stand: {
    budget({ goal }) {
      const b = checkStandGoal(goal);
      return [standMission.modelLimit, b.designs * b.loadsN.length];
    },
    load: async () => (await import("./hub-lese-stand.js")).startLeseStand,
  },
  field: {
    budget: ({ goal }) => [fieldMission.modelLimit, fieldPlan(goal).maxJobs],
    load: async () => (await import("./hub-lese-field.js")).startLeseField,
  },
  beam: {
    budget: () => [leseBeam.modelLimit, 2],
    load: async () => (await import("./hub-lese-beam.js")).startLeseBeam,
  },
  rack: {
    budget({ brief }) {
      const b = checkLeseTrussBrief(brief);
      return [trussLeseStudy.modelLimit(b.calls), b.calls * b.forcesN.length];
    },
    load: async () => (await import("./hub-lese-session.js")).startLeseStudy,
  },
  truss: {
    budget({ brief }) {
      const b = checkTrussBrief(brief);
      return [b.calls, b.calls * b.forcesN.length];
    },
    load: async () => (await import("./hub-truss-session.js")).startTrussSession,
  },
  follow: {
    budget: () => [1, 2],
    load: async () => (await import("./hub-guided-beam.js")).startGuidedSession,
  },
  batch: {
    budget({ rounds }) {
      if (!validRounds(rounds)) throw Error("study:rounds");
      return [rounds, rounds * beamMission.jobsPerRound];
    },
    load: async () => (await import("./hub-research-session.js")).startResearchSession,
  },
};

// Only scalar limits and a host binding survive. No prompt, credentials,
// authority, mutable brief or DOM references are retained by the plan.
export function studyPlan(mode, input = {}) {
  const route = studyRoute(mode);
  const program = programs[route.procedure];
  const [calls, jobs] = program.budget(input);
  return Object.freeze({
    route, calls, jobs, load: program.load,
    allowStart: !route.lese && input.boot === true,
  });
}
