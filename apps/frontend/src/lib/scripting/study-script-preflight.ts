import { localStudyScripts } from "../api/beam-mission-client";
import type { StudyControls } from "./editor-study-port";

type Controls = Pick<StudyControls<unknown, unknown>, "requireActive" | "beforeDispatch" | "send">;

// Fail before Installer or the provider is contacted if binding the accepted
// scripts to the checked project head isn't supported by this runtime.
export async function preflightStudyScripts(controls: Controls, requested: boolean, multiModel=false) {
  if (!requested) return;
  const scripts = localStudyScripts();
  try {
    await controls.beforeDispatch(() => scripts.checkImport(multiModel ? {requireHeads:true} : {requireHead:true}));
    return scripts;
  } catch {
    controls.requireActive();
    controls.send({ type: "scriptsUnavailable" });
    throw Error("study:scripts_unavailable");
  }
}
