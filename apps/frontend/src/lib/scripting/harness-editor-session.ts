import { solverInput, toolFor, type Experiment } from "../../../../desktop-shared/src/harness-tools.ts";
import { checkedOutcome, type RecordOfTrial, type Trial } from "../../../../desktop-shared/src/harness-decision.ts";
import type { JobState } from "../api/fem-shared";
import type { ModelVersionRecord } from "../api/project-types";
import type { WorkbenchStudyResult } from "../workbench/study-run-backend-service-core";
import { InvalidStudyResult } from "../workbench/history-result-kind";
import { checkedStudyResult } from "../workbench/study-result-records";
import type { ImportedModel } from "../models/model-import-types";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import { parseModelPayload } from "../models/model-import";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import type { StudyControls } from "./editor-study-port";
import { sameRecords } from "../workbench/same-records.ts";

function ensure(condition:unknown, code="changed"):asserts condition {
  if (!condition) throw Error("harness:"+code);
}
function requiredId(value:unknown) {
  ensure(typeof value==="string" && /^[\w-]{1,128}$/.test(value),"identity");
  return value;
}
type Data = Record<string,unknown>;

// UI-only material palettes are not submitted. Resolve references before
// comparing the physics, including masks, positions, loads and connectivity.
export function matchesExperiment(input:Experiment, raw:unknown) {
  const expected=solverInput(input);
  const model=raw as {nodes?:unknown;elements?:Data[];materials?:Data[]};
  if (!model || !sameRecords(expected.nodes,model.nodes) || !Array.isArray(model.elements)) return false;
  const actual=model.elements.map(item=>{
    if (!item || typeof item!=="object") return null;
    const {material_id,...values}=item;
    if (material_id==null) return values;
    if (typeof material_id!=="string" || !Array.isArray(model.materials)) return null;
    const linked=model.materials.filter(m=>m?.id===material_id);
    if (linked.length!==1 || linked[0].youngs_modulus!==values.youngs_modulus) return null;
    return values;
  });
  return sameRecords(expected.elements,actual);
}

export function prepareImport(input:Experiment,name:string) {
  const payload=solverInput(input);
  const kind=toolFor(input.tool,[input.tool]).kind;
  const gpa=Number(payload.elements[0].youngs_modulus)/1e9;
  const material=Number.isFinite(gpa) ? {material:String(gpa),youngs_modulus_gpa:gpa} : {};
  const parsed=parseModelPayload({kind,name,...material,...payload});
  ensure(parsed.kind===kind && "model" in parsed && matchesExperiment(input,parsed.model),"import");
  return parsed;
}

type SavedTrial = {
  version: ModelVersionRecord;
  modelName: string;
  job: JobState;
  result: WorkbenchStudyResult;
};

// The session compares editor snapshots by identity across each asynchronous step.
export type HarnessEditor = {
  readonly context: WorkbenchProjectContext;
  readonly history: readonly unknown[];
  readonly pristine: boolean;
  readonly result: WorkbenchStudyResult | null;
  readonly job: JobState | null;
  mesh(): unknown;
  resetActiveResult(): void;
  importModel(parsed: ImportedModel, saved?: SavedTrial): void;
};

type Controls=StudyControls<unknown,HarnessEditor>;
export type SolveRevision=Pick<RecordOfTrial,"modelId"|"versionId"|"projectId">;
type Phase="project"|"preview"|"save"|"solve"|"verify";
type Receipt={ok?:boolean;action?:string;contextChanged?:boolean;projectId?:string;modelId?:string;
  jobId?:string;status?:string;completion?:string};

