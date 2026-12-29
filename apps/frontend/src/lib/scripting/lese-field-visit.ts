import { captureLocalStudyAuthority, guidedReads } from "../api/beam-mission-client";
import { createStudyHostControl, listenForStudyTakeover } from "./editor-study-host.ts";
import type { ProjectionHost, ProjectionWorkspace } from "./leselang-projection";
import { fieldStudy, type FieldScope } from "./leselang-field-study.ts";

// A script cannot issue itself a grant. The caller keeps the visit and
// passes only the controls of a single approved step to the native worker.
export function createLocalFieldVisit(host:ProjectionHost, editor:()=>ProjectionWorkspace, grant:FieldScope) {
  return localStudyVisit("field",(reads,valid)=>fieldStudy(host,editor,reads,valid,grant));
}

export function localStudyVisit<T extends {close():void}>(kind:"field"|"stand",
  create:(reads:ReturnType<typeof guidedReads>,valid:()=>boolean)=>T) {
  const host = window;
  const { location, __kyuubikiGui: gui } = host;
  const error = kind + ":local_blank_required";
  const query=new URLSearchParams(location.search);
  const dedicated=query.get("study")==="stand-script";
  if (location.protocol!=="http:" || location.hostname!=="127.0.0.1" || dedicated!==(kind==="stand") ||
      query.get("newProject")!=="blank" || gui?.surface !== "workbench") throw Error(error);
  const { control } = createStudyHostControl(host, error);
  const { signal } = control;
  const owns = captureLocalStudyAuthority();
  const start = Date.now(), lifetime = 10 * 60_000;
  // A suspended WebView may deliver its timeout late. Check the original
  // deadline and attachment on every step, independent of timer delivery.
  control.start(() => {
    const elapsed = Date.now() - start;
    return elapsed >= 0 && elapsed < lifetime && host.__kyuubikiGui === gui && owns();
  });
  let session: T;
  try { session = create(guidedReads(signal), control.valid); }
  catch (error) { control.release("failed"); throw error; }
  function close() {
    if (control.release("detached")) session.close();
  }
  listenForStudyTakeover(host,signal,close);
  host.addEventListener("pagehide",close,{signal});
  const expiry=host.setTimeout(close, lifetime);
  signal.addEventListener("abort",()=>host.clearTimeout(expiry),{once:true});
  return {...session,close};
}
