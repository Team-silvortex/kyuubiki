import type { WorkbenchProjectContext } from "./project-context";
import { captureWorkbenchApiAuthority } from "../api/auth-context";
import { faceCase, faceVector, parseSolidFaceCase, projectSolidSupport, solidSide, type SolidFaceCase, type SolidSide } from "../models/solid-face-case";

function newSlot() {
  let data: SolidFaceCase | null = null;
  const listeners = new Set<() => void>();
  const leases = new Map<SolidSide, {token:string; current:() => boolean}>();
  let revision = crypto.randomUUID();
  let view: {nonce:string; current:()=>boolean} | undefined;
  const currentAuthority = captureWorkbenchApiAuthority("/api/v1/projects", "/api/v1/workflows");
  return {
    currentAuthority, leases, snapshot: () => data, revision:() => revision,
    scope(ctx: WorkbenchProjectContext) {
      if (!view?.current()) view = {nonce:crypto.randomUUID(),current:ctx.capture()};
      return view.nonce + ":" + revision;
    },
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    write(value: SolidFaceCase) {
      data = parseSolidFaceCase(value);
      revision = crypto.randomUUID();
      leases.clear();
      listeners.forEach(fn => fn());
    },
  };
}

export function solidFaceScope(project?: {ctx:WorkbenchProjectContext;id:string|null}) {
  if (!project?.id || project.ctx.current().projectId !== project.id || !project.ctx.capture()()) return null;
  return solidFaceSlot(project.ctx,project.id).scope(project.ctx);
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
    return {...data, support:data.support ?? "three_points", projectId:id, side, scope:slot.scope(ctx), faceToken:lease.token,
      total_force_n:data.faces.find(f => f.side === side)?.total_force_n ?? null};
  };
  if (action === "model/inspectSolidFace" && Object.keys(p).length === 1) return read();
  const setSupport = action === "model/setSolidSupport";
  if ((!setSupport && action !== "model/setSolidFace") || Object.keys(p).length !== 3 ||
      !Object.hasOwn(p,setSupport ? "support" : "total_force_n"))
    throw new Error("solid_face_case: invalid edit");
  const lease = slot.leases.get(side);
  if (!lease?.current() || lease.token !== p.faceToken) throw new Error("solid_face_case: stale or mismatched observation");
  if (setSupport) {
    slot.write(faceCase(slot.snapshot()?.faces ?? [], projectSolidSupport(p.support)));
    return read();
  }
  const faces = (slot.snapshot()?.faces ?? []).filter(f => f.side !== side);
  if (p.total_force_n !== null) faces.push({side,total_force_n:faceVector(p.total_force_n)});
  slot.write(faceCase(faces,slot.snapshot()?.support));
  return read();
}

export async function prepareCurrentSolidWorkflow(ctx: WorkbenchProjectContext, id: string | null, p: Record<string,unknown>) {
  if (Object.keys(p).length !== 2) throw new Error("solid_face_case: invalid workflow request");
  const {prepareSolidWorkflow} = await import("../models/solid-face-workflow");
  const current = solidFaceAction(ctx,id,"model/inspectSolidFace",{side:p.side});
  if (current.faceToken !== p.faceToken) throw new Error("solid_face_case: stale or mismatched observation");
  return prepareSolidWorkflow(current.faces,1,current.support);
}
