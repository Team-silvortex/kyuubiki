import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "../api/auth-context";
import { resolveWorkbenchApiUrl } from "../api/backend-target";
import { guidedReads } from "../api/beam-mission-client";
import { listenForStudyTakeover } from "./editor-study-port";
import type { ProjectionHost, ProjectionWorkspace } from "./leselang-projection";
import { fieldStudy, type FieldScope } from "./leselang-field-study.ts";

// A script cannot issue itself a grant. The caller keeps the visit and
// passes only the controls of a single approved step to the native worker.
export function createLocalFieldVisit(host:ProjectionHost, editor:()=>ProjectionWorkspace, grant:FieldScope) {
  return localStudyVisit("field",(reads,valid)=>fieldStudy(host,editor,reads,valid,grant));
}

export function localStudyVisit<T extends {close():void}>(kind:"field"|"stand",
  create:(reads:ReturnType<typeof guidedReads>,valid:()=>boolean)=>T) {
  const controller=new AbortController();
  const {signal}=controller;
  const {location}=window;
  const own=captureWorkbenchApiAuthority("/api/v1/projects","/api/v1/models","/api/v1/model-versions","/api/v1/fem","/api/v1/jobs");
  const valid=()=>!signal.aborted && own() && readFrontendRuntimeModeFromWindow()==="orchestrated_gui" &&
    resolveWorkbenchApiUrl("/api/v1/projects")==="/api/v1/projects";
  const query=new URLSearchParams(location.search);
  const dedicated=query.get("study")==="stand-script";
  if (location.protocol!=="http:" || location.hostname!=="127.0.0.1" || dedicated!==(kind==="stand") ||
      query.get("newProject")!=="blank" || !valid())
    throw Error(kind+":local_blank_required");
  const session=create(guidedReads(signal),valid);
  function close() {
    session.close();
    controller.abort();
  }
  listenForStudyTakeover(window,signal,close);
  window.addEventListener("pagehide",close,{signal});
  const expiry=window.setTimeout(close,10*60_000);
  signal.addEventListener("abort",()=>window.clearTimeout(expiry),{once:true});
  return {...session,close};
}
