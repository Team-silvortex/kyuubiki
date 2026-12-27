import { memberMaterialStamp } from "./member-material.ts";
import {
  parseAxialBarV1,
  parseBeam1dV1,
  parseHeatBar1dV1,
  parseSpring1dV1,
  parseSpring2dV1,
  parseSpring3dV1,
  parseThermalBar1dV1,
  parseThermalBeam1dV1,
  parseTorsion1dV1,
} from "@/lib/models/model-import-line";
import {
  parseElectrostaticPlaneQuad2dV1,
  parseElectrostaticPlaneTriangle2dV1,
  parseFrame2dV1,
  parseHeatPlaneQuad2dV1,
  parseHeatPlaneTriangle2dV1,
  parsePlaneQuad2dV1,
  parsePlaneTriangle2dV1,
  parseThermalFrame2dV1,
  parseThermalPlaneQuad2dV1,
  parseThermalPlaneTriangle2dV1,
  parseThermalTruss2dV1,
  parseTruss2dV1,
} from "@/lib/models/model-import-planar";
import {
  parseThermalTruss3dV1,
  parseTruss3dV1,
} from "@/lib/models/model-import-spatial";
import { assertImportedModelIntegrity } from "@/lib/models/model-import-integrity";
export type * from "@/lib/models/model-import-types";
import type { ImportedModel } from "@/lib/models/model-import-types";
import { assertSupportedVersion } from "@/lib/models/model-import-utils";
import { restorePanelEdges } from "./panel-edge.ts";
import { restoreSections } from "../workbench/section-library.ts";
import { restoreSelectionSets } from "../workbench/selection-sets.ts";
import { restoreLoadCases } from "../workbench/load-cases.ts";

function parseModelByKind(raw: Record<string, unknown>, kind: string): ImportedModel {
  switch (kind) {
    case "axial_bar_1d":
      return parseAxialBarV1(raw);
    case "electrostatic_plane_triangle_2d":
      return parseElectrostaticPlaneTriangle2dV1(raw);
    case "plane_triangle_2d":
      return parsePlaneTriangle2dV1(raw);
    case "heat_plane_triangle_2d":
      return parseHeatPlaneTriangle2dV1(raw);
    case "thermal_plane_triangle_2d":
      return parseThermalPlaneTriangle2dV1(raw);
    case "electrostatic_plane_quad_2d":
      return parseElectrostaticPlaneQuad2dV1(raw);
    case "plane_quad_2d":
      return parsePlaneQuad2dV1(raw);
    case "heat_plane_quad_2d":
      return parseHeatPlaneQuad2dV1(raw);
    case "thermal_plane_quad_2d":
      return parseThermalPlaneQuad2dV1(raw);
    case "truss_3d":
      return parseTruss3dV1(raw);
    case "thermal_truss_3d":
      return parseThermalTruss3dV1(raw);
    case "frame_2d":
      return parseFrame2dV1(raw);
    case "thermal_frame_2d":
      return parseThermalFrame2dV1(raw);
    case "beam_1d":
      return parseBeam1dV1(raw);
    case "thermal_beam_1d":
      return parseThermalBeam1dV1(raw);
    case "torsion_1d":
      return parseTorsion1dV1(raw);
    case "spring_1d":
      return parseSpring1dV1(raw);
    case "thermal_bar_1d":
      return parseThermalBar1dV1(raw);
    case "heat_bar_1d":
      return parseHeatBar1dV1(raw);
    case "thermal_truss_2d":
      return parseThermalTruss2dV1(raw);
    case "spring_2d":
      return parseSpring2dV1(raw);
    case "spring_3d":
      return parseSpring3dV1(raw);
    case "truss_2d":
      return parseTruss2dV1(raw);
    default:
      throw new Error(`unsupported model kind: ${kind}`);
  }
}

// Reports also use .json, but must never fall through to the legacy untyped bar reader.
const reportFormats = new Set([
  "kyuubiki.beam-mission/v1", "kyuubiki.beam-editor/v1", "kyuubiki.load-case-report/v1",
  "kyuubiki.beam-design-sweep/v1", "kyuubiki.beam-design-envelope/v1",
]);

