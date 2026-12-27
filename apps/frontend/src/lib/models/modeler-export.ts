import { heatPlaneContacts } from "../api/heat-plane-contacts.ts";
import type {
  JobResultRecord,
  JobState,
  ModelMaterial,
  ModelRecord,
  ModelVersionRecord,
  ProjectRecord,
} from "@/lib/api";
import type { WorkbenchMacroPresetRecord, WorkbenchScriptSnippetPresetRecord } from "@/lib/scripting/workbench-script-runtime";
import type { WorkspaceStoreManifest } from "@/lib/workbench/store-manifest";
import {
  PROJECT_SCHEMA_VERSION,
  defaultProjectFileManifest,
} from "@/lib/projects/project-format-contract";
import type {
  ProjectAssetMetaRecord,
  ProjectAssetReferenceRecord,
} from "@/lib/projects/project-format";
import { buildAnalysisMetadata } from "@/lib/models/modeler-analysis";
import { memberMaterialStamp } from "./member-material.ts";
import { savedPanelEdges } from "./panel-edge.ts";
import { savedSections } from "../workbench/section-library.ts";
import { savedSelectionSets, type SetMesh } from "../workbench/selection-sets.ts";
import { savedLoadCases } from "../workbench/load-cases.ts";
import { MODEL_SCHEMA_VERSION, type StudyKind, type StudyModelInputs } from "@/lib/models/modeler-types";
import { selectStudyModel } from "./study-snapshot.ts";

type ExportStudyPayload = {
  name: string;
  material: string;
  youngsModulusGpa: number;
  materials?: ModelMaterial[];
} & {
  [Study in ReturnType<typeof selectStudyModel> as Study["slot"]]?: Study["model"];
};

function savedMemberData(mesh: SetMesh & Parameters<typeof savedSections>[0]) {
  return { ...savedSections(mesh), ...savedSelectionSets(mesh), ...savedLoadCases(mesh) };
}

function studyDocument(kind: StudyKind, payload: ExportStudyPayload) {
  const members = kind === "beam_1d" ? payload.beam : kind === "frame_2d" ? payload.frame :
    kind === "truss_2d" ? payload.truss : kind === "truss_3d" ? payload.truss3d :
    kind === "thermal_beam_1d" ? payload.thermalBeam : kind === "thermal_frame_2d" ? payload.thermalFrame :
    kind === "thermal_truss_2d" ? payload.thermalTruss : kind === "thermal_truss_3d" ? payload.thermalTruss3d : null;
  const header = { kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name };
  // Beam v1 carries its analysis in the member data, not the metadata field.
  const metadata = kind === "beam_1d" || kind === "thermal_beam_1d"
    ? {} : { analysis_metadata: buildAnalysisMetadata(kind, payload) };
  if (members) {
    const materials = members.materials ?? payload.materials;
    const stamp = memberMaterialStamp(payload.material, payload.youngsModulusGpa, members.elements, materials);
    return {
      ...header,
      ...metadata,
      material: stamp.material,
      youngs_modulus_gpa: stamp.youngsModulusGpa,
      materials,
      nodes: members.nodes,
      elements: members.elements,
      ...savedMemberData(members),
    };
  }
  if (kind === "axial_bar_1d" && payload.axial) {
    const { length, area, elements, tip_force } = payload.axial;
    return {
      ...header, ...metadata, material: payload.material, length, area, elements, tip_force,
      youngs_modulus_gpa: payload.youngsModulusGpa,
    };
  }
  const simple = kind === "spring_1d" ? payload.spring :
    kind === "spring_2d" ? payload.spring2d : kind === "spring_3d" ? payload.spring3d :
    kind === "heat_bar_1d" ? payload.heatBar : kind === "thermal_bar_1d" ? payload.thermalBar :
    kind === "torsion_1d" ? payload.torsion : null;
  if (simple) {
    return { ...header, ...metadata, nodes: simple.nodes, elements: simple.elements };
  }
  const plane = payload.plane;
  const heat = kind === "heat_plane_triangle_2d" || kind === "heat_plane_quad_2d";
  const structural = kind === "plane_quad_2d" || kind === "plane_triangle_2d";
  if (plane && (heat || structural || kind === "thermal_plane_triangle_2d" || kind === "thermal_plane_quad_2d" ||
      kind === "electrostatic_plane_triangle_2d" || kind === "electrostatic_plane_quad_2d")) {
    return {
      ...header, ...metadata,
      ...(heat
        ? heatPlaneContacts("contact_interfaces" in plane ? plane.contact_interfaces : undefined, plane.nodes.length)
        : { material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: plane.materials ?? payload.materials }),
      nodes: plane.nodes,
      elements: plane.elements,
      ...(structural ? { ...savedPanelEdges(plane), ...savedSelectionSets(plane) } : {}),
    };
  }
  throw new Error("Missing model input for " + kind);
}

