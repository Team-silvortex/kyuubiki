import type {
  AxialBarJobInput,
  Beam1dJobInput,
  ElectrostaticPlaneQuad2dJobInput,
  ElectrostaticPlaneTriangle2dJobInput,
  Frame2dJobInput,
  HeatBar1dJobInput,
  HeatPlaneQuad2dJobInput,
  HeatPlaneTriangle2dJobInput,
  JobResultRecord,
  JobState,
  ModelMaterial,
  ModelRecord,
  ModelVersionRecord,
  PlaneQuad2dJobInput,
  PlaneTriangle2dJobInput,
  ResultRecord,
  Spring1dJobInput,
  Spring2dJobInput,
  Spring3dJobInput,
  ThermalBar1dJobInput,
  ThermalBeam1dJobInput,
  ThermalFrame2dJobInput,
  ThermalPlaneQuad2dJobInput,
  ThermalPlaneTriangle2dJobInput,
  ThermalTruss2dJobInput,
  ThermalTruss3dJobInput,
  Torsion1dJobInput,
  Truss2dJobInput,
  Truss3dJobInput,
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
import { MODEL_SCHEMA_VERSION, type StudyKind } from "@/lib/models/modeler-types";

type ExportStudyPayload = {
  name: string;
  material: string;
  youngsModulusGpa: number;
  materials?: ModelMaterial[];
  axial?: AxialBarJobInput;
  truss?: Truss2dJobInput;
  truss3d?: Truss3dJobInput;
  thermalTruss?: ThermalTruss2dJobInput;
  thermalTruss3d?: ThermalTruss3dJobInput;
  plane?:
    | ElectrostaticPlaneTriangle2dJobInput
    | ElectrostaticPlaneQuad2dJobInput
    | PlaneTriangle2dJobInput
    | PlaneQuad2dJobInput
    | ThermalPlaneTriangle2dJobInput
    | ThermalPlaneQuad2dJobInput
    | HeatPlaneTriangle2dJobInput
    | HeatPlaneQuad2dJobInput;
  frame?: Frame2dJobInput;
  thermalFrame?: ThermalFrame2dJobInput;
  beam?: Beam1dJobInput;
  thermalBeam?: ThermalBeam1dJobInput;
  torsion?: Torsion1dJobInput;
  heatBar?: HeatBar1dJobInput;
  thermalBar?: ThermalBar1dJobInput;
  spring?: Spring1dJobInput;
  spring2d?: Spring2dJobInput;
  spring3d?: Spring3dJobInput;
};

function savedMemberData(mesh: SetMesh & Parameters<typeof savedSections>[0]) {
  return { ...savedSections(mesh), ...savedSelectionSets(mesh), ...savedLoadCases(mesh) };
}

export function exportStudyModel(kind: StudyKind, payload: ExportStudyPayload): string {
  const members = kind === "beam_1d" ? payload.beam : kind === "frame_2d" ? payload.frame :
    kind === "truss_2d" ? payload.truss : kind === "truss_3d" ? payload.truss3d :
    kind === "thermal_beam_1d" ? payload.thermalBeam : kind === "thermal_frame_2d" ? payload.thermalFrame :
    kind === "thermal_truss_2d" ? payload.thermalTruss : kind === "thermal_truss_3d" ? payload.thermalTruss3d : null;
  if (members) {
    const stamp = memberMaterialStamp(payload.material, payload.youngsModulusGpa, members.elements,
      members.materials ?? payload.materials);
    payload = { ...payload, ...stamp };
  }
  if (kind === "spring_1d" && payload.spring) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), nodes: payload.spring.nodes, elements: payload.spring.elements }, null, 2);
  }
  if (kind === "spring_2d" && payload.spring2d) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), nodes: payload.spring2d.nodes, elements: payload.spring2d.elements }, null, 2);
  }
  if (kind === "spring_3d" && payload.spring3d) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), nodes: payload.spring3d.nodes, elements: payload.spring3d.elements }, null, 2);
  }
  if (kind === "heat_bar_1d" && payload.heatBar) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), nodes: payload.heatBar.nodes, elements: payload.heatBar.elements }, null, 2);
  }
  if ((kind === "heat_plane_triangle_2d" || kind === "heat_plane_quad_2d" || kind === "electrostatic_plane_triangle_2d" || kind === "electrostatic_plane_quad_2d" || kind === "plane_triangle_2d" || kind === "plane_quad_2d" || kind === "thermal_plane_triangle_2d" || kind === "thermal_plane_quad_2d") && payload.plane) {
    return JSON.stringify({
      kind,
      model_schema_version: MODEL_SCHEMA_VERSION,
      name: payload.name,
      analysis_metadata: buildAnalysisMetadata(kind, payload),
      ...((kind === "heat_plane_triangle_2d" || kind === "heat_plane_quad_2d")
        ? {}
        : { material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.plane.materials ?? payload.materials }),
      nodes: payload.plane.nodes,
      elements: payload.plane.elements,
      ...((kind === "plane_quad_2d" || kind === "plane_triangle_2d") ? { ...savedPanelEdges(payload.plane), ...savedSelectionSets(payload.plane) } : {}),
    }, null, 2);
  }
  if (kind === "truss_2d" && payload.truss) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.truss.materials ?? payload.materials, nodes: payload.truss.nodes, elements: payload.truss.elements, ...savedMemberData(payload.truss) }, null, 2);
  }
  if (kind === "thermal_truss_2d" && payload.thermalTruss) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.thermalTruss.materials ?? payload.materials, nodes: payload.thermalTruss.nodes, elements: payload.thermalTruss.elements, ...savedMemberData(payload.thermalTruss) }, null, 2);
  }
  if (kind === "truss_3d" && payload.truss3d) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.truss3d.materials ?? payload.materials, nodes: payload.truss3d.nodes, elements: payload.truss3d.elements, ...savedMemberData(payload.truss3d) }, null, 2);
  }
  if (kind === "thermal_truss_3d" && payload.thermalTruss3d) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.thermalTruss3d.materials ?? payload.materials, nodes: payload.thermalTruss3d.nodes, elements: payload.thermalTruss3d.elements, ...savedMemberData(payload.thermalTruss3d) }, null, 2);
  }
  if (kind === "frame_2d" && payload.frame) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.frame.materials ?? payload.materials, nodes: payload.frame.nodes, elements: payload.frame.elements, ...savedMemberData(payload.frame) }, null, 2);
  }
  if (kind === "thermal_frame_2d" && payload.thermalFrame) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.thermalFrame.materials ?? payload.materials, nodes: payload.thermalFrame.nodes, elements: payload.thermalFrame.elements, ...savedMemberData(payload.thermalFrame) }, null, 2);
  }
  if (kind === "beam_1d" && payload.beam) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.beam.materials ?? payload.materials, nodes: payload.beam.nodes, elements: payload.beam.elements, ...savedMemberData(payload.beam) }, null, 2);
  }
  if (kind === "thermal_beam_1d" && payload.thermalBeam) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, material: payload.material, youngs_modulus_gpa: payload.youngsModulusGpa, materials: payload.thermalBeam.materials ?? payload.materials, nodes: payload.thermalBeam.nodes, elements: payload.thermalBeam.elements, ...savedMemberData(payload.thermalBeam) }, null, 2);
  }
  if (kind === "torsion_1d" && payload.torsion) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), nodes: payload.torsion.nodes, elements: payload.torsion.elements }, null, 2);
  }
  if (kind === "thermal_bar_1d" && payload.thermalBar) {
    return JSON.stringify({ kind, model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata(kind, payload), nodes: payload.thermalBar.nodes, elements: payload.thermalBar.elements }, null, 2);
  }
  if (payload.axial) {
    return JSON.stringify({ kind: "axial_bar_1d", model_schema_version: MODEL_SCHEMA_VERSION, name: payload.name, analysis_metadata: buildAnalysisMetadata("axial_bar_1d", payload), material: payload.material, length: payload.axial.length, area: payload.axial.area, elements: payload.axial.elements, tip_force: payload.axial.tip_force, youngs_modulus_gpa: payload.youngsModulusGpa }, null, 2);
  }
  return JSON.stringify({}, null, 2);
}

export function buildStudyModelPayload(kind: StudyKind, payload: ExportStudyPayload): Record<string, unknown> {
  return JSON.parse(exportStudyModel(kind, payload)) as Record<string, unknown>;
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
