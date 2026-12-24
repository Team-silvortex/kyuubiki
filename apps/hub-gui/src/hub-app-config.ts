export const HUB_RECENTS_KEY = "kyuubiki.hub.recents.v1";
export const HUB_WORKLOAD_LIBRARY_KEY = "kyuubiki.hub.workloads.v1";
export const HUB_ASSISTANT_SETTINGS_KEY = "kyuubiki.hub.assistant.settings.v1";
export const HUB_ASSISTANT_LEGACY_SECRETS_KEY = "kyuubiki.hub.assistant.secrets.v1";
export const HUB_ASSISTANT_AUDIT_KEY = "kyuubiki.hub.assistant.audit.v1";
export const HUB_ASSISTANT_TRUSTED_HOSTS_KEY = "kyuubiki.hub.assistant.trusted-hosts.v1";
export const HUB_REMOTE_TRUSTED_HOSTS_KEY = "kyuubiki.hub.remote-trusted-hosts.v1";
export const HUB_HOT_LOG_SETTINGS_KEY = "kyuubiki.hub.hot-log-settings.v1";
export const HUB_RUNTIME_LOG_SETTINGS_KEY = "kyuubiki.hub.runtime-log-settings.v1";
export const HUB_DENSITY_SETTINGS_KEY = "kyuubiki.hub.density-settings.v1";

export const HUB_RECENTS_LIMIT = 6;
export const HUB_ACTION_HISTORY_LIMIT = 8;
export const HUB_ASSISTANT_AUDIT_LIMIT = 16;
export const HUB_WORKLOAD_LIBRARY_LIMIT = 32;
export const HUB_HOT_LOG_POLL_MS = 4000;

export type HubActionRisk = "low" | "sensitive" | "high";

export type HubAssistantAction = {
  id: string;
  summary: string;
  payloadExample: Record<string, unknown>;
};

export const PROJECT_ACTION_LABELS: Record<string, string> = {
  "project create": "project-create",
  "project inspect": "project-inspect",
  "project validate": "project-validate",
  "project normalize": "project-normalize",
  "project unpack": "project-unpack",
  "project pack": "project-pack",
  "project diff": "project-diff",
};

export const HUB_DIRECT_ACTION_RISK: Record<string, HubActionRisk> = {
  "open-installer": "sensitive",
  "workload-clear-library": "sensitive",
  "start-local": "sensitive",
  "start-cloud": "sensitive",
  "start-distributed": "sensitive",
  "restart-local": "sensitive",
  "stop-stack": "sensitive",
  "hot-start-local": "sensitive",
  "hot-start-cloud": "sensitive",
  "hot-start-distributed": "sensitive",
  "hot-stop": "sensitive",
  "project-create": "sensitive",
  "project-normalize": "sensitive",
  "project-unpack": "sensitive",
  "project-pack": "high",
};

// A model can suggest an ID and its public parameters, never a desktop command.
// Local authorization, Lese bindings and dispatch share this same catalog.
type PlanBinding = HubAssistantAction & {
  risk: HubActionRisk;
  command?: string;
  note?: string;
  bundle?: boolean;
};

const bindings: PlanBinding[] = [
  { id: "hub/focusSection", risk: "low", payloadExample: { section: "projects" },
    summary: "Focus a Hub section: projects, runtimes, deploy, observe or tools." },
  { id: "installer/showServices", risk: "low", payloadExample: {},
    summary: "Show Installer Services and wait until the page is visible. Does not start services." },
  { id: "workbench/selectProject", risk: "sensitive", payloadExample: { projectId: "existing-project-id" },
    summary: "Open a known existing project in Workbench and wait for the selected project ID. Use only the exact ID supplied by the user." },
  { id: "hub/openWorkbench", risk: "low", payloadExample: {},
    summary: "Open the Workbench desktop shell.",
    command: "open-workbench", note: "opened Workbench shell" },
  { id: "hub/openInstaller", risk: "sensitive", payloadExample: {},
    summary: "Open Installer only. Does not stage, build, verify or start services.",
    command: "open-installer", note: "opened Installer shell" },
  { id: "hub/openDocsIndex", risk: "low", payloadExample: {},
    summary: "Open the Hub documentation index.",
    command: "open-docs-index", note: "opened docs index" },
  { id: "hub/openCurrentLineDoc", risk: "low", payloadExample: {},
    summary: "Open the current-line document.",
    command: "open-current-line-doc", note: "opened current-line document" },
  { id: "hub/openOperationsDoc", risk: "low", payloadExample: {},
    summary: "Open the operations guide.",
    command: "open-operations-doc", note: "opened operations guide" },
  { id: "hub/openTroubleshootingDoc", risk: "low", payloadExample: {},
    summary: "Open the troubleshooting guide.",
    command: "open-troubleshooting-doc", note: "opened troubleshooting guide" },
  { id: "hub/startLocal", risk: "sensitive", payloadExample: {},
    summary: "Start the local stack.",
    command: "start-local", note: "started local stack" },
  { id: "hub/validateEnv", risk: "low", payloadExample: {},
    summary: "Validate the desktop environment.",
    command: "validate-env", note: "validated environment" },
  { id: "hub/setBundleContext", risk: "low", payloadExample: { path: "", comparePath: "", out: "" },
    summary: "Fill Hub bundle path inputs." },
  { id: "hub/projectCreate", risk: "sensitive", payloadExample: { path: "" },
    summary: "Create a project bundle and make it the active bundle.",
    command: "project-create", note: "created project bundle and activated its path", bundle: true },
  { id: "hub/projectInspect", risk: "low", payloadExample: { path: "" },
    summary: "Inspect the selected project bundle.",
    command: "project-inspect", note: "inspected project bundle", bundle: true },
  { id: "hub/projectValidate", risk: "low", payloadExample: { path: "" },
    summary: "Validate the selected project bundle.",
    command: "project-validate", note: "validated project bundle", bundle: true },
  { id: "hub/projectNormalize", risk: "sensitive", payloadExample: { path: "", out: "" },
    summary: "Normalize the selected project bundle.",
    command: "project-normalize", note: "normalized project bundle", bundle: true },
  { id: "hub/projectUnpack", risk: "sensitive", payloadExample: { path: "", out: "" },
    summary: "Unpack the selected project bundle.",
    command: "project-unpack", note: "unpacked project bundle", bundle: true },
  { id: "hub/projectPack", risk: "high", payloadExample: { path: "", out: "" },
    summary: "Pack a project directory into a bundle.",
    command: "project-pack", note: "packed project bundle", bundle: true },
  { id: "hub/projectDiff", risk: "low", payloadExample: { leftPath: "", rightPath: "" },
    summary: "Diff two project bundles.",
    command: "project-diff", note: "diffed project bundles", bundle: true },
];

const byId = new Map(bindings.map(binding => {
  const control = binding.id.replace("/", "_").replace(/[A-Z]/g, ch => "_" + ch.toLowerCase());
  return [binding.id, Object.freeze({ ...binding, control })] as const;
}));

export const hubActionBinding = (id: string) => byId.get(id);
export const HUB_ASSISTANT_ACTIONS = Object.freeze(bindings.map(({id, summary, payloadExample}) =>
  Object.freeze({id, summary, payloadExample: Object.freeze(payloadExample)})));

export const HUB_DENSITY_DEFAULTS: Record<string, boolean> = {
  "projects-workflow": false,
  "runtimes-remote-targets": true,
  "deploy-suggested-flow": true,
  "tools-output": true,
  "side-current-mode": false,
};
