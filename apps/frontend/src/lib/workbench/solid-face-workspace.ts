import type { WorkbenchProjectContext } from "./project-context";
import { captureWorkbenchApiAuthority } from "../api/auth-context";
import { faceCase, faceVector, parseSolidFaceCase, projectSolidSupport, solidSide, type FaceVector, type SolidFaceCase, type SolidSide } from "../models/solid-face-case";

function replaceLoad(data:SolidFaceCase|null, side:SolidSide, force:FaceVector|null) {
  const faces=(data?.faces ?? []).filter(f=>f.side!==side);
  if (force) faces.push({side,total_force_n:force});
  return faceCase(faces,data?.support);
}

const draftConflict="draft_conflict: apply or discard the solid face edit before continuing.";

function newSlot() {
  let data: SolidFaceCase | null = null;
  let draft: {side:SolidSide;values:string[]} | null = null;
  let editEpoch=0;
  const listeners = new Set<() => void>();
  const leases = new Map<SolidSide, {token:string; current:() => boolean}>();
  let revision = crypto.randomUUID();
  let view: {nonce:string; current:()=>boolean} | undefined;
  const currentAuthority = captureWorkbenchApiAuthority("/api/v1/projects", "/api/v1/workflows");
  const notify=()=>listeners.forEach(fn=>fn());
  const commit=(next:SolidFaceCase)=>{
    data=parseSolidFaceCase(next);
    draft=null;
    revision=crypto.randomUUID();
    leases.clear();
    notify();
  };
  function discardDraft() {
    if (!draft) return;
    draft=null;
    // Discard preserves the committed model and its mesh report, not old write grants.
    editEpoch++;
    leases.clear();
    notify();
  }
  function scope(ctx:WorkbenchProjectContext) {
    if (!view?.current()) view={nonce:crypto.randomUUID(),current:ctx.capture()};
    return view.nonce+":"+revision;
  }
  return {
    currentAuthority, leases, snapshot: () => data, revision:() => revision,
    scope,controlScope:(ctx:WorkbenchProjectContext)=>scope(ctx)+":"+editEpoch,
    draft:()=>draft,discardDraft,
    editDraft(side:SolidSide, values:string[]) {
      if (draft && draft.side!==side) throw new Error(draftConflict);
      const applied=data?.faces.find(f=>f.side===side)?.total_force_n ?? [0,0,0];
      if (values.every((v,i)=>v.trim() && Number(v)===applied[i])) {discardDraft();return;}
      draft={side,values:[...values]};
      notify();
    },
    applyDraft(side:SolidSide) {
      if (!draft || draft.side!==side || draft.values.some(v=>!v.trim())) throw new Error(draftConflict);
      commit(replaceLoad(data,side,faceVector(draft.values.map(Number))));
    },
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    write(value: SolidFaceCase) {
      if (draft) throw new Error(draftConflict);
      commit(value);
    },
  };
}

export function solidFaceControlsState(project?: {ctx:WorkbenchProjectContext;id:string|null}) {
  if (!project?.id || project.ctx.current().projectId !== project.id || !project.ctx.capture()())
    return {solidFaceScope:null,solidFaceDraftConflict:false};
  const slot=solidFaceSlot(project.ctx,project.id);
  return {solidFaceScope:slot.controlScope(project.ctx),solidFaceDraftConflict:slot.draft()!==null};
}
const projects = new WeakMap<WorkbenchProjectContext, Map<string, ReturnType<typeof newSlot>>>();
export function solidFaceSlot(ctx: WorkbenchProjectContext, projectId: string) {
  let map = projects.get(ctx);
  if (!map) projects.set(ctx, map = new Map());
  let slot = map.get(projectId);
  if (!slot || !slot.currentAuthority()) map.set(projectId, slot = newSlot());
  return slot;
}

export function solidFaceAction(ctx: WorkbenchProjectContext, id: string | null, action: string, p: Record<string,unknown>) {
  if (!id || ctx.current().projectId !== id || !ctx.capture()()) throw new Error("solid_face_case: select a project first");
  const slot = solidFaceSlot(ctx,id), side = solidSide(p.side);
  const read = () => {
    let lease = slot.leases.get(side);
    if (!lease?.current()) {
      lease = {token:crypto.randomUUID(),current:ctx.capture()};
      slot.leases.set(side,lease);
    }
    const data = structuredClone(slot.snapshot() ?? faceCase([]));
    return {...data, support:data.support ?? "three_points", projectId:id, side, scope:slot.controlScope(ctx), draftConflict:slot.draft()!==null, faceToken:lease.token,
      total_force_n:data.faces.find(f => f.side === side)?.total_force_n ?? null};
  };
  if (action === "model/inspectSolidFace" && Object.keys(p).length === 1) return read();
  const setSupport = action === "model/setSolidSupport";
  if ((!setSupport && action !== "model/setSolidFace") || Object.keys(p).length !== 3 ||
      !Object.hasOwn(p,setSupport ? "support" : "total_force_n"))
    throw new Error("solid_face_case: invalid edit");
  if (slot.draft()) throw new Error(draftConflict);
  const lease = slot.leases.get(side);
  if (!lease?.current() || lease.token !== p.faceToken) throw new Error("solid_face_case: stale or mismatched observation");
  if (setSupport) {
    slot.write(faceCase(slot.snapshot()?.faces ?? [], projectSolidSupport(p.support)));
    return read();
  }
  slot.write(replaceLoad(slot.snapshot(),side,p.total_force_n===null ? null : faceVector(p.total_force_n)));
  return read();
}

export function observeSolidForWork(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>) {
  const state=solidFaceAction(ctx,id,"model/inspectSolidFace",{side:p.side});
  if (state.draftConflict) throw new Error(draftConflict);
  if (state.faceToken!==p.faceToken) throw new Error("Solid face observation is stale.");
  return state;
}

export async function prepareCurrentSolidWorkflow(ctx: WorkbenchProjectContext, id: string | null, p: Record<string,unknown>) {
  if (Object.keys(p).length !== 2) throw new Error("solid_face_case: invalid workflow request");
  const {prepareSolidWorkflow} = await import("../models/solid-face-workflow");
  const current=observeSolidForWork(ctx,id,p);
  return prepareSolidWorkflow(current.faces,1,current.support);
}
