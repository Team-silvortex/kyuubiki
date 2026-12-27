"use client";

import {
  buildWorkbenchHotspotData,
  buildWorkbenchSecurityUi,
  buildWorkbenchSelectionData,
} from "@/components/workbench/workbench-inspector-derived";
import { planeFieldLabel, planeFieldLegend, planeFieldMax } from "./workbench-plane-field";
import { lineResultFieldValue } from "@/components/workbench/workbench-result-helpers";

export function buildWorkbenchResultDerivedData(props: Record<string, any>) {
  const {
    t,
    isHeatPlane,
    isSpring,
    isThermalBar,
    isThermalTruss2d,
    isThermalTruss3d,
    isBeam,
    isTorsion,
    isFrameLike,
    isThermalFrame,
    isThermalBeam,
    planeElements,
    planeResultField,
    displayTrussElements,
    activeLineResultField,
    selectedElement,
    planeHotspotLimit,
    selectedNode,
    displayTrussNodes,
    displayTruss3dNodes,
    displayTruss3dElements,
    planeNodes,
    thermalFrameModel,
    thermalFrameResult,
    frameModel,
    frameResult,
    thermalBeamModel,
    thermalBeamResult,
    beamModel,
    beamResult,
    torsionModel,
    torsionResult,
    isHeatBar,
    heatBarModel,
    heatBarResult,
    thermalBarModel,
    thermalBarResult,
    activeSpringModel,
    trussDiagnostics,
    language,
  } = props;

  const planeResultFieldMax = planeFieldMax(planeElements, planeResultField);

  const beam = isThermalBeam ? thermalBeamResult : beamResult;
  // The colour scale is the same on the clamped and free-end pages.
  const reference = activeLineResultField === "max_bending_stress" ? beam?.max_stress
    : activeLineResultField === "moment" ? beam?.max_moment : 0;
  let frameResultFieldMax = isBeam && Number.isFinite(reference) ? Math.abs(reference) : 0;
  for (const element of displayTrussElements) {
    frameResultFieldMax = Math.max(frameResultFieldMax, lineResultFieldValue(element, activeLineResultField));
  }

  const planeResultFieldLabel = planeFieldLabel(t, planeResultField);
  const planeLegendText = planeFieldLegend(t, planeResultField);

  const frameResultFieldLabel =
    activeLineResultField === "average_temperature_delta"
      ? t.temperatureDelta
      : activeLineResultField === "temperature_gradient_y"
        ? t.temperatureGradientY
        : activeLineResultField === "thermal_curvature"
          ? t.thermalCurvature
          : activeLineResultField === "axial_stress"
            ? isSpring || isThermalBar || isThermalTruss2d || isThermalTruss3d
              ? t.axialForce
              : t.stress
            : activeLineResultField === "shear_force"
              ? t.shearForce
              : activeLineResultField === "max_bending_stress"
                ? isTorsion
                  ? t.torsionStress
                  : t.bendingStress
                : activeLineResultField === "moment"
                  ? isTorsion
                    ? t.maxTorque
                    : t.maxMoment
                  : t.combinedStress;

  const frameLegendText = frameResultFieldLabel;
  const truss3dResultFieldLabel = isSpring ? t.axialForce : t.stress;
  const truss3dLegendText = truss3dResultFieldLabel;

  const frameTreeValueLabel =
    activeLineResultField === "average_temperature_delta"
      ? t.temperatureDelta
      : activeLineResultField === "temperature_gradient_y"
        ? t.temperatureGradientY
        : activeLineResultField === "thermal_curvature"
          ? t.thermalCurvature
          : activeLineResultField === "axial_stress"
            ? isSpring || isThermalBar || isThermalTruss2d || isThermalTruss3d
              ? t.axialForce
              : t.stress
            : activeLineResultField === "shear_force"
              ? t.shearForce
              : activeLineResultField === "max_bending_stress"
                ? isTorsion
                  ? t.torsionStress
                  : t.bendingStress
                : activeLineResultField === "moment"
                  ? isTorsion
                    ? t.maxTorque
                    : t.maxMoment
                  : t.combinedStress;

  const {
    planeHotspotElements,
    planeThermalRows,
    frameHotspotElements,
    frameForceRows,
  } = buildWorkbenchHotspotData({
    isHeatPlane,
    isThermalFrame,
    isSpring,
    isThermalBar,
    isThermalTruss2d,
    isThermalTruss3d,
    isTorsion,
    isBeam,
    planeElements,
    planeResultField,
    displayTrussElements,
    activeLineResultField,
    selectedElement,
    planeHotspotLimit,
  });

  const selectionData = buildWorkbenchSelectionData({
    selectedNode,
    selectedElement,
    displayTrussNodes,
    displayTrussElements,
    displayTruss3dNodes,
    displayTruss3dElements,
    planeNodes,
    planeElements,
    isThermalFrame,
    thermalFrameModel,
    thermalFrameResult,
    frameModel,
    frameResult,
    isThermalBeam,
    thermalBeamModel,
    thermalBeamResult,
    beamModel,
    beamResult,
    torsionModel,
    torsionResult,
    isHeatBar,
    heatBarModel,
    heatBarResult,
    thermalBarModel,
    thermalBarResult,
    activeSpringModel,
  });

  const selectedNodeIssues =
    selectedNode !== null && trussDiagnostics ? trussDiagnostics.nodeIssues[selectedNode] ?? [] : [];

  const securityUi = buildWorkbenchSecurityUi(t);

  return {
    planeResultFieldMax,
    frameResultFieldMax,
    planeResultFieldLabel,
    planeLegendText,
    frameResultFieldLabel,
    frameLegendText,
    truss3dResultFieldLabel,
    truss3dLegendText,
    frameTreeValueLabel,
    planeHotspotElements,
    planeThermalRows,
    frameHotspotElements,
    frameForceRows,
    ...selectionData,
    selectedNodeIssues,
    securityUi,
  };
}
