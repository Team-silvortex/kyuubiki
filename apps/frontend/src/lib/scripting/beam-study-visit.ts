import { leseBeam, type GuidedLoad } from "../../../../desktop-shared/src/beam-mission.ts";
import type { BeamEditor } from "../workbench/beam-editor";
import type { StudyControls } from "./editor-study-port";
import type { FollowProgress, VerifiedReading } from "./guided-beam-run";
import { pairStudy } from "./lese-study-visit.ts";
import { createLeseBeamAuthor } from "./lese-beam-author.ts";
import { preflightStudyScripts } from "./study-script-preflight";
import { archiveStudyScripts } from "./study-script-archive";

export async function openBeamVisit(controls: StudyControls<FollowProgress,BeamEditor>,
  forceN: GuidedLoad, bind: boolean) {
  const scripts = await preflightStudyScripts(controls, bind);
  const visit = await pairStudy(controls, "beam");
  try {
    const author = createLeseBeamAuthor(controls,visit,forceN);
    return {
      author, recheck: visit.recheck, close: visit.close,
      verifyWorker(worker: string) {
        if (!visit.agents.some(id => worker === "rust-agent-rpc@" + id)) throw Error("beam:pool_changed");
      },
      async archive(head: VerifiedReading, check: () => Promise<void>) {
        visit.check();
        if (scripts) await archiveStudyScripts(controls, scripts, head, leseBeam.programs, check);
        visit.check();
      },
    };
  } catch (error) {
    visit.close();
    throw error;
  }
}