export function harnessEditorSession(c:Controls, verifyPool:()=>Promise<void>, agents:string[]) {
  const alive=captureWorkbenchDocumentAuthority();
  const name="Harness "+crypto.randomUUID().slice(0,8);
  function capture() {
    c.requireActive();
    const s=c.snapshot(), editor=c.editor(), context=editor.context;
    const current=context.current();
    ensure(alive() && !context.navigation.current() && c.host.surface==="workbench" &&
      s.frontendRuntimeMode==="orchestrated_gui" && s.selectedProjectId===current.projectId &&
      s.selectedModelId===current.modelId && s.selectedVersionId===current.versionId &&
      !s.truss3dLinkMode && !s.truss3dBoxSelectMode && !s.memberDraftNodeIndices.length);
    return {project:current.projectId,model:current.modelId,version:current.versionId,kind:s.studyKind,
      job:editor.job,result:editor.result,mesh:editor.mesh(),history:editor.history,context};
  }
  let before=capture(), bound=before.context.capture();
  ensure(!before.project && !before.model && !before.version && !before.job && !before.result &&
    before.kind==="axial_bar_1d" && c.editor().pristine && !c.snapshot().hasResult,"blank");
  function guard() {
    const now=capture();
    ensure(bound() && (Object.keys(now) as Array<keyof typeof now>).every(k=>now[k]===before[k]));
  }
  function accept(next:typeof before) {
    ensure(next.context===before.context);
    before=next;
    bound=next.context.capture();
  }
  const history:RecordOfTrial[]=[];
  // Keep the already verified editor values local to this bounded session.
  // A model chooses an ordinal, never a project, job ID or result payload.
  const results:WorkbenchStudyResult[]=[];
  type SavedInput=SolveRevision & {input:Experiment};
  function rejectRecord(ref:SavedInput, code:string):never {
    // The editor may have displayed a terminal poll before independent
    // readback. Retract only that display, never an unrelated trial or edit.
    if (before.job && before.project===ref.projectId && before.model===ref.modelId && before.version===ref.versionId) {
      guard();
      c.editor().resetActiveResult();
      throw Error("harness:result_mismatch");
    }
    throw Error("harness:"+code);
  }
  function verifyRecord(ref:SavedInput, matches:unknown, code:string):asserts matches {
    if (!matches) rejectRecord(ref,code);
  }
  async function verifyVersion(ref:SavedInput) {
    guard();
    const kind=toolFor(ref.input.tool,[ref.input.tool]).kind;
    const {version}=await c.readVersion(ref.versionId);
    guard();
    verifyRecord(ref,version?.version_id===ref.versionId && version.version_number===1 &&
      version.project_id===ref.projectId && version.model_id===ref.modelId && version.kind===kind &&
      matchesExperiment(ref.input,version.payload),"version");
    const {model}=await c.readModel(ref.modelId);
    guard();
    verifyRecord(ref,model?.project_id===ref.projectId && model.model_id===ref.modelId && model.kind===kind,"model");
    if (model.latest_version_id!==ref.versionId) {
      // Invalidating another trial must not clear the current editor's result.
      if (before.model===ref.modelId) c.superseded();
      throw Error("harness:superseded");
    }
    return {version,modelName:model.name};
  }
  async function verifyHistory() {
    guard();
    // Read the visible model last, including after a switch to an earlier trial.
    const current=history.find(row=>row.modelId===before.model);
    for (const row of history) if (row!==current) await verifyVersion(row);
    if (current) await verifyVersion(current);
    guard();
  }
  async function invoke(action:string,payload?:Record<string,unknown>) {
    guard();
    const result=await c.host.invoke(action,payload) as Receipt;
    c.requireActive();
    ensure(result?.ok && result.action===action && !result.contextChanged,"unconfirmed");
    return result;
  }
  async function execute(trial:Trial, phase:(step:Phase,solve?:SolveRevision)=>void) {
    const ordinal=history.length+1, title=name+" · "+ordinal;
    const parsed=prepareImport(trial.input,title);
    const check=async()=>{
      guard();
      await verifyPool();
      await verifyHistory();
    };
    if (!before.project) {
      // A project can be created without the journal. Probe it before the
      // first write, without exposing other reservations to Hub or the model.
      await c.beforeDispatch(verifyHistory);
      guard();
      const ready=await c.host.invoke("model/listPendingSaves").then(value=>{
        const result=value as Receipt & {pending?:unknown};
        return result?.ok && result.action==="model/listPendingSaves" && !result.contextChanged &&
          Array.isArray(result.pending);
      },()=>false);
      guard();
      ensure(ready,"journal_unavailable");
      phase("project");
      await c.beforeDispatch(check);
      c.pending("project");
      const created=await invoke("project/create",{name});
      const next=capture();
      ensure(next.project===requiredId(created.projectId) && !next.model && !next.version &&
        !next.job && !next.result && next.kind===before.kind && c.editor().pristine,"project");
      accept(next);
      c.pending(null);
    }
    await c.beforeDispatch(verifyHistory);
    guard();
    c.editor().importModel(parsed);
    const drafted=capture();
    ensure(drafted.project===before.project && !drafted.model && !drafted.version && !drafted.job &&
      !drafted.result && drafted.history!==before.history && drafted.kind===parsed.kind &&
      matchesExperiment(trial.input,drafted.mesh),"preview");
    accept(drafted);
    // History checks can take several frames. Never announce a new preview
    // while the previous solved mesh and its selection are still on screen.
    phase("preview");
    await c.checkpoint(550);
    phase("save");
    await c.beforeDispatch(check);
    ensure(matchesExperiment(trial.input,before.mesh),"draft");
    c.pending("save");
    const saved=await invoke("model/save",{name:title,...("material" in parsed ? {material:parsed.material} : {})});
    const stored=capture();
    ensure(stored.project===before.project && stored.kind===before.kind && stored.mesh===before.mesh &&
      stored.history===before.history && !stored.job && !stored.result && stored.model===requiredId(saved.modelId) &&
      !history.some(row=>row.modelId===stored.model || row.versionId===stored.version),"save");
    const ref={input:trial.input,projectId:requiredId(stored.project),modelId:requiredId(stored.model),
      versionId:requiredId(stored.version)};
    accept(stored);
    await verifyVersion(ref);
    c.pending(null);
    phase("solve",{projectId:ref.projectId,modelId:ref.modelId,versionId:ref.versionId});
    await c.beforeDispatch(async()=>{await check();await verifyVersion(ref);});
    guard();
    ensure(matchesExperiment(trial.input,before.mesh),"draft");
    c.pending("solve");
    const result=await invoke("job/run");
    const solved=capture(), jobId=requiredId(result.jobId);
    ensure(result.completion==="terminal" && result.status==="completed" &&
      solved.project===ref.projectId && solved.model===ref.modelId && solved.version===ref.versionId &&
      solved.kind===before.kind && solved.mesh===before.mesh && solved.history===before.history &&
      solved.job?.job_id===jobId && solved.job.status==="completed" && !!solved.result,"solve");
    accept(solved);
    phase("verify");
    const {verified,outcome}=await readVerified(trial,ref,jobId,solved.job.worker_id,history,solved.result);
    history.push(verified);
    results.push(solved.result);
    c.pending(null);
    return outcome;
  }
  // Cold handoff uses the same backend and physics checks as a live solve.
  // Never replay model/save or job/run to reconstruct a missing receipt.
  async function readVerified(trial:Trial,ref:SavedInput,jobId:string,worker:unknown,
    earlier:RecordOfTrial[],shown?:WorkbenchStudyResult) {
    const {job,result:raw}=await c.readJob(jobId);
    const source=await verifyVersion(ref);
    const display=shown ?? raw as unknown as WorkbenchStudyResult;
    const reading=raw as unknown as Data;
    verifyRecord(ref,job?.status==="completed" && job.job_id===jobId && job.project_id===ref.projectId &&
      job.model_version_id===ref.versionId && job.worker_id===worker && job.has_result!==false &&
      matchesExperiment(trial.input,reading?.input) && sameRecords(reading,display),"readback");
    const tool=toolFor(trial.input.tool,[trial.input.tool]);
    const metrics=Object.fromEntries(Object.keys(tool.quantities).map(k=>[k,reading[k]]));
    const nodes=reading.nodes;
    verifyRecord(ref,Array.isArray(nodes) && nodes.every((node,index)=>
      node?.index===index && node.id==="n"+index),"nodes");
    const readings=nodes.map(node=>Object.keys(tool.probes).map(k=>node[k]));
    const outcome={trial:earlier.length+1,projectId:ref.projectId,modelId:ref.modelId,versionId:ref.versionId,
      jobId,workerId:job.worker_id,metrics,readings};
    // Matching responses can still share an invalid reading. Only commit a
    // trial after the existing worker, quantity and boundary checks succeed.
    let verified:RecordOfTrial;
    try {
      const checked=checkedStudyResult(job,display);
      // Do not silently reorder a result already rendered by the live editor.
      ensure(checked.kind===tool.kind && checked.result===display,"readback");
      verified=checkedOutcome(outcome,trial,earlier,agents);
    } catch (error) {
      if (!(error instanceof InvalidStudyResult) && !(error instanceof Error && error.message.startsWith("harness:"))) throw error;
      rejectRecord(ref,"readback");
    }
    return {verified,outcome,saved:{...source,job,result:display}};
  }
  function displaySaved(row:RecordOfTrial,saved:SavedTrial) {
    guard();
    c.editor().importModel(prepareImport(row.input,saved.modelName),saved);
    const restored=capture();
    ensure(restored.context===before.context && restored.history!==before.history &&
      restored.project===row.projectId && restored.model===row.modelId && restored.version===row.versionId &&
      restored.job?.job_id===row.jobId && restored.job.status==="completed" && restored.job.worker_id===row.workerId &&
      restored.result===saved.result && matchesExperiment(row.input,restored.mesh) && c.snapshot().hasResult,
      "selection_unconfirmed");
    accept(restored);
  }
  async function restore(rows:RecordOfTrial[],checkSet:()=>Promise<void>) {
    guard();
    ensure(!history.length && !before.project && rows.length>0,"blank");
    const projectId=requiredId(rows[0].projectId);
    let recovered:SavedTrial[]=[];
    await c.beforeDispatch(async()=>{
      await checkSet();
      recovered=[];
      for (const row of rows) {
        const {inspected,...expected}=row;
        const {verified,saved}=await readVerified(expected,row,row.jobId,row.workerId,rows.slice(0,recovered.length));
        ensure(row.projectId===projectId && sameRecords(verified,expected),"readback");
        recovered.push(saved);
      }
      await checkSet();
    });
    guard();
    const opened=await invoke("project/select",{projectId});
    const next=capture();
    ensure(opened.projectId===projectId && next.project===projectId && !next.model && !next.version &&
      !next.job && !next.result && next.mesh===before.mesh && next.history===before.history &&
      c.editor().pristine,"project");
    accept(next);
    await c.beforeDispatch(checkSet);
    guard();
    displaySaved(rows[rows.length-1],recovered[recovered.length-1]);
    history.push(...rows);
    results.push(...recovered.map(s=>s.result));
    await c.beforeDispatch(verifyHistory);
  }
  async function select(ordinal:number) {
    const row=history[ordinal-1], result=results[ordinal-1];
    ensure(row && result && row.trial===ordinal,"selection_unconfirmed");
    let saved:SavedTrial | undefined;
    await c.beforeDispatch(async()=>{
      guard();
      const {job,result:raw}=await c.readJob(row.jobId);
      guard();
      verifyRecord(row,job?.status==="completed" && job.job_id===row.jobId && job.worker_id===row.workerId &&
        job.project_id===row.projectId && job.model_version_id===row.versionId && job.has_result!==false &&
        sameRecords(raw,result),"selection_unconfirmed");
      // Read the chosen version last, after checking every earlier receipt.
      for (const other of history) if (other!==row) await verifyVersion(other);
      const source=await verifyVersion(row);
      saved={...source,job,result};
    });
    guard();
    ensure(saved,"selection_unconfirmed");
    if (ordinal!==history.length) displaySaved(row,saved);
    ensure(before.project===row.projectId && before.model===row.modelId && before.version===row.versionId &&
      before.job?.job_id===row.jobId && before.job.status==="completed" && before.job.worker_id===row.workerId &&
      before.result===result && matchesExperiment(row.input,before.mesh) && c.snapshot().hasResult,
      "selection_unconfirmed");
    return {trial:ordinal,projectId:before.project,modelId:before.model,versionId:before.version,
      jobId:before.job.job_id,workerId:before.job.worker_id};
  }
  return {guard,execute,restore,verifyHistory,history,select};
}
