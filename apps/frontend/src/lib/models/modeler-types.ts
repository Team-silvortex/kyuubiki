import type {
  Beam1dJobInput,
  ElectrostaticPlaneQuad2dJobInput,
  ElectrostaticPlaneTriangle2dJobInput,
  Frame2dJobInput,
  HeatBar1dJobInput,
  HeatPlaneQuad2dJobInput,
  HeatPlaneTriangle2dJobInput,
  PlaneQuad2dJobInput,
  PlaneTriangle2dJobInput,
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
} from "@/lib/api";

export type ParametricTrussConfig = {
  bays: number;
  span: number;
  height: number;
  area: number;
  youngsModulusGpa: number;
  loadY: number;
};

export type ParametricPanelConfig = {
  width: number;
  height: number;
  divisionsX: number;
  divisionsY: number;
  thickness: number;
  youngsModulusGpa: number;
  poissonRatio: number;
  loadY: number;
};

export type ParametricPanelElementKind = "triangle" | "quad";

export const MODEL_SCHEMA_VERSION = "kyuubiki.model/v1";

export type { StudyKind } from "../api/study-types";

export type AxialFormState = {
  length: number;
  area: number;
  elements: number;
  tipForce: number;
  material: string;
  youngsModulusGpa: number;
};

export type PlaneStudyJobInput =
  | ElectrostaticPlaneTriangle2dJobInput
  | ElectrostaticPlaneQuad2dJobInput
  | PlaneTriangle2dJobInput
  | PlaneQuad2dJobInput
  | ThermalPlaneTriangle2dJobInput
  | ThermalPlaneQuad2dJobInput;
export type HeatPlaneStudyJobInput = HeatPlaneTriangle2dJobInput | HeatPlaneQuad2dJobInput;
export type FrameStudyJobInput = Frame2dJobInput;
export type ThermalFrameStudyJobInput = ThermalFrame2dJobInput;
export type BeamStudyJobInput = Beam1dJobInput;
export type ThermalBeamStudyJobInput = ThermalBeam1dJobInput;
export type ThermalBarStudyJobInput = ThermalBar1dJobInput;
export type HeatBarStudyJobInput = HeatBar1dJobInput;
export type ThermalTruss2dStudyJobInput = ThermalTruss2dJobInput;
export type ThermalTruss3dStudyJobInput = ThermalTruss3dJobInput;
export type SpringStudyJobInput = Spring1dJobInput;
export type Spring2dStudyJobInput = Spring2dJobInput;
export type Spring3dStudyJobInput = Spring3dJobInput;