export function exportStudyModel(kind: StudyKind, payload: ExportStudyPayload): string {
  return JSON.stringify(studyDocument(kind, payload), null, 2);
}

export function buildStudyModelPayload(kind: StudyKind, payload: ExportStudyPayload): Record<string, unknown> {
  // Snapshot only JSON fields. Do not allocate an indented download for an in-memory save.
  return JSON.parse(JSON.stringify(studyDocument(kind, payload))) as Record<string, unknown>;
}

type EditorSnapshot = StudyModelInputs & {
  loadedModelName: string;
  activeMaterial: string;
  parametric: { youngsModulusGpa: number };
};

export function serializeCurrentModel(source: EditorSnapshot, round: (value: number) => number): Record<string, unknown> {
  const { kind, slot, model } = selectStudyModel(source);
  let youngsModulusGpa = 0;
  if (kind === "axial_bar_1d") {
    youngsModulusGpa = model.youngs_modulus_gpa;
  } else {
    const first = model.elements[0];
    if (first && "youngs_modulus" in first) {
      const gpa = first.youngs_modulus / 1e9;
      youngsModulusGpa = kind === "truss_2d" || kind === "plane_triangle_2d" || kind === "plane_quad_2d"
        ? gpa : round(gpa);
    } else if (kind === "truss_2d") {
      youngsModulusGpa = source.parametric.youngsModulusGpa;
    }
  }
  return buildStudyModelPayload(kind, {
    name: source.loadedModelName,
    material: source.activeMaterial,
    youngsModulusGpa,
    [slot]: model,
  });
}

export function exportProjectBundle(payload: {
  lese?: import("../projects/project-lese").ProjectLese;
  solidFaceCase?: import("./solid-face-case").SolidFaceCase | null;
  project: ProjectRecord;
  models: ModelRecord[];
  modelVersions: ModelVersionRecord[];
  activeModelId?: string | null;
  activeVersionId?: string | null;
  workspaceSnapshot?: Record<string, unknown> | null;
  automationPresets?: WorkbenchMacroPresetRecord[];
  snippetPresets?: WorkbenchScriptSnippetPresetRecord[];
  storeManifest?: WorkspaceStoreManifest | null;
  assetCatalog?: ProjectAssetMetaRecord[];
  assetReferences?: ProjectAssetReferenceRecord[];
  jobs?: JobState[];
  results?: JobResultRecord[];
}, format: "pretty" | "compact" = "pretty"): string {
  return JSON.stringify(
    {
      project_schema_version: PROJECT_SCHEMA_VERSION,
      exported_at: new Date().toISOString(),
      project_file_manifest: defaultProjectFileManifest(),
      // Library responses also embed children. Only the top-level records own these snapshots.
      project: { ...payload.project, models: undefined },
      ...(payload.lese?.scripts.length ? { lese: payload.lese } : {}),
      models: payload.models.map(model => ({ ...model, versions: undefined })),
      model_versions: payload.modelVersions,
      active_model_id: payload.activeModelId ?? null,
      active_version_id: payload.activeVersionId ?? null,
      workspace_snapshot: payload.workspaceSnapshot ?? null,
      ...(payload.solidFaceCase ? { solid_face_case: payload.solidFaceCase } : {}),
      automation_presets: payload.automationPresets ?? [],
      snippet_presets: payload.snippetPresets ?? [],
      store_manifest: payload.storeManifest ?? null,
      asset_catalog: payload.assetCatalog ?? [],
      asset_references: payload.assetReferences ?? [],
      jobs: payload.jobs ?? [],
      results: payload.results ?? [],
    },
    null,
    format === "pretty" ? 2 : undefined,
  );
}
