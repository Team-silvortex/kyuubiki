const materialModels = {
  truss_2d: "trussModel", thermal_truss_2d: "thermalTrussModel",
  truss_3d: "truss3dModel", thermal_truss_3d: "thermalTruss3dModel",
  frame_2d: "frameModel", thermal_frame_2d: "thermalFrameModel",
  plane_triangle_2d: "planeModel", plane_quad_2d: "planeModel",
} as const;

export function materialModelKey(study: string) {
  return Object.hasOwn(materialModels, study) ? materialModels[study as keyof typeof materialModels] : null;
}
