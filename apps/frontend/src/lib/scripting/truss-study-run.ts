import type { Truss2dJobInput } from "../api/fem-2d-line";
import type { JobState } from "../api/fem-shared";
import type { StudyControls } from "./editor-study-port";
import { sameTrussInput, trussInput, trussProof } from "../models/truss-study-proof.ts";
import { packReviewFrame, type ReviewFrame } from "../models/study-review.ts";
import { checkTrussProof, trussChoice, trussSummary, type TrussBrief, type TrussStep,
  type TrussDraft, type TrussTrial, type TrussProof, type TrussFeedback } from "../../../../desktop-shared/src/truss-study.ts";

export type TrussEditor = {
  truss?: Truss2dJobInput; history: readonly unknown[]; job: JobState | null; result: unknown;
};
export type TrussProgress = {
  step: TrussStep | "decision"; modelCall: number; phase: "working" | "confirmed";
  caseIndex: number; draft?: TrussDraft; trials: TrussTrial[]; results: TrussProof[];
  brief: TrussBrief;
  frames?: ReadonlyMap<string, ReviewFrame>;
  script?: { stage: "build" | "read" | "revise" | "select"; rejection?: TrussFeedback };
};

function identity(raw: unknown) {
  if (typeof raw !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(raw)) throw Error("truss:identity");
  return raw;
}

type Controls = StudyControls<TrussProgress,TrussEditor>;

