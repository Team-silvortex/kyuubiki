import { detectDesktopPlatform } from "./shared/platform.js";
import type { AssistantRuntimeReport } from "./hub-assistant-runtime.js";
import type { controlPlaneMetrics } from "./hub-runtime-snapshot.js";
import {
  loadHubAssistantTrustedHosts,
  loadHubTrustedHosts,
} from "./hub-storage.js";
import {
  HUB_DENSITY_DEFAULTS,
  HUB_REMOTE_TRUSTED_HOSTS_KEY,
} from "./hub-app-config.js";

export type HubPanelGroup = "runtimes" | "deploy" | "observe" | "tools";
export type HubAssistantMode = "local" | "llm";
type PendingLogRead = { service: string; silent: boolean; result: Promise<boolean> };

export type HubState = {
  hostPlatform: string;
  activeSection: string;
  projectsPage: string;
  projectRouteRevision: number;
  panelPages: Record<HubPanelGroup, string>;
  assistantOpen: boolean;
  isBusy: boolean;
  historyFilter: string;
  workloadFilter: string;
  workloadFamilyFilter: string;
  workflowCatalog: unknown[];
  workflowCatalogBusy: boolean;
  assistantMode: HubAssistantMode;
  assistantPlan: Record<string, unknown> | null;
  hotLogRefreshInFlight: PendingLogRead | null;
  runtimeLogRefreshInFlight: PendingLogRead | null;
  controlPlaneMetrics?: ReturnType<typeof controlPlaneMetrics>;
  hotStatus?: string;
  hotMode?: string;
  followingHot?: boolean;
  followingStack?: boolean;
  assistantRuntimeReport: AssistantRuntimeReport | null;
  density: Record<string, boolean>;
  releaseVersion: string;
  releaseCodename: string;
  language: string;
  directMeshRegressionSnapshot: unknown | null;
  directMeshRegressionError: string | null;
  regressionGateReport: unknown | null;
  assistantApiKey: string;
  assistantTrustedHosts: Set<string>;
  remoteTrustedHosts: Set<string>;
};

export type HubWorkloadViewState = Pick<HubState,
  "workloadFilter" | "workloadFamilyFilter" | "activeSection" | "projectsPage" | "projectRouteRevision">;

export function createHubState(): HubState {
  return {
    hostPlatform: detectDesktopPlatform(),
    activeSection: "projects",
    projectsPage: "start",
    projectRouteRevision: 0,
    panelPages: {
      runtimes: "local",
      deploy: "modes",
      observe: "health",
      tools: "packages",
    },
    assistantOpen: false,
    isBusy: false,
    historyFilter: "all",
    workloadFilter: "all",
    workloadFamilyFilter: "all",
    workflowCatalog: [],
    workflowCatalogBusy: false,
    assistantMode: "local",
    assistantPlan: null,
    hotLogRefreshInFlight: null,
    runtimeLogRefreshInFlight: null,
    assistantRuntimeReport: null,
    density: { ...HUB_DENSITY_DEFAULTS },
    releaseVersion: "",
    releaseCodename: "",
    language: "en",
    directMeshRegressionSnapshot: null,
    directMeshRegressionError: null,
    regressionGateReport: null,
    assistantApiKey: "",
    assistantTrustedHosts: loadHubAssistantTrustedHosts(),
    remoteTrustedHosts: loadHubTrustedHosts(HUB_REMOTE_TRUSTED_HOSTS_KEY),
  };
}
