import type { Truss3dJobInput } from "../api/fem-3d";
import { resolveMemberJobInput } from "../api/fem-shared.ts";

// Only compact, unbound drafts cross this in-memory boundary. Large models need
// the artifact path; saved projects require a separately verified version.
export function canPrepareTrussStudy(model: Truss3dJobInput) {
  return !model.project_id && !model.model_version_id &&
    model.nodes.length > 0 && model.nodes.length <= 256 &&
    model.elements.length > 0 && model.elements.length <= 1024 &&
    (model.materials?.length ?? 0) <= 256;
}

function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error("spatial:invalid_study_input");
}
function uniqueId(value: string, seen: Set<string>) {
  ensure(typeof value === "string" && value.trim().length && value.length <= 128 && !seen.has(value));
  seen.add(value);
}

// Same SI values as the direct FEM path. Do not forward an editor object,
// project metadata, paths or the material palette to an external controller.
export function prepareTrussStudy(model: Truss3dJobInput) {
  ensure(canPrepareTrussStudy(model));
  const materials = new Set<string>(), nodes = new Set<string>(), members = new Set<string>();
  for (const material of model.materials ?? []) {
    uniqueId(material.id,materials);
    ensure(Number.isFinite(material.youngs_modulus) && material.youngs_modulus > 0);
  }
  for (const e of model.elements) {
    ensure(e.material_id == null || materials.has(e.material_id));
  }
  const resolved = resolveMemberJobInput(model);
  return {
    solve_kind: "truss_3d" as const,
    payload: {
      nodes: resolved.nodes.map(({id,x,y,z,fix_x,fix_y,fix_z,load_x,load_y,load_z})=>{
        uniqueId(id,nodes);
        ensure([x,y,z,load_x,load_y,load_z].every(Number.isFinite) &&
          [fix_x,fix_y,fix_z].every(v => typeof v === "boolean"));
        return {id,x,y,z,fix_x,fix_y,fix_z,load_x,load_y,load_z};
      }),
      elements: resolved.elements.map(({id,node_i,node_j,area,youngs_modulus})=>{
        uniqueId(id,members);
        ensure(node_i !== node_j && [node_i,node_j].every(n=>Number.isSafeInteger(n) && n>=0 && n<nodes.size));
        ensure([area,youngs_modulus].every(n=>Number.isFinite(n) && n>0));
        return {id,node_i,node_j,area,youngs_modulus};
      }),
    },
  };
}