// The Hub and a scoped Lese session use the same version fences and result checks.
export function createTrussSeries(brief: TrussBrief, r: Omit<Controls,"decide"> & {
  verifyWorker?(workerId: string): void;
}) {
  const capture = () => {
    const s = r.snapshot(), e = r.editor();
    return { project:s.selectedProjectId, model:s.selectedModelId, version:s.selectedVersionId,
      study:s.studyKind, name:s.loadedModelName, material:s.activeMaterial, history:e.history,
      truss:e.truss, job:e.job?.job_id, result:e.result };
  };
  let prior = capture();
  const start = r.snapshot();
  if (r.host.surface !== "workbench" || start.frontendRuntimeMode !== "orchestrated_gui" ||
      !start.projectCatalogLoaded || start.projectCatalogReadFailed || prior.project || prior.model ||
      prior.version || prior.truss || prior.job || prior.result || prior.history.length) throw Error("truss:blank_required");
  const name = "Truss " + crypto.randomUUID().slice(0,8);
  const proofs: TrussProof[] = [], trials: TrussTrial[] = [];
  const frames = new Map<string, ReviewFrame>();
  let results: TrussProof[] = [], draft: TrussDraft | undefined, expected: Truss2dJobInput | undefined;
  let modelCall = 0, caseIndex = 0;

  function guard() {
    r.requireActive();
    const now = capture();
    if ((Object.keys(prior) as Array<keyof typeof prior>).some(k => prior[k] !== now[k]) ||
        (expected && !sameTrussInput(now.truss,expected))) throw Error("truss:context_changed");
  }
  async function published(ok: (s: typeof prior) => boolean) {
    const end = performance.now() + 3000;
    do {
      r.requireActive();
      const next = capture();
      if (prior.project && prior.project !== next.project) throw Error("truss:context_changed");
      if (ok(next)) { prior = next; return; }
      await new Promise(resolve => setTimeout(resolve,12));
    } while (performance.now() < end);
    throw Error("truss:unconfirmed");
  }
  async function invoke(id: string, payload?: Record<string,unknown>) {
    guard();
    const reply = await r.host.invoke(id,payload) as {ok:boolean; contextChanged?:boolean;
      projectId?:string; modelId?:string; versionId?:string; jobId?:string; completion?:string; status?:string};
    r.requireActive();
    if (!reply?.ok || reply.contextChanged) throw Error("truss:unconfirmed");
    return reply;
  }
  async function head() {
    guard();
    if (!prior.model) return;
    const { model } = await r.readModel(identity(prior.model));
    guard();
    if (model?.model_id !== prior.model || model.project_id !== prior.project ||
        model.latest_version_id !== prior.version || model.kind !== "truss_2d") {
      r.superseded();
      throw Error("truss:superseded");
    }
  }
  async function checkSaved() {
    guard();
    const {version} = await r.readVersion(identity(prior.version));
    guard();
    if (!expected || version?.project_id !== prior.project || version.model_id !== prior.model ||
        version.kind !== "truss_2d" || version.version_id !== prior.version ||
        version.version_number !== proofs.length + 1 || !sameTrussInput(version.payload,expected))
      throw Error("truss:save_mismatch");
    await head();
  }

  function announce(step: TrussProgress["step"], phase: TrussProgress["phase"], proof?: TrussProof) {
    r.show({ step, phase, modelCall, caseIndex, draft, trials:[...trials], results:[...results], brief });
    if (step !== "decision") r.send({ type:"step", step, phase, caseIndex, proof });
  }
  async function step(kind: TrussStep, body: () => Promise<void | TrussProof>) {
    const preflight = kind === "solve" ? checkSaved : kind === "save" || kind === "geometry" ? head : undefined;
    await r.beforeDispatch(preflight);
    guard();
    announce(kind,"working");
    if (kind === "project" || kind === "save" || kind === "solve") r.pending(kind);
    const proof = await body();
    guard();
    r.pending(null);
    announce(kind,"confirmed",proof || undefined);
    await r.checkpoint(kind === "readback" ? 1050 : 450);
  }
  async function create() {
    await invoke("nav/setSidebarSection",{section:"model"});
    await invoke("nav/setTabs",{modelTab:"tree"});
    await step("project",async () => {
      const project = identity((await invoke("project/create",{name})).projectId);
      await published(s => s.project === project && !s.model && !s.version && !s.job && !s.result &&
        s.history === prior.history && s.study === prior.study);
    });
  }

  async function solve(design: TrussDraft) {
    const input = trussInput(design,brief.forcesN[caseIndex],brief.additionalLoadsN?.[caseIndex]);
    await step("geometry",async () => {
      await invoke("state/replaceTruss2dModel", input);
      await published(s => s.study === "truss_2d" && s.model === prior.model && s.version === prior.version &&
        s.history !== prior.history && !s.job && !s.result && sameTrussInput(s.truss,input));
      expected = input;
      await invoke("selection/set",{nodeIndex:design.loadNode});
    });
    await step("save",async () => {
      const reply = await invoke("model/save",{ name,material:String(design.modulusGPa),
        ...(prior.version ? {expected_version_id:prior.version} : {}) });
      const model = prior.model || identity(reply.modelId);
      await published(s => s.model === model && !!s.version && s.version !== prior.version &&
        (!prior.model || s.version === reply.versionId) && s.truss === prior.truss && s.history === prior.history);
      await checkSaved();
    });
    await step("solve",async () => {
      const reply = await invoke("job/run");
      const jobId = identity(reply.jobId);
      if (reply.status !== "completed" || reply.completion !== "terminal") throw Error("truss:job_status");
      await published(s => s.job === jobId && !!s.result && s.version === prior.version &&
        s.model === prior.model && s.truss === prior.truss && s.history === prior.history);
    });
    await step("readback",async () => {
      const ids = { projectId:identity(prior.project), modelId:identity(prior.model),
        versionId:identity(prior.version), jobId:identity(prior.job), version:proofs.length+1 };
      const stored = await r.readJob(ids.jobId);
      await checkSaved();
      const { job, result } = r.editor();
      if (!job) throw Error("truss:missing_job");
      const proof = checkTrussProof(trussProof(ids,input,stored),design,proofs);
      if (JSON.stringify(trussProof(ids,input,{job,result})) !== JSON.stringify(proof))
        throw Error("truss:readback_mismatch");
      // A final summary is rendered without a current result. Fence every
      // actual job here, before acceptance, not in the presentation callback.
      r.verifyWorker?.(proof.workerId);
      const frame = packReviewFrame({kind:"truss_2d",model:input},proof,stored.result);
      if (frame) frames.set(proof.jobId,frame);
      proofs.push(proof);
      results.push(proof);
      return proof;
    });
  }

  async function advance(decide: Controls["decide"]) {
    if (modelCall >= brief.calls) return;
    await r.beforeDispatch(head);
    guard();
    caseIndex = 0;
    results = [];
    announce("decision","working");
    const next = await decide() as { call?:number; proposal?:unknown } | undefined;
    await r.beforeDispatch(head);
    guard();
    if (!Number.isSafeInteger(next?.call) || !next?.call || next.call <= modelCall || next.call > brief.calls)
      throw Error("truss:call");
    modelCall = next.call;
    const design = trussChoice(next.proposal,brief,trials);
    if (!design) return;
    draft = design;
    if (!trials.length) await create();
    for (caseIndex=0; caseIndex < brief.forcesN.length; caseIndex++) await solve(design);
    const trial = {design,results};
    trials.push(trial);
    r.send({type:"trial", ...trussSummary(brief,trial)});
    return trial;
  }
  async function finish() {
    await r.beforeDispatch(head);
    guard();
    if (!proofs.length) throw Error("truss:no_results");
    r.show({ step:"readback", phase:"confirmed", modelCall, caseIndex:brief.forcesN.length-1,
      draft, trials, results:[], brief, frames });
  }
  function planning(script: NonNullable<TrussProgress["script"]>) {
    guard();
    r.show({step:"decision",phase:"working",modelCall,caseIndex:0,brief,script,
      trials:[...trials],results:[]});
  }
  return { advance, finish, planning, checkHead:head };
}

export async function driveTrussStudy(brief: TrussBrief, r: Controls) {
  const series = createTrussSeries(brief,r);
  while (await series.advance(() => r.decide())) {
    // Only a complete, verified trial unlocks the next decision.
  }
  await series.finish();
}
