"use client";

import { useMemo } from "react";

import { buildWorkbenchStudySidebarData } from "@/components/workbench/workbench-study-sidebar-data";
import { createStudyKindResetHandlers } from "@/components/workbench/workbench-study-kind-controller";
import { buildThermalBarFromHeatResult, buildThermalPlaneTriangleFromHeatResult, buildThermalPlaneQuadFromHeatResult } from "./workbench-heat-thermo-projection";
import type { WorkbenchStudyKind } from "@/lib/workbench/history";
import {
  projectElectrostaticPlaneQuadResultToHeatModel,
  projectElectrostaticPlaneTriangleResultToHeatModel,
} from "@/components/workbench/workbench-electrostatic-heat-projection";
import {
  buildStudyDomainOptions,
  buildStudyKindOptionGroups,
  classifyStudyKindFamily,
} from "@/lib/workbench/view-models";

import { hasQuadCells, isElectrostaticPanel } from "@/lib/models/panel-input-kind";
import { localMaterialLabel } from "./workbench-result-helpers";
import { fixed } from "@/lib/workbench/helpers";
import type { StudyPanelTab } from "./workbench-types";
import type { WorkbenchRootState } from "./workbench-root-state";
import type { useWorkbenchStudyResultDerived } from "./workbench-study-result-derived";

type StudyShellProps = {
  workspaceState: WorkbenchRootState["workspaceState"];
  shellState: Pick<WorkbenchRootState["shellState"], "language" | "applyLanguagePreference" | "t">;
  studyResultDerived: ReturnType<typeof useWorkbenchStudyResultDerived>;
  recordHistory: (label: string) => void;
  openWorkspaceStudy: (tab?: StudyPanelTab) => void;
};

