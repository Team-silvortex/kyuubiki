import { axialDemand, type TrussProof } from "../../../../desktop-shared/src/truss-study.ts";
import type { CaseFields, CaseField } from "../workbench/load-case-fields";
import type { Truss3dJobInput } from "../api/fem-3d";
import type { Truss2dJobInput } from "../api/fem-2d-line";
import { packCaseFields } from "../workbench/load-case-fields.ts";

type Source = { kind:"truss_3d"; model:Truss3dJobInput } | { kind:"truss_2d"; model:Truss2dJobInput };
export type ReviewFrame = Source & Pick<TrussProof,"projectId"|"modelId"|"versionId"|"jobId"> & {fields:CaseFields};
export type ReviewTarget = { design:number; field?:CaseField; load?:number };
export type ReviewScope = { designs:number; loads:number; limitMm:number; limitMPa:number };

// Only retain compact, validated field buffers in this editor. Missing
// previews are not a reason to repeat a successful solve.
export function packReviewFrame(source:Source, proof:TrussProof, result:unknown):ReviewFrame|null {
  const fields=packCaseFields(source.kind,source.model,result,4096);
  if (!fields) return null;
  const {projectId,modelId,versionId,jobId}=proof;
  return {...structuredClone(source),projectId,modelId,versionId,jobId,fields};
}

// Select a real load, never synthesize a case from extrema in two different jobs.
// User-facing design and load numbers are one-based, like the receipts.
export function reviewTarget(brief:ReviewScope, rows:readonly TrussProof[], target:ReviewTarget) {
  const n=brief.loads;
  if (!Number.isSafeInteger(n) || n<1 || !Number.isSafeInteger(brief.designs) ||
      !(brief.limitMm>0 && brief.limitMPa>0 && Number.isFinite(brief.limitMm) && Number.isFinite(brief.limitMPa)) ||
      !Number.isInteger(target.design) || target.design<1 || target.design>brief.designs ||
      (target.field!==undefined && target.field!=="stress" && target.field!=="deformation") ||
      rows.length!==brief.designs*n || (target.load!==undefined &&
        (!Number.isInteger(target.load) || target.load<1 || target.load>n)))
    throw Error("study:review_scope");
  const start=(target.design-1)*n;
  const candidates=target.load===undefined ? rows.slice(start,start+n) : [rows[start+target.load-1]];
  const demand=axialDemand(brief,candidates,target.field);
  const load=target.load??demand.load;
  return {index:start+load-1,field:demand.field,load,design:target.design,utilization:demand.utilization};
}

export function reviewFrame(row:TrussProof,frame:ReviewFrame|undefined) {
  return frame?.jobId===row.jobId && frame.versionId===row.versionId &&
    frame.projectId===row.projectId && frame.modelId===row.modelId ? frame : null;
}
