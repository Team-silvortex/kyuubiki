import { solverInput, toolFor, type Experiment } from "../../../../desktop-shared/src/harness-tools.ts";
import { checkedOutcome, type RecordOfTrial, type Trial } from "../../../../desktop-shared/src/harness-decision.ts";
import type { JobState } from "../api/fem-shared";
import type { ImportedModel } from "../models/model-import-types";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import { parsePlaygroundModel } from "../models/model-import";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import type { StudyControls } from "./editor-study-port";
import { sameRecords } from "./field-study-proof";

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
  const parsed=parsePlaygroundModel(JSON.stringify({kind,name,...material,...payload}));
  ensure(parsed.kind===kind && "model" in parsed && matchesExperiment(input,parsed.model),"import");
  return parsed;
}

// The session compares editor snapshots by identity across each asynchronous step.
export type HarnessEditor = {
  readonly context: WorkbenchProjectContext;
  readonly history: readonly unknown[];
  readonly pristine: boolean;
  readonly result: unknown;
  readonly job: JobState | null;
  mesh(): unknown;
  importModel(parsed: ImportedModel): void;
};

type Controls=StudyControls<unknown,HarnessEditor>;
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
  async function verifyVersion(ref:Pick<RecordOfTrial,"modelId"|"versionId"|"projectId"|"input">) {
    guard();
    const kind=toolFor(ref.input.tool,[ref.input.tool]).kind;
    const {version}=await c.readVersion(ref.versionId);
    guard();
    ensure(version?.version_id===ref.versionId && version.version_number===1 &&
      version.project_id===ref.projectId && version.model_id===ref.modelId && version.kind===kind &&
      matchesExperiment(ref.input,version.payload),"version");
    const {model}=await c.readModel(ref.modelId);
    guard();
    if (model?.latest_version_id!==ref.versionId) {
      c.superseded();
      throw Error("harness:superseded");
    }
    ensure(model.project_id===ref.projectId && model.model_id===ref.modelId && model.kind===kind,"model");
  }
  async function verifyHistory() {
    guard();
    for (const row of history) await verifyVersion(row);
    guard();
  }
  async function invoke(action:string,payload?:Record<string,unknown>) {
    guard();
    const result=await c.host.invoke(action,payload) as Receipt;
    c.requireActive();
    ensure(result?.ok && result.action===action && !result.contextChanged,"unconfirmed");
    return result;
  }
  async function execute(trial:Trial, phase:(step:Phase)=>void) {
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
    phase("preview");
    await c.beforeDispatch(verifyHistory);
    guard();
    c.editor().importModel(parsed);
    const drafted=capture();
    ensure(drafted.project===before.project && !drafted.model && !drafted.version && !drafted.job &&
      !drafted.result && drafted.history!==before.history && drafted.kind===parsed.kind &&
      matchesExperiment(trial.input,drafted.mesh),"preview");
    accept(drafted);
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
    phase("solve");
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
    const {job,result:raw}=await c.readJob(jobId);
    await verifyVersion(ref);
    const reading=raw as unknown as Data;
    ensure(job?.status==="completed" && job.job_id===jobId && job.project_id===ref.projectId &&
      job.model_version_id===ref.versionId && job.worker_id===solved.job.worker_id && job.has_result!==false &&
      matchesExperiment(trial.input,reading?.input) && sameRecords(reading,solved.result),"readback");
    const tool=toolFor(trial.input.tool,[trial.input.tool]);
    const metrics=Object.fromEntries(Object.keys(tool.quantities).map(k=>[k,reading[k]]));
    ensure(Array.isArray(reading.nodes),"nodes");
    const readings=reading.nodes.map((node,index)=>{
      ensure(node?.index===index && node.id==="n"+index,"node");
      return Object.keys(tool.probes).map(k=>node[k]);
    });
    const outcome={trial:ordinal,projectId:ref.projectId,modelId:ref.modelId,versionId:ref.versionId,
      jobId,workerId:job.worker_id,metrics,readings};
    history.push(checkedOutcome(outcome,trial,history,agents));
    c.pending(null);
    return outcome;
  }
  return {guard,execute,verifyHistory,history};
}
