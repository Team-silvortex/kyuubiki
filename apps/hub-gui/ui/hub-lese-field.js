import { fieldMission, fieldPlan } from "./shared/field-mission.js";
import { fieldAuthorMessages } from "./hub-lese-field-card.js";
import { fieldLedger, fieldReport } from "./hub-lese-field-ledger.js";
import { startBoundStudy } from "./hub-lese-bound-study.js";

const profile={
  kind:"field",mission:fieldMission,binding:"project",
  checkGoal:fieldPlan,ledger:fieldLedger,messages:fieldAuthorMessages,report:fieldReport,
};
export const startLeseField=options=>startBoundStudy(profile,options);
