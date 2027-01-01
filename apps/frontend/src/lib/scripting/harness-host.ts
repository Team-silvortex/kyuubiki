import { harness, poolMethods, availableTools } from "../../../../desktop-shared/src/harness-tools.ts";
import { readThermalLimits } from "../../../../desktop-shared/src/harness-thermal.ts";
import { readSelectionRules } from "../../../../desktop-shared/src/harness-assessment.ts";
import { handoffMode } from "../../../../desktop-shared/src/harness-checkpoint.ts";
import { localStudyScripts, readStudyBundle } from "../api/beam-mission-client";
import { createStudyArchive } from "../workbench/study-archive.ts";
import type { HarnessEditor } from "./harness-editor-session";
import { mountEditorStudy, type EditorStudyView } from "./editor-study-port";
import { driveHarness, type HarnessProgress } from "./harness-run";

function decodeGrant(grant: Record<string, unknown>) {
  const methods = poolMethods(grant.methods);
  if (grant.observePause !== true || grant.bindScripts || methods.length !== availableTools(methods).length) {
    throw Error("harness:unconfirmed");
  }
  const handoff = handoffMode(grant.handoff);
  const resume = handoff && "resume" in handoff;
  if (resume && Object.hasOwn(grant,"selectionRules")) throw Error("harness:selection_rules");
  const rules = resume ? undefined : readSelectionRules(grant.selectionRules);
  return { methods, limits: readThermalLimits(grant.thermal), handoff, rules };
}

export function mountHarness(host: Window, view: EditorStudyView<HarnessProgress, HarnessEditor>) {
  return mountEditorStudy(host, view, {
    ...harness, scriptBindings: true, selectionChecks: true, parse: decodeGrant,
    rejectedGrant: {phase:"pair",rows:[],issue:"grant_unconfirmed"},
    drive: (grant, control, signal) => driveHarness(grant, control, {
      signal, inspect: view.revealInspector,
      archive: () => createStudyArchive(localStudyScripts(signal), id => readStudyBundle(id, signal)),
      openInspection(actions) {
        const open = host.__kyuubikiSpatialLeseVisit;
        if (!open) throw Error("harness:inspection_unavailable");
        return open({ actions, maxSteps: actions.length });
      },
    }),
  });
}
