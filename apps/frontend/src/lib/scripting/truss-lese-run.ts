import { trussLeseStudy, type TrussBrief, type TrussFeedback } from "../../../../desktop-shared/src/truss-study.ts";
import { createTrussAuthoring } from "./leselang-truss-authoring";
import { pairStudy, runEditorScript } from "./lese-study-visit";
import { createTrussSeries, type TrussProgress, type TrussEditor } from "./truss-study-run";
import type { StudyControls } from "./editor-study-port";
import { rackProgramStages } from "../../../../desktop-shared/src/lese-study-assets.ts";
import { preflightStudyScripts } from "./study-script-preflight";
import { archiveStudyScripts } from "./study-script-archive";

export async function driveTrussLese(brief:TrussBrief,r:StudyControls<TrussProgress,TrussEditor>,bind=false) {
  let pendingPoolCheck = false;
  const series = createTrussSeries(brief,{
    ...r,
    async beforeDispatch(check) {
      await r.beforeDispatch(async () => {
        pairing.check();
        if (pendingPoolCheck) await pairing.recheck();
        await check?.();
        pairing.check();
      });
      pendingPoolCheck = false;
    },
    verifyWorker(worker) {
      if (!pairing.agents.some(id=>worker==="rust-agent-rpc@"+id)) throw Error("truss:pool_changed");
    },
    show(progress) {
      if (progress.step==="save" && progress.phase==="confirmed") pendingPoolCheck = true;
      r.show(progress);
    },
  });
  const scripts=await preflightStudyScripts(r,bind);
  const pairing = await pairStudy(r);
  const session = createTrussAuthoring(brief,series,pairing.check);
  let feedback:TrussFeedback | undefined;
  try {
    for (let i=0; i<trussLeseStudy.modelLimit(brief.calls)+brief.calls-1; i++) {
      const stage = session.next;
      if (!stage || stage==="done") throw Error("lese:stage");
      series.planning({stage,rejection:feedback});
      const card=session.controls(stage==="build" ? "chains_mm2" : "members");
      const result = await runEditorScript(r,pairing,stage,card,feedback);
      if (result.issue) {
        feedback = {issue:result.issue,crossing:result.crossing,member:result.member,segments:result.segments};
        continue;
      }
      feedback = undefined;
      if (!result.value) throw Error("lese:no_receipt");
      const intent = session.preview(result.value);
      const accepted = await r.decide({type:"authorize",stage,observation:result.value,intent});
      await r.beforeDispatch();
      pairing.check();
      if (accepted!==true) throw Error("lese:not_accepted");
      if (stage==="read" || stage==="select") series.planning({stage});
      // This is the only transition that can write. Never catch and retry it.
      pendingPoolCheck = stage==="build" || stage==="revise";
      await session.confirm(result.value);
      if (stage==="select") {
        const report=session.result();
        pairing.check();
        if (scripts) {
          const head=report.designs.at(-1)?.results.at(-1);
          if (!head) throw Error("study:no_head");
          await archiveStudyScripts(r,scripts,head,rackProgramStages(brief.calls),series.checkHead);
        }
        pairing.check();
        return;
      }
    }
    throw Error("lese:budget");
  } finally {
    session.close();
    pairing.close();
  }
}
