import type { StudyKind } from "../api/study-types";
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
  Torsion1dJobInput,
  Truss2dJobInput,
  Truss3dJobInput,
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

// The editable slots are shared by save and solve. Runtime routing and UI
// actions are deliberately not part of the model contract.
export type StudyModelInputs = {
  axialForm: AxialFormState;
  beamModel: BeamStudyJobInput;
  frameModel: FrameStudyJobInput;
  heatBarModel: HeatBarStudyJobInput;
  heatPlaneModel: HeatPlaneStudyJobInput;
  planeModel: PlaneStudyJobInput;
  spring2dModel: Spring2dStudyJobInput;
  spring3dModel: Spring3dStudyJobInput;
  springModel: SpringStudyJobInput;
  studyKind: StudyKind;
  thermalBarModel: ThermalBarStudyJobInput;
  thermalBeamModel: ThermalBeamStudyJobInput;
  thermalFrameModel: ThermalFrameStudyJobInput;
  thermalTruss3dModel: ThermalTruss3dStudyJobInput;
  thermalTrussModel: ThermalTruss2dStudyJobInput;
  torsionModel: Torsion1dJobInput;
  truss3dModel: Truss3dJobInput;
  trussModel: Truss2dJobInput;
};
