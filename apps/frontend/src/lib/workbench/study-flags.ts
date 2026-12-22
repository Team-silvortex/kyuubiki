export function isSpatialStudy(kind: string) {
  return kind === "truss_3d" || kind === "thermal_truss_3d" || kind === "spring_3d";
}

export function buildWorkbenchStudyFlags(studyKind: string) {
  const isAxial = studyKind === "axial_bar_1d";
  const isHeatBar = studyKind === "heat_bar_1d";
  const isElectrostaticPlaneTriangle = studyKind === "electrostatic_plane_triangle_2d";
  const isElectrostaticPlaneQuad = studyKind === "electrostatic_plane_quad_2d";
  const isHeatPlaneTriangle = studyKind === "heat_plane_triangle_2d";
  const isHeatPlaneQuad = studyKind === "heat_plane_quad_2d";
  const isHeatPlane = isHeatPlaneTriangle || isHeatPlaneQuad;
  const isElectrostaticPlane = isElectrostaticPlaneTriangle || isElectrostaticPlaneQuad;
  const isThermalBar = studyKind === "thermal_bar_1d";
  const isThermalBeam = studyKind === "thermal_beam_1d";
  const isThermalFrame = studyKind === "thermal_frame_2d";
  const isThermalTruss2d = studyKind === "thermal_truss_2d";
  const isThermalTruss3d = studyKind === "thermal_truss_3d";
  const isThermalPlaneTriangle = studyKind === "thermal_plane_triangle_2d";
  const isThermalPlaneQuad = studyKind === "thermal_plane_quad_2d";
  const isThermal = isThermalBar || isThermalTruss2d || isThermalTruss3d;
  const isSpring1d = studyKind === "spring_1d";
  const isSpring2d = studyKind === "spring_2d";
  const isSpring3d = studyKind === "spring_3d";
  const isSpring = isSpring1d || isSpring2d || isSpring3d;
  const isBeam = studyKind === "beam_1d" || isThermalBeam;
  const isTorsion = studyKind === "torsion_1d";
  const isTruss = studyKind === "truss_2d" || isThermalTruss2d;
  const isTruss3d = isSpatialStudy(studyKind);
  const isFrame = studyKind === "frame_2d";
  const isFrameLike = isFrame || isThermalFrame;
  const isPlane =
    isHeatPlane ||
    isElectrostaticPlane ||
    studyKind === "plane_triangle_2d" ||
    studyKind === "plane_quad_2d" ||
    isThermalPlaneTriangle ||
    isThermalPlaneQuad;

  return {
    isAxial,
    isHeatBar,
    isElectrostaticPlaneTriangle,
    isElectrostaticPlaneQuad,
    isElectrostaticPlane,
    isHeatPlaneTriangle,
    isHeatPlaneQuad,
    isHeatPlane,
    isThermalBar,
    isThermalBeam,
    isThermalFrame,
    isThermalTruss2d,
    isThermalTruss3d,
    isThermalPlaneTriangle,
    isThermalPlaneQuad,
    isThermal,
    isSpring1d,
    isSpring2d,
    isSpring3d,
    isSpring,
    isBeam,
    isTorsion,
    isTruss,
    isTruss3d,
    isFrame,
    isFrameLike,
    isPlane,
  };
}
