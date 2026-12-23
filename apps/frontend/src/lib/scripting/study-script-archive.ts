import { sameStudyHead, studyScripts, type StudyHead } from "../../../../desktop-shared/src/lese-study-assets.ts";
import { emptyProjectLese, leseInventory, newLeseGuid, parseProjectLese } from "../projects/project-lese.ts";
import type { ProjectScriptService } from "../workbench/project-script-service.ts";
import type { StudyControls } from "./editor-study-port";

type Control = Pick<StudyControls<unknown,unknown>,"snapshot"|"valid"|"beforeDispatch"|"pending"|"decide"|"send"> &
  {host: Pick<StudyControls<unknown,unknown>["host"],"invoke">};

// Only the host has a write capability. A program cannot choose its destination,
// name or binding, replace project scripts, or run when the project is reopened.
export async function archiveStudyScripts(
  control: Control, service: ProjectScriptService, head: StudyHead, stages: readonly string[],
  checkHead: () => Promise<void>,
  sources?: readonly StudyHead[],
) {
  const {projectId,modelId,versionId} = head;
  if (sources && (sources.length < 2 || sources.length > 8 || !sameStudyHead(sources.at(-1),head) ||
      !sources.every(s=>s?.projectId===projectId && sameStudyHead(s,s)) ||
      new Set(sources.map(s=>s.modelId)).size!==sources.length ||
      new Set(sources.map(s=>s.versionId)).size!==sources.length))
    throw Error("study:archive_target");
  const modelIds=sources?.map(s=>s.modelId) ?? [modelId];
  const expected=sources?.map(s=>({model_id:s.modelId,version_id:s.versionId})) ??
    {model_id:modelId,version_id:versionId};
  const scope = {projectId,modelId,versionId};
  const current = () => {
    if (!control.valid()) return false;
    const state=control.snapshot();
    return state.selectedProjectId===projectId && state.selectedModelId===modelId &&
      state.selectedVersionId===versionId;
  };
  const guard = () => { if (!current()) throw Error("study:authority"); };
  guard();
  const offered = await control.decide({type:"archive",...scope}) as Partial<StudyHead> & {programs?:unknown};
  guard();
  if (!sameStudyHead(offered,scope)) throw Error("study:archive_target");
  const scripts=studyScripts(offered.programs,stages,sources ? "project" : "model");
  const draft=emptyProjectLese();
  for (const script of scripts) {
    const guid=newLeseGuid();
    draft.scripts.push({guid,name:script.name,source:script.source});
    draft.bindings.push({script_guid:guid,model_id:script.project ? null : modelId});
  }
  const assets=parseProjectLese(draft,modelIds);
  const session=service.open(projectId,modelIds,current);
  await control.beforeDispatch(async () => {
    const before=await session.read();
    if (before.revision!==0 || before.lese.scripts.length || before.lese.bindings.length)
      throw Error("study:scripts_changed");
    await checkHead();
    guard();
  });
  guard();
  // Only reads belong inside beforeDispatch: a pause may repeat its callback.
  control.pending("scripts");
  const saved=await session.save(0,assets,expected);
  guard();
  if (saved.revision!==1 || saved.project_id!==projectId ||
      JSON.stringify(saved.lese)!==JSON.stringify(assets)) throw Error("study:script_receipt");
  await control.beforeDispatch(checkHead);
  guard();
  const confirmed=await session.read();
  guard();
  if (confirmed.project_id!==projectId || confirmed.revision!==1 ||
      JSON.stringify(confirmed.lese)!==JSON.stringify(assets)) throw Error("study:script_readback");
  // Also check what the user can actually discover in this Workbench.
  const inventory=await control.host.invoke("project/listScripts",{}) as {
    ok:boolean; action:string; contextChanged?:boolean; projectId:string; revision:number; scripts:unknown
  };
  guard();
  if (!inventory?.ok || inventory.action!=="project/listScripts" || inventory.contextChanged ||
      inventory.projectId!==projectId || inventory.revision!==1 ||
      JSON.stringify(inventory.scripts)!==JSON.stringify(leseInventory(assets))) throw Error("study:inventory");
  await control.beforeDispatch(checkHead);
  guard();
  control.pending(null);
  control.send({type:"archived", ...scope, revision:confirmed.revision,scripts:inventory.scripts});
}
