"use client";

import { useState, type SetStateAction } from "react";
import { applyPanelModelUpdate } from "@/lib/models/panel-edge";
import { reconcileSections } from "@/lib/workbench/section-library";
import { reconcileSelectionSets, type SetMesh } from "@/lib/workbench/selection-sets";
import { reconcileLoadCases } from "@/lib/workbench/load-cases";
import type { MemberFamily, SectionMesh } from "@/lib/workbench/section-profiles";
import { withWorkbenchFeedbackInvalidation, type WorkbenchFeedback } from "./workbench-feedback";
import {
  defaultAxial,
  defaultBeam1d,
  defaultFrame2d,
  defaultHeatBar1d,
  defaultHeatPlaneTriangle,
  defaultPanelParametric,
  defaultParametric,
  defaultPlaneTriangle,
  defaultSpring1d,
  defaultSpring2d,
  defaultSpring3d,
  defaultThermalBar1d,
  defaultThermalBeam1d,
  defaultThermalFrame2d,
  defaultThermalTruss2d,
  defaultThermalTruss3d,
  defaultTorsion1d,
  defaultTruss,
  defaultTruss3d,
  type AxialFormState,
} from "@/components/workbench/workbench-defaults";
import type { StudyKind } from "./workbench-types";
import type { Truss2dJobInput, Truss3dJobInput } from "@/lib/api";
import type {
  BeamStudyJobInput,
  FrameStudyJobInput,
  HeatBarStudyJobInput,
  HeatPlaneStudyJobInput,
  PlaneStudyJobInput,
  Spring2dStudyJobInput,
  Spring3dStudyJobInput,
  SpringStudyJobInput,
  ThermalBarStudyJobInput,
  ThermalBeamStudyJobInput,
  ThermalFrameStudyJobInput,
  ThermalTruss2dStudyJobInput,
  ThermalTruss3dStudyJobInput,
} from "@/components/workbench/workbench-types";
import type { ParametricPanelConfig, ParametricTrussConfig } from "@/lib/models";

function useSectionModel<T extends SectionMesh & SetMesh>(initial: T, family: MemberFamily) {
  const [model, setModel] = useState(initial);
  const [edit] = useState(() => (update: SetStateAction<T>) => {
    setModel(previous => {
      const next = typeof update === "function" ? update(previous) : update;
      const updated = reconcileSelectionSets(previous, reconcileSections(previous, next, family));
      return reconcileLoadCases(previous, updated);
    });
  });
  return [model, edit] as const;
}

export function useWorkbenchStudyInputs(feedback: WorkbenchFeedback) {
  const [studyKind, setStudyKind] = useState<StudyKind>("axial_bar_1d");
  const [axialForm, setAxialForm] = useState<AxialFormState>(defaultAxial);
  const [heatBarModel, setHeatBarModel] = useState<HeatBarStudyJobInput>(defaultHeatBar1d);
  const [heatPlaneModel, setHeatPlaneModel] = useState<HeatPlaneStudyJobInput>(defaultHeatPlaneTriangle);
  const [thermalBarModel, setThermalBarModel] = useState<ThermalBarStudyJobInput>(defaultThermalBar1d);
  const [thermalBeamModel, setThermalBeamModel] = useSectionModel<ThermalBeamStudyJobInput>(defaultThermalBeam1d, "thermalBeam");
  const [thermalFrameModel, setThermalFrameModel] = useSectionModel<ThermalFrameStudyJobInput>(defaultThermalFrame2d, "thermalFrame");
  const [thermalTrussModel, setThermalTrussModel] = useSectionModel<ThermalTruss2dStudyJobInput>(defaultThermalTruss2d, "truss");
  const [trussModel, setTrussModel] = useSectionModel<Truss2dJobInput>(defaultTruss, "truss");
  const [thermalTruss3dModel, setThermalTruss3dModel] =
    useSectionModel<ThermalTruss3dStudyJobInput>(defaultThermalTruss3d, "truss");
  const [truss3dModel, setTruss3dModel] = useSectionModel<Truss3dJobInput>(defaultTruss3d, "truss");
  const [planeModel, setRawPlaneModel] = useState<PlaneStudyJobInput>(defaultPlaneTriangle);
  const [setPlaneModel] = useState(() => (update: SetStateAction<PlaneStudyJobInput>) => {
    setRawPlaneModel(current => reconcileSelectionSets(current, applyPanelModelUpdate(current, update)));
  });
  const [frameModel, setFrameModel] = useSectionModel<FrameStudyJobInput>(defaultFrame2d, "frame");
  const [beamModel, setBeamModel] = useSectionModel<BeamStudyJobInput>(defaultBeam1d, "beam");
  const [torsionModel, setTorsionModel] = useState(defaultTorsion1d);
  const [springModel, setSpringModel] = useState<SpringStudyJobInput>(defaultSpring1d);
  const [spring2dModel, setSpring2dModel] = useState<Spring2dStudyJobInput>(defaultSpring2d);
  const [spring3dModel, setSpring3dModel] = useState<Spring3dStudyJobInput>(defaultSpring3d);
  const [parametric, setParametric] = useState<ParametricTrussConfig>(defaultParametric);
  const [panelParametric, setPanelParametric] = useState<ParametricPanelConfig>(defaultPanelParametric);
  const [activeMaterial, setRawActiveMaterial] = useState("210");
  const [setActiveMaterial] = useState(() => withWorkbenchFeedbackInvalidation(feedback, setRawActiveMaterial));
  return {
    studyKind, setStudyKind,
    axialForm, setAxialForm,
    heatBarModel, setHeatBarModel,
    heatPlaneModel, setHeatPlaneModel,
    thermalBarModel, setThermalBarModel,
    thermalBeamModel, setThermalBeamModel,
    thermalFrameModel, setThermalFrameModel,
    thermalTrussModel, setThermalTrussModel,
    trussModel, setTrussModel,
    thermalTruss3dModel, setThermalTruss3dModel,
    truss3dModel, setTruss3dModel,
    planeModel, setPlaneModel,
    frameModel, setFrameModel,
    beamModel, setBeamModel,
    torsionModel, setTorsionModel,
    springModel, setSpringModel,
    spring2dModel, setSpring2dModel,
    spring3dModel, setSpring3dModel,
    parametric, setParametric,
    panelParametric, setPanelParametric,
    activeMaterial, setActiveMaterial,
  };
}

export type WorkbenchStudyInputs = ReturnType<typeof useWorkbenchStudyInputs>;
