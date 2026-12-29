import type { Truss3dJobInput } from "../api/fem-3d";
import { resolveMemberJobInput } from "../api/fem-shared.ts";
import { resolveAxialBarJobInput } from "../api/fem-study-input.ts";
import type { StudyModelInputs } from "../models/modeler-types";
import { selectStudyModel } from "../models/study-snapshot.ts";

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

export function prepareDraftStudy(inputs: StudyModelInputs) {
  const selected = selectStudyModel(inputs);
  switch (selected.kind) {
    case "truss_3d":
      return prepareTrussStudy(selected.model);
    case "axial_bar_1d": {
      const payload = resolveAxialBarJobInput(selected.model);
      if (![payload.length, payload.area].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isFinite(payload.tip_force) || !Number.isSafeInteger(payload.elements) ||
        payload.elements < 1 || payload.elements > 1024) throw Error("study:invalid_input");
      return { solve_kind: selected.kind, payload } as const;
    }
    default:
      throw Error("study:unsupported_kind");
  }
}

export type DraftStudy = ReturnType<typeof prepareDraftStudy>;

export type DraftStudyState = {
  studyKind: string;
  frontendRuntimeMode: string;
  selectedProjectId: string | null;
  selectedModelId: string | null;
  selectedVersionId: string | null;
  projectCatalogLoaded: boolean;
  projectCatalogReadFailed: boolean;
  editingGeometry: boolean;
};

// Availability must not require serializing a model or reading the script/store UI.
export function exchangeDraftKind(state: DraftStudyState): DraftStudy["solve_kind"] | null {
  const { studyKind } = state;
  if (studyKind !== "truss_3d" && studyKind !== "axial_bar_1d") return null;
  if (state.frontendRuntimeMode !== "orchestrated_gui" ||
      !state.projectCatalogLoaded || state.projectCatalogReadFailed || state.editingGeometry ||
      state.selectedProjectId !== null || state.selectedModelId !== null || state.selectedVersionId !== null) {
    return null;
  }
  return studyKind;
}
