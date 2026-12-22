import type { WorkbenchLanguage } from "@/components/workbench/workbench-copy";
import type { WorkflowSurfaceTab } from "@/components/workbench/workflow/workbench-workflow-types";

export type Language = WorkbenchLanguage;
export type Theme = "linen" | "marine" | "graphite";
export type { WorkbenchSidebarSection as SidebarSection } from "@/lib/workbench/history";

export type {
  StudyKind,
  PlaneStudyJobInput,
  HeatPlaneStudyJobInput,
  FrameStudyJobInput,
  ThermalFrameStudyJobInput,
  BeamStudyJobInput,
  ThermalBeamStudyJobInput,
  ThermalBarStudyJobInput,
  HeatBarStudyJobInput,
  ThermalTruss2dStudyJobInput,
  ThermalTruss3dStudyJobInput,
  SpringStudyJobInput,
  Spring2dStudyJobInput,
  Spring3dStudyJobInput,
} from "@/lib/models/modeler-types";

export type LineResultField =
  | "axial_stress"
  | "max_bending_stress"
  | "max_combined_stress"
  | "moment"
  | "shear_force"
  | "average_temperature_delta"
  | "temperature_gradient_y"
  | "thermal_curvature";
export type FrameResultField = Exclude<LineResultField, "shear_force">;
export type BeamResultField = Extract<
  LineResultField,
  "max_bending_stress" | "moment" | "shear_force" | "temperature_gradient_y" | "thermal_curvature"
>;
export type StudyPanelTab = "summary" | "controls";
export type ModelPanelTab = "tools" | "tree";
export type ModelToolsPage = "overview" | "study" | "studio" | "materials" | "generate";
export type LibraryPanelTab = "jobs" | "results" | "models" | "projects" | "samples";
export type WorkflowPanelTab = WorkflowSurfaceTab;
export const IMMERSIVE_TOOL_TABS = ["node", "props", "batch", "study", "save"] as const;
export type ImmersiveToolTab = typeof IMMERSIVE_TOOL_TABS[number];
export type SystemDataTab = "jobs" | "results";
export type SystemPanelTab = "overview" | "config" | "assistant" | "scripts" | "runtime" | "data";
export type AssistantMode = "local" | "llm";
export type SecurityEventWindow = "" | "1h" | "24h" | "7d" | "30d";

export const SECURITY_EVENT_WINDOW_MS: Record<Exclude<SecurityEventWindow, "">, number> = {
  "1h": 60 * 60 * 1_000,
  "24h": 24 * 60 * 60 * 1_000,
  "7d": 7 * 24 * 60 * 60 * 1_000,
  "30d": 30 * 24 * 60 * 60 * 1_000,
};
