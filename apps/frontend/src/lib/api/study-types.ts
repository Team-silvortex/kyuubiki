// Data only: persisted jobs need their study and recovery identity without
// importing a transport, runtime gateway, or Workbench controller.
export const STUDY_KINDS = Object.freeze([
  "axial_bar_1d",
  "heat_bar_1d",
  "electrostatic_plane_triangle_2d",
  "electrostatic_plane_quad_2d",
  "heat_plane_triangle_2d",
  "heat_plane_quad_2d",
  "thermal_bar_1d",
  "thermal_beam_1d",
  "thermal_frame_2d",
  "thermal_truss_2d",
  "thermal_truss_3d",
  "thermal_plane_triangle_2d",
  "thermal_plane_quad_2d",
  "spring_1d",
  "spring_2d",
  "spring_3d",
  "beam_1d",
  "torsion_1d",
  "truss_2d",
  "truss_3d",
  "plane_triangle_2d",
  "plane_quad_2d",
  "frame_2d",
] as const);

export type StudyKind = (typeof STUDY_KINDS)[number];

// Only the editor's own allowlist is routable. The shared SDK catalog is a
// test-time cross-check, not a runtime dependency or a source of permissions.
export function studyBinding(kind: StudyKind) {
  if (!STUDY_KINDS.includes(kind)) throw new Error("Unsupported study: " + kind);
  if (kind === "axial_bar_1d") {
    return { method: "solve_bar_1d", path: "/api/v1/fem/axial-bar/jobs" } as const;
  }
  return { method: `solve_${kind}`, path: `/api/v1/fem/${kind.replaceAll("_", "-")}/jobs` } as const;
}

export type DurableTaskKind = StudyKind | "operator_task";
export type DurableDirectHandle = { execution_id: string; endpoint: string; store_id?: string };
export type DurableDirectRecoveryHandle = Readonly<DurableDirectHandle & {
  schema_version: "kyuubiki.direct-execution-handle/v1";
  gateway_id: string;
  study_kind: DurableTaskKind;
}>;