export class ReportInsteadOfModel extends Error {
  readonly hasNominalModel: boolean;

  constructor(hasNominalModel: boolean) {
    super("Expected a model JSON file, not a study report.");
    this.hasNominalModel = hasNominalModel;
  }
}

export function parsePlaygroundModel(text: string): ImportedModel {
  return parseModelPayload(JSON.parse(text));
}

// SDK records can carry kind on the envelope only. File imports may omit it
// for legacy axial/truss models, but two explicit declarations must agree.
export function parseModelPayload(parsed: unknown, recordKind?: string): ImportedModel {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("model payload must be an object");
  }
  const raw = parsed as Record<string, unknown>;
  if (typeof raw.format === "string" && reportFormats.has(raw.format)) {
    throw new ReportInsteadOfModel(raw.format === "kyuubiki.beam-mission/v1" &&
      Array.isArray(raw.winners) && raw.winners.length > 0 && (raw.progress as { phase?: string } | null)?.phase === "done");
  }
  assertSupportedVersion(raw);

  const hasExplicitKind = Object.prototype.hasOwnProperty.call(raw, "kind");
  if (hasExplicitKind && (typeof raw.kind !== "string" || raw.kind.trim().length === 0)) {
    throw new Error("kind must be a non-empty string");
  }
  if (recordKind !== undefined) {
    if (typeof recordKind !== "string" || !recordKind.trim()) throw new Error("invalid model record kind");
    if (hasExplicitKind && recordKind !== raw.kind) throw new Error("model record kind conflicts with payload kind");
  }
  const kind = recordKind ?? (hasExplicitKind ? raw.kind as string :
    Array.isArray(raw.nodes) || Array.isArray(raw.elements) ? "truss_2d" : "axial_bar_1d");
  if (raw.contact_interfaces !== undefined && kind !== "heat_plane_triangle_2d" && kind !== "heat_plane_quad_2d") {
    throw new Error("contact_interfaces require a heat plane model");
  }

  const imported = assertImportedModelIntegrity(parseModelByKind(raw, kind));
  if (imported.kind === "beam_1d" || imported.kind === "frame_2d" || imported.kind === "truss_2d" ||
      imported.kind === "truss_3d" || imported.kind === "thermal_beam_1d" || imported.kind === "thermal_frame_2d" ||
      imported.kind === "thermal_truss_2d" || imported.kind === "thermal_truss_3d") {
    const stamp = memberMaterialStamp(imported.material, imported.youngsModulusGpa, imported.model.elements, imported.model.materials);
    imported.material = stamp.material;
    imported.youngsModulusGpa = stamp.youngsModulusGpa;
  }
  if (raw.load_cases !== undefined) {
    if (imported.kind !== "truss_2d" && imported.kind !== "truss_3d" && imported.kind !== "frame_2d" &&
        imported.kind !== "beam_1d") {
      throw new Error("load_case:unsupported_study");
    }
    restoreLoadCases(imported.kind, imported.model, raw.load_cases);
  }
  if (raw.selection_sets !== undefined) {
    if (!("model" in imported) || !["truss_2d", "truss_3d", "frame_2d", "beam_1d", "thermal_truss_2d",
      "thermal_truss_3d", "thermal_frame_2d", "thermal_beam_1d", "plane_triangle_2d", "plane_quad_2d"].includes(kind)) {
      throw new Error("selection_set:unsupported_study");
    }
    restoreSelectionSets(imported.model, raw.selection_sets);
  }
  if (raw.section_library !== undefined) {
    if (!("model" in imported)) throw new Error("section_library requires a member model");
    restoreSections(kind, imported.model, raw.section_library);
  }
  if (raw.panel_edge_conditions !== undefined) {
    if (imported.kind !== "plane_triangle_2d" && imported.kind !== "plane_quad_2d") {
      throw new Error("panel_edge_conditions require a structural plane model");
    }
    restorePanelEdges(imported.model, raw.panel_edge_conditions);
  }
  return imported;
}
