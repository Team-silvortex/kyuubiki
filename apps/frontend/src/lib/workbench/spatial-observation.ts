// A committed single-view observation. Projection and rendering stay with the UI.
export type CameraState = {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
};

export type ViewPreset = "iso" | "front" | "right" | "top";
export type ProjectionMode = "ortho" | "persp";

export type SpatialObservation = {
  camera: CameraState;
  projection: ProjectionMode;
  orientation: ViewPreset | null;
  selected: readonly number[];
  focusRevision: number;
  resetRevision: number;
  centered(indices: readonly number[]): boolean;
};
