import { captureWorkbenchApiAuthority, readFrontendRuntimeModeFromWindow } from "../api/auth-context";
import { fetchJobStatus, submitWorkflowGraphJob } from "../api/runtime-client";
import type { JobEnvelope } from "../api/fem-shared";
import { isWorkflowRunActiveStatus } from "../api/job-status";
import type { WorkbenchProjectContext } from "./project-context";
import { observeSolidForWork, solidFaceSlot } from "./solid-face-workspace";
import { observeSolidLevel, probeVerdict, SOLID_CHANGE_LIMIT } from "../models/solid-mesh-observation";
import { checkSupportBalance } from "../models/solid-support-balance";
import { elementOrder } from "../models/solid-element-order";
import { observeQuadraticLevel } from "../models/solid-quadratic-observation";
import type { SolidSupport, SolidLevel } from "../models/solid-face-workflow";
import { boxFaceResultant, clampBoundary, type SolidClamp } from "../models/solid-face-case";
import { axialFaces, axialProfiles, axialYoungsModulus, observeAxialReference, type AxialReference } from "../models/solid-axial-reference";
import { shearFaces, shearProfile, observeShearReference } from "../models/solid-shear-reference";
import type { SolidReferenceOutput } from "../models/solid-reference-elements";
import { bendingFaces, bendingProfile, bendingStable, observeCantilever } from "../models/solid-cantilever-study";
import { bendingAxes, compareBendingAxes, type BendingGrid } from "../models/solid-bending-axes";

export type SolidReference=AxialReference|"pure_shear_xy";
export type SolidStudy="cantilever_bending"|"cantilever_axes";
type Row = ReturnType<typeof observeSolidLevel> & {nodes:number; elements:number; jobId:string; change:number|null;
  energyJ?:number;grid?:BendingGrid;bending?:ReturnType<typeof observeCantilever>;
  balance?:ReturnType<typeof checkSupportBalance>;axial?:ReturnType<typeof observeAxialReference>;shear?:ReturnType<typeof observeShearReference>};
type PeakStatus = "stable"|"unstable";
type AreaSeries = {support:SolidClamp;areaM2:number;rows:Row[];peakStatus?:PeakStatus;probeStatus?:ReturnType<typeof probeVerdict>};
type Report = {status:"idle"|"running"|"unstable"|"stable"|"failed"|"verified"|"outside_tolerance"|"compared"; reference?:SolidReference; projectSupport?:SolidSupport; rows:Row[]; jobId:string|null;
  elementOrder?:ReturnType<typeof elementOrder>;study?:SolidStudy;axisComparison?:ReturnType<typeof compareBendingAxes>;
  peakStatus?:PeakStatus;probeStatus?:ReturnType<typeof probeVerdict>;area?:AreaSeries;error?:string};
type Result = {artifacts?:{"output.result"?:(SolidReferenceOutput & {element_order?:"P1"})|{element_order:"P2"}}};
const idle:Report = {status:"idle",rows:[],jobId:null};

function makeSession(scope:string) {
  let report = idle;
  const listeners = new Set<()=>void>();
  return {scope, snapshot:()=>report, subscribe(fn:()=>void) {
    listeners.add(fn); return ()=>{listeners.delete(fn);};
  }, publish(next:Report) { report=next; listeners.forEach(fn=>fn()); }};
}
const sessions = new WeakMap<ReturnType<typeof solidFaceSlot>, ReturnType<typeof makeSession>>();
export function solidMeshSession(ctx:WorkbenchProjectContext,id:string) {
  const slot=solidFaceSlot(ctx,id), scope=slot.scope(ctx);
  let session=sessions.get(slot);
  if (session?.scope !== scope) sessions.set(slot,session=makeSession(scope));
  return session;
}