export function useWorkbenchStudyShellController(props: StudyShellProps) {
  const studyKindOptionGroups = buildStudyKindOptionGroups({
    kinds: props.shellState.t.kinds,
    domains: props.shellState.t.studyDomains,
    families: props.shellState.t.studyFamilies,
  });
  const studyDomainOptions = buildStudyDomainOptions(props.shellState.t.studyDomains);
  const currentStudyFamily = classifyStudyKindFamily(props.workspaceState.studyKind);
  const currentStudyFamilyLabel = props.shellState.t.studyFamilies[currentStudyFamily];
  const currentStudyFamilyHint = props.shellState.t.familyHints[currentStudyFamily];

  const { thermalIntentValue, thermalBoundaryValue, studySummaryRows, studyControlsRows, truss3dTreeRows } =
    buildWorkbenchStudySidebarData({
      t: props.shellState.t,
      language: props.shellState.language,
      studyKind: props.workspaceState.studyKind,
      loadedModelName: props.workspaceState.loadedModelName,
      activeMaterial: props.workspaceState.activeMaterial,
      localMaterialLabel,
      fixed,
      isAxial: props.studyResultDerived.isAxial,
      isSpring: props.studyResultDerived.isSpring,
      isSpring1d: props.studyResultDerived.isSpring1d,
      isSpring2d: props.studyResultDerived.isSpring2d,
      isSpring3d: props.studyResultDerived.isSpring3d,
      isBeam: props.studyResultDerived.isBeam,
      isTorsion: props.studyResultDerived.isTorsion,
      isTruss: props.studyResultDerived.isTruss,
      isTruss3d: props.studyResultDerived.isTruss3d,
      isFrameLike: props.studyResultDerived.isFrameLike,
      isFrame: props.studyResultDerived.isFrame,
      isPlane: props.studyResultDerived.isPlane,
      isHeatBar: props.studyResultDerived.isHeatBar,
      isHeatPlane: props.studyResultDerived.isHeatPlane,
      isHeatPlaneTriangle: props.studyResultDerived.isHeatPlaneTriangle,
      isHeatPlaneQuad: props.studyResultDerived.isHeatPlaneQuad,
      isThermal: props.studyResultDerived.isThermal,
      isThermalBar: props.studyResultDerived.isThermalBar,
      isThermalBeam: props.studyResultDerived.isThermalBeam,
      isThermalFrame: props.studyResultDerived.isThermalFrame,
      isThermalTruss2d: props.studyResultDerived.isThermalTruss2d,
      isThermalPlaneTriangle: props.studyResultDerived.isThermalPlaneTriangle,
      isThermalPlaneQuad: props.studyResultDerived.isThermalPlaneQuad,
      axialForm: props.workspaceState.axialForm,
      heatBarModel: props.workspaceState.heatBarModel,
      heatPlaneModel: props.workspaceState.heatPlaneModel,
      thermalBarModel: props.workspaceState.thermalBarModel,
      thermalBeamModel: props.workspaceState.thermalBeamModel,
      thermalFrameModel: props.workspaceState.thermalFrameModel,
      thermalTrussModel: props.workspaceState.thermalTrussModel,
      thermalTruss3dModel: props.workspaceState.thermalTruss3dModel,
      springModel: props.workspaceState.springModel,
      spring2dModel: props.workspaceState.spring2dModel,
      spring3dModel: props.workspaceState.spring3dModel,
      beamModel: props.workspaceState.beamModel,
      torsionModel: props.workspaceState.torsionModel,
      trussModel: props.workspaceState.trussModel,
      truss3dModel: props.workspaceState.truss3dModel,
      frameModel: props.workspaceState.frameModel,
      activePlaneInputModel: props.studyResultDerived.activePlaneInputModel,
      activeFrameLikeModel: props.studyResultDerived.activeFrameLikeModel,
      displayTruss3dElements: props.studyResultDerived.displayTruss3dElements,
      selectedNode: props.workspaceState.selectedNode,
      selectedTruss3dNodes: props.workspaceState.selectedTruss3dNodes,
      memberDraftNodes: props.workspaceState.memberDraftNodes,
    });

  const studyKindResetHandlers = useMemo(
    () =>
      createStudyKindResetHandlers({
        activeMaterial: props.workspaceState.activeMaterial,
        setPlaneModel: props.workspaceState.setPlaneModel,
        setHeatBarModel: props.workspaceState.setHeatBarModel,
        setHeatPlaneModel: props.workspaceState.setHeatPlaneModel,
        setThermalBarModel: props.workspaceState.setThermalBarModel,
        setThermalBeamModel: props.workspaceState.setThermalBeamModel,
        setThermalFrameModel: props.workspaceState.setThermalFrameModel,
        setThermalTrussModel: props.workspaceState.setThermalTrussModel,
        setThermalTruss3dModel: props.workspaceState.setThermalTruss3dModel,
        setSpringModel: props.workspaceState.setSpringModel,
        setSpring2dModel: props.workspaceState.setSpring2dModel,
        setSpring3dModel: props.workspaceState.setSpring3dModel,
        setBeamModel: props.workspaceState.setBeamModel,
        setTorsionModel: props.workspaceState.setTorsionModel,
        setFrameModel: props.workspaceState.setFrameModel,
        setPlaneResultField: props.workspaceState.setPlaneResultField,
      }),
    [props.workspaceState.activeMaterial],
  );

  const canProjectHeatToThermo =
    (props.workspaceState.studyKind === "heat_bar_1d" && Boolean(props.studyResultDerived.heatBarResult)) ||
    (props.workspaceState.studyKind === "heat_plane_triangle_2d" &&
      Boolean(props.studyResultDerived.heatPlaneTriangleResult)) ||
    (props.workspaceState.studyKind === "heat_plane_quad_2d" && Boolean(props.studyResultDerived.heatPlaneQuadResult));

  const canProjectElectrostaticToHeat =
    props.workspaceState.studyKind === "electrostatic_plane_triangle_2d" ||
    props.workspaceState.studyKind === "electrostatic_plane_quad_2d"
      ? Boolean(props.studyResultDerived.electrostaticPlaneResult)
      : false;

  const electrostaticHeatMessage =
    props.shellState.language === "zh"
      ? "已将电静场结果映射到热传导研究。求解前请检查热边界和热源量级。"
      : props.shellState.language === "ja"
        ? "静電場の結果を熱伝導 study に投影しました。求解前に熱境界と熱源スケールを確認してください。"
        : "Mapped the electrostatic field result into a heat-conduction study. Review thermal boundaries and heat-load scale before solving.";

  function commitProjection(kind: WorkbenchStudyKind, applyModel: () => void, label: string, message: string) {
    props.recordHistory(label);
    props.workspaceState.projectContext.begin();
    props.workspaceState.projectContext.update({ projectId: props.workspaceState.selectedProjectId, modelId: null, versionId: null });
    props.workspaceState.resetActiveResult();
    props.workspaceState.setSelectedModelId(null);
    props.workspaceState.setSelectedVersionId(null);
    props.workspaceState.setModelVersions([]);
    applyModel();
    props.workspaceState.setStudyKind(kind);
    props.openWorkspaceStudy("controls");
    props.workspaceState.setMessage(message);
    return kind;
  }

  const projectElectrostaticToHeatStudy = () => {
    const { planeModel, heatPlaneModel, studyKind } = props.workspaceState;
    const { electrostaticPlaneTriangleResult, electrostaticPlaneQuadResult } = props.studyResultDerived;
    if (!isElectrostaticPanel(planeModel)) return null;
    if (studyKind === "electrostatic_plane_triangle_2d" && electrostaticPlaneTriangleResult && !hasQuadCells(planeModel)) {
      const model = projectElectrostaticPlaneTriangleResultToHeatModel(
        electrostaticPlaneTriangleResult, hasQuadCells(heatPlaneModel) ? undefined : heatPlaneModel, undefined, planeModel,
      );
      return commitProjection("heat_plane_triangle_2d", () => {
        props.workspaceState.setHeatPlaneModel(model);
        props.workspaceState.setPlaneResultField("average_temperature");
      }, "Mapped electrostatic result into heat study", electrostaticHeatMessage);
    }

    if (studyKind === "electrostatic_plane_quad_2d" && electrostaticPlaneQuadResult && hasQuadCells(planeModel)) {
      const model = projectElectrostaticPlaneQuadResultToHeatModel(
        electrostaticPlaneQuadResult, hasQuadCells(heatPlaneModel) ? heatPlaneModel : undefined, undefined, planeModel,
      );
      return commitProjection("heat_plane_quad_2d", () => {
        props.workspaceState.setHeatPlaneModel(model);
        props.workspaceState.setPlaneResultField("average_temperature");
      }, "Mapped electrostatic result into heat study", electrostaticHeatMessage);
    }

    return null;
  };

  const projectHeatToThermoStudy = () => {
    if (props.workspaceState.studyKind === "heat_bar_1d" && props.studyResultDerived.heatBarResult) {
      const model = buildThermalBarFromHeatResult(
        props.workspaceState.heatBarModel, props.studyResultDerived.heatBarResult, props.workspaceState.thermalBarModel,
      );
      return commitProjection("thermal_bar_1d", () => props.workspaceState.setThermalBarModel(model),
        props.shellState.t.projectHeatToThermoAction, props.shellState.t.projectedHeatToThermo);
    }

    if (props.workspaceState.studyKind === "heat_plane_triangle_2d" && props.studyResultDerived.heatPlaneTriangleResult && !hasQuadCells(props.workspaceState.heatPlaneModel)) {
      const model = buildThermalPlaneTriangleFromHeatResult(
        props.workspaceState.heatPlaneModel, props.studyResultDerived.heatPlaneTriangleResult,
        props.workspaceState.planeModel, props.workspaceState.activeMaterial,
      );
      return commitProjection("thermal_plane_triangle_2d", () => {
        props.workspaceState.setPlaneModel(model);
        props.workspaceState.setPlaneResultField("average_temperature_delta");
      }, props.shellState.t.projectHeatToThermoAction, props.shellState.t.projectedHeatToThermo);
    }

    if (props.workspaceState.studyKind === "heat_plane_quad_2d" && props.studyResultDerived.heatPlaneQuadResult && hasQuadCells(props.workspaceState.heatPlaneModel)) {
      const model = buildThermalPlaneQuadFromHeatResult(
        props.workspaceState.heatPlaneModel, props.studyResultDerived.heatPlaneQuadResult,
        props.workspaceState.planeModel, props.workspaceState.activeMaterial,
      );
      return commitProjection("thermal_plane_quad_2d", () => {
        props.workspaceState.setPlaneModel(model);
        props.workspaceState.setPlaneResultField("average_temperature_delta");
      }, props.shellState.t.projectHeatToThermoAction, props.shellState.t.projectedHeatToThermo);
    }

    return null;
  };

  const handleLanguageChange = (nextLanguage: typeof props.shellState.language) => {
    void props.shellState.applyLanguagePreference(nextLanguage);
  };

  return {
    canProjectElectrostaticToHeat,
    canProjectHeatToThermo,
    currentStudyFamilyHint,
    currentStudyFamilyLabel,
    handleLanguageChange,
    projectElectrostaticToHeatStudy,
    projectHeatToThermoStudy,
    studyControlsRows,
    studyDomainOptions,
    studyKindOptionGroups,
    studyKindResetHandlers,
    studySummaryRows,
    thermalBoundaryValue,
    thermalIntentValue,
    truss3dTreeRows,
  };
}