type SubmittedMesh = ReturnType<typeof import("../models/solid-face-workflow").prepareSolidWorkflow>["input_artifacts"]["seed"];
export async function checkSolidMeshes(ctx:WorkbenchProjectContext,id:string|null,p:Record<string,unknown>,
  onSubmitted?:(mesh:SubmittedMesh,jobId:string)=>void) {
  const compare=p.compareSupports===true;
  const axial=p.reference==="uniaxial_tension" || p.reference==="uniaxial_poisson" ? p.reference : undefined;
  const ref:SolidReference|undefined=p.reference==="pure_shear_xy"?p.reference:axial;
  const bend:SolidStudy|undefined=p.study==="cantilever_bending" || p.study==="cantilever_axes"?p.study:undefined;
  const directional=bend==="cantilever_axes";
  const order=elementOrder(p.elementOrder);
  if (order==="P2" && (compare || ref || bend)) throw new Error("Reference studies and support comparisons require P1.");
  if (!id || !Object.hasOwn(p,"side") || !Object.hasOwn(p,"faceToken") || Object.keys(p).filter(k=>k!=="elementOrder").length!==(compare||ref||bend?3:2) ||
      readFrontendRuntimeModeFromWindow()!=="orchestrated_gui")
    throw new Error("Expected an orchestrated project and a current solid face observation.");
  const state=observeSolidForWork(ctx,id,p);
  const faces=bend ? bendingFaces() : axial ? axialFaces() : ref ? shearFaces() : state.faces;
  const hasPressure=faces.some(f=>"pressure_pa" in f);
  if (!faces.some(f=>boxFaceResultant(f).some(value=>value!==0))) throw new Error("Declare a nonzero face load first.");
  const clamp=state.support==="three_points" ? "clamp_x_min" : state.support;
  const boundary=clampBoundary(clamp);
  if (!ref && !bend && (compare || state.support!=="three_points") &&
      !faces.some(f=>f.side!==boundary.side && boxFaceResultant(f).some(v=>v!==0)))
    throw new Error(`To compare displacements, apply a nonzero load outside the clamped ${boundary.side} face.`);
  const session=solidMeshSession(ctx,id);
  if (session.snapshot().status==="running") throw new Error("Solid mesh check is already running.");
  const slot=solidFaceSlot(ctx,id), owns=ctx.capture();
  const authority=captureWorkbenchApiAuthority("/api/v1/workflows/graph/jobs","/api/v1/jobs");
  function guard() {
    if (!owns() || slot.draft() || slot.controlScope(ctx)!==state.scope || !authority()) throw new Error("Solid mesh check superseded.");
  }
  const profile=bend?bendingProfile:axial?{...axialProfiles[axial],young:axialYoungsModulus}:ref?shearProfile:undefined;
  const profiles:SolidSupport[]=compare ? ["three_points",clamp] : [profile?.support??state.support];
  const reference={elementOrder:order,...(ref?{reference:ref}:bend?{study:bend}:compare?{}:{projectSupport:state.support})};
  let rows:Row[]=[], jobId:string|null=null,area:AreaSeries|undefined=compare?{support:clamp,areaM2:boundary.areaM2,rows:[]}:undefined;
  const progress=()=>session.publish({status:"running",rows,jobId,...reference,...(area && {area})});
  progress();
  try {
    const {prepareSolidWorkflow,solidLevels}=await import("../models/solid-face-workflow");
    const steps:ReadonlyArray<{grid:SolidLevel|BendingGrid;parent:number|null}>=directional?bendingAxes:
      solidLevels.map((grid,i)=>({grid,parent:i===0?null:i-1}));
    for (const support of profiles) for (const {grid,parent} of steps) {
      guard();
      const areaRun=compare && support===clamp;
      const series=areaRun?area!.rows:rows;
      const previous=parent===null?undefined:series[parent];
      const {graph,input_artifacts}=prepareSolidWorkflow(faces,grid,support,undefined,"reference",order);
      const mesh=input_artifacts.seed;
      if (profile) for (const e of mesh.elements) {e.youngs_modulus=profile.young;e.poisson_ratio=profile.poisson;}
      jobId=null;
      const {job}=await submitWorkflowGraphJob(graph,input_artifacts);
      if (typeof job?.job_id!=="string" || !/^[A-Za-z0-9_-]{1,256}$/.test(job.job_id))
        throw new Error("Invalid submission receipt; inspect job history before retrying.");
      jobId=job.job_id;
      guard(); progress(); onSubmitted?.(mesh,jobId);
      const deadline=Date.now()+60_000;
      for (;;) {
        guard();
        const response:JobEnvelope<Result>=await fetchJobStatus<Result>(jobId);
        guard();
        if (response.job?.job_id!==jobId) throw new Error("Mismatched solid job receipt.");
        if (response.job.status==="completed") {
          const wire=response.result?.artifacts?.["output.result"];
          if (order==="P1" && wire?.element_order!==undefined && wire.element_order!=="P1")
            throw new Error("Expected a linear P1 solid result.");
          const result=wire?.element_order==="P2"?undefined:wire;
          const quadratic=order==="P2"?observeQuadraticLevel(mesh,faces,state.support,wire,previous?.probe):undefined;
          const observed=quadratic??observeSolidLevel(mesh,result,previous?.probe);
          const balance=quadratic?.balance??(compare || ref || bend || hasPressure || support!=="three_points" ? checkSupportBalance(mesh.nodes,faces,result!) : undefined);
          const exact=axial ? observeAxialReference(mesh.elements,result!,axial) : undefined;
          const shear=ref==="pure_shear_xy" ? observeShearReference(mesh.elements,result!) : undefined;
          const bending=bend?observeCantilever(mesh,result!,previous?.bending):undefined;
          const d=observed.displacement;
          const prev=previous?.displacement;
          const change=prev===undefined ? null : Math.abs(d-prev)/d;
          if (change!==null && !Number.isFinite(change)) throw new Error("Unrepresentable displacement change.");
          const updated=[...series,{...observed,nodes:quadratic?.nodes??mesh.nodes.length,elements:mesh.elements.length,jobId,change,...(typeof grid!=="number" && {grid}),...(balance && {balance}),...(exact && {axial:exact}),...(shear && {shear}),...(bending && {bending})}];
          if (areaRun) area={...area!,rows:updated};
          else rows=updated;
          progress();
          break;
        }
        if (!isWorkflowRunActiveStatus(response.job.status)) throw new Error(response.job.message || response.job.status);
        if (Date.now()>=deadline) throw new Error("Stopped waiting; the submitted job may still be running.");
        await new Promise(resolve=>setTimeout(resolve,300));
      }
    }
    const peak=(r:Row[]):PeakStatus=>r.slice(1).every(v=>v.change!==null && v.change<=SOLID_CHANGE_LIMIT)?"stable":"unstable";
    const peakStatus=peak(rows),probeStatus=probeVerdict(rows);
    if (area) area={...area,peakStatus:peak(area.rows),probeStatus:probeVerdict(area.rows)};
    const stable=peakStatus==="stable" && (!area || (area.peakStatus==="stable" && area.probeStatus==="stable" && probeStatus==="stable"));
    const axisComparison=directional?compareBendingAxes(rows):undefined;
    const status=directional?"compared":ref ? (rows.every(r=>(r.axial??r.shear)?.passed)?"verified":"outside_tolerance") : ((bend?bendingStable(rows):stable)?"stable":"unstable");
    session.publish({status,rows,jobId,...reference,...(axisComparison && {axisComparison}),...(!ref && !bend && {peakStatus,probeStatus}),...(area && {area})});
    return structuredClone(session.snapshot());
  } catch (e) {
    session.publish({status:"failed",rows,jobId,...reference,...(area && {area}),error:e instanceof Error ? e.message : String(e)});
    throw e;
  }
}
