import type {
  FrontendRuntimeMode, ProtocolAgentDescriptor, WorkbenchGovernanceConfig, WorkbenchGovernanceRuntimeDiagnostics,
} from "@/lib/api/runtime-types";

export type { WorkbenchGovernanceConfig, WorkbenchGovernanceRuntimeDiagnostics };

export type WorkbenchGovernanceViolation = "direct_mesh_requires_declared_endpoints";

type WorkbenchGovernedSecrets = {
  controlPlaneApiToken?: string;
  clusterApiToken?: string;
  directMeshApiToken?: string;
};

export type WorkbenchControlSnapshot = {
  frontendRuntimeMode: FrontendRuntimeMode;
  directMeshEndpointsText: string;
  credentials: Pick<WorkbenchGovernanceConfig["connectivity"],
    "controlPlaneTokenConfigured" | "clusterTokenConfigured" | "directMeshTokenConfigured">;
};

// Diagnostics and handoffs only need presence. A device credential store
// can supply these flags without ever returning a token to the GUI.
export function credentialPresence(input: WorkbenchGovernedSecrets): WorkbenchControlSnapshot["credentials"] {
  return {
    controlPlaneTokenConfigured: asTrimmedText(input.controlPlaneApiToken).length > 0,
    clusterTokenConfigured: asTrimmedText(input.clusterApiToken).length > 0,
    directMeshTokenConfigured: asTrimmedText(input.directMeshApiToken).length > 0,
  };
}

export type WorkbenchGovernanceEnforcementPlan = {
  shouldDowngrade: boolean;
  nextFrontendRuntimeMode: FrontendRuntimeMode;
  reason: string | null;
};

type RuntimeNormalizationResult = {
  frontendRuntimeMode: FrontendRuntimeMode;
  directMeshEndpointsText: string;
  declaredDirectMeshEndpoints: number;
  violation: WorkbenchGovernanceViolation | null;
};

function asTrimmedText(value: string | null | undefined) {
  return typeof value === "string" ? value.trim() : "";
}

function asText(value: string | null | undefined) {
  return typeof value === "string" ? value : "";
}

function countDeclaredDirectMeshEndpoints(value: string | null | undefined) {
  return asText(value)
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean).length;
}

function uniqueNonEmpty(values: Array<string | null | undefined>) {
  return [...new Set(values.map((value) => (typeof value === "string" ? value.trim() : "")).filter(Boolean))];
}

export function resolveWorkbenchAuthorityMode(input: {
  frontendRuntimeMode: FrontendRuntimeMode;
  protocolAgents: readonly ProtocolAgentDescriptor[];
}) {
  const visibleAuthorityModes = uniqueNonEmpty(
    input.protocolAgents.map((agent) => agent.descriptor?.authority?.authority_mode),
  );

  if (visibleAuthorityModes.length === 1) {
    const [authorityMode] = visibleAuthorityModes;
    if (authorityMode === "single_orchestrator" || authorityMode === "offline_mesh") {
      return authorityMode;
    }
  }

  return input.frontendRuntimeMode === "direct_mesh_gui" ? "offline_mesh" : "single_orchestrator";
}

export function normalizeWorkbenchGovernanceRuntime(input: {
  frontendRuntimeMode: FrontendRuntimeMode;
  directMeshEndpointsText: string;
}): RuntimeNormalizationResult {
  const directMeshEndpointsText = asText(input.directMeshEndpointsText);
  const declaredDirectMeshEndpoints = countDeclaredDirectMeshEndpoints(directMeshEndpointsText);
  const violation =
    input.frontendRuntimeMode === "direct_mesh_gui" && declaredDirectMeshEndpoints === 0
      ? "direct_mesh_requires_declared_endpoints"
      : null;

  return {
    frontendRuntimeMode: violation ? "orchestrated_gui" : input.frontendRuntimeMode,
    directMeshEndpointsText,
    declaredDirectMeshEndpoints,
    violation,
  };
}

export function applyWorkbenchGovernancePatch(input: {
  currentFrontendRuntimeMode: FrontendRuntimeMode;
  currentDirectMeshEndpointsText: string;
  nextFrontendRuntimeMode?: FrontendRuntimeMode;
  nextDirectMeshEndpointsText?: string;
}) {
  const mergedRuntimeMode = input.nextFrontendRuntimeMode ?? input.currentFrontendRuntimeMode;
  const mergedDirectMeshEndpointsText =
    input.nextDirectMeshEndpointsText ?? input.currentDirectMeshEndpointsText;

  return normalizeWorkbenchGovernanceRuntime({
    frontendRuntimeMode: mergedRuntimeMode,
    directMeshEndpointsText: mergedDirectMeshEndpointsText,
  });
}

export function validateWorkbenchExecutionGovernance(input: {
  frontendRuntimeMode: FrontendRuntimeMode;
  directMeshEndpointsText: string;
}) {
  const normalized = normalizeWorkbenchGovernanceRuntime(input);

  return {
    ok: normalized.violation === null,
    ...normalized,
  };
}

export function workbenchGovernedAuthSecretKeys(url: string, mode: FrontendRuntimeMode): Array<keyof WorkbenchGovernedSecrets> {
  if (url.startsWith("/api/direct-mesh")) {
    return mode === "direct_mesh_gui" ? ["directMeshApiToken"] : [];
  }

  if (
    url === "/api/v1/agents/register" ||
    /^\/api\/v1\/agents\/[^/]+\/heartbeat$/.test(url) ||
    /^\/api\/v1\/agents\/[^/]+$/.test(url)
  ) {
    return mode === "orchestrated_gui" ? ["clusterApiToken", "controlPlaneApiToken"] : [];
  }

  if (url.startsWith("/api/v1") || url.startsWith("/api/playground") || url === "/api/health") {
    return mode === "orchestrated_gui" ? ["controlPlaneApiToken"] : [];
  }
  return [];
}

export function buildWorkbenchGovernedAuthHeaders(input: {
  url: string;
  frontendRuntimeMode: FrontendRuntimeMode;
  secrets: WorkbenchGovernedSecrets;
}) {
  for (const key of workbenchGovernedAuthSecretKeys(input.url, input.frontendRuntimeMode)) {
    const token = asTrimmedText(input.secrets[key]);
    if (token) return { "x-kyuubiki-token": token };
  }

  return {};
}

export function workbenchRuntimeScope(agents: readonly ProtocolAgentDescriptor[]) {
  const visibleClusterIds = uniqueNonEmpty(agents.map(agent => agent.descriptor?.runtime.cluster_id));
  const visibleRuntimeModes = uniqueNonEmpty(agents.map(agent => agent.descriptor?.runtime.runtime_mode));
  const conflict = visibleClusterIds.length > 1 ? "multi-cluster exposure"
    : visibleRuntimeModes.length > 1 ? "mixed runtime modes" : null;
  return { visibleClusterIds, visibleRuntimeModes, conflict } as const;
}

export function buildWorkbenchGovernanceRuntimeDiagnostics(input: WorkbenchControlSnapshot & {
  protocolAgents: readonly ProtocolAgentDescriptor[];
}) {
  const normalized = normalizeWorkbenchGovernanceRuntime({
    frontendRuntimeMode: input.frontendRuntimeMode,
    directMeshEndpointsText: input.directMeshEndpointsText,
  });
  const { visibleClusterIds, visibleRuntimeModes, conflict } = workbenchRuntimeScope(input.protocolAgents);
  const visibleAuthorityModes = uniqueNonEmpty(
    input.protocolAgents.map((agent) => agent.descriptor?.authority?.authority_mode),
  );
  const orchestratedAuthorityActive =
    normalized.frontendRuntimeMode === "orchestrated_gui" &&
    input.credentials.controlPlaneTokenConfigured;
  const directMeshAuthorityActive =
    normalized.frontendRuntimeMode === "direct_mesh_gui" &&
    input.credentials.directMeshTokenConfigured;
  const authorityLabel =
    normalized.frontendRuntimeMode === "direct_mesh_gui"
      ? directMeshAuthorityActive
        ? "direct-mesh authority"
        : "direct-mesh authority missing token"
      : orchestratedAuthorityActive
        ? input.credentials.clusterTokenConfigured
          ? "single orchestrator authority via cluster token"
          : "single orchestrator authority via control-plane token"
        : "orchestrator authority missing token";
  const exposureLabel =
    visibleClusterIds.length <= 1
      ? visibleClusterIds[0] ?? "single cluster scope"
      : `${visibleClusterIds.length} clusters visible`;
  const drift = normalized.violation ? "direct mesh missing endpoints" : conflict;

  return {
    authorityLabel,
    exposureLabel,
    driftLabel: drift ?? "aligned",
    hasViolation: drift !== null,
    visibleClusterIds,
    visibleRuntimeModes,
    visibleAuthorityModes,
  } satisfies WorkbenchGovernanceRuntimeDiagnostics;
}

export function buildWorkbenchGovernanceEnforcementPlan(input: {
  frontendRuntimeMode: FrontendRuntimeMode;
  diagnostics: WorkbenchGovernanceRuntimeDiagnostics;
}) {
  const shouldDowngrade =
    input.frontendRuntimeMode === "direct_mesh_gui" &&
    (input.diagnostics.hasViolation ||
      input.diagnostics.visibleClusterIds.length > 1 ||
      input.diagnostics.visibleRuntimeModes.length > 1);

  return {
    shouldDowngrade,
    nextFrontendRuntimeMode: shouldDowngrade ? "orchestrated_gui" : input.frontendRuntimeMode,
    reason: shouldDowngrade ? input.diagnostics.driftLabel : null,
  } satisfies WorkbenchGovernanceEnforcementPlan;
}

export function buildWorkbenchGovernanceConfig(input: WorkbenchControlSnapshot & {
  protocolAgents?: readonly ProtocolAgentDescriptor[];
}): WorkbenchGovernanceConfig {
  const normalized = normalizeWorkbenchGovernanceRuntime({
    frontendRuntimeMode: input.frontendRuntimeMode,
    directMeshEndpointsText: input.directMeshEndpointsText,
  });
  const topology = resolveWorkbenchAuthorityMode({
    frontendRuntimeMode: normalized.frontendRuntimeMode,
    protocolAgents: input.protocolAgents ?? [],
  });

  return {
    contractVersion: "kyuubiki.system-governance/v1",
    controlMode: normalized.frontendRuntimeMode,
    orchestration: {
      topology,
      singleOrchestratorPerAgent: true,
      multiOrchestratorAuthentication: "forbidden",
      offlineMeshWithoutOrchestratorAllowed: true,
    },
    uiSurface: {
      extensible: false,
      authority: "built_in_only",
      wasmPythonAutomationTarget: "stable_builtin_ui",
    },
    ownership: {
      hub: "system_entrypoint",
      workbench: "workflow_state_and_execution_intent",
      installer: "runtime_and_agent_deployment",
      agent: "execution_only",
    },
    library: {
      sourceOfTruth: "central_orchestrator_library",
      replication: "pull_on_demand",
      fullAgentMirrorAllowed: false,
    },
    connectivity: {
      declaredDirectMeshEndpoints: normalized.declaredDirectMeshEndpoints,
      controlPlaneTokenConfigured: input.credentials.controlPlaneTokenConfigured === true,
      clusterTokenConfigured: input.credentials.clusterTokenConfigured === true,
      directMeshTokenConfigured: input.credentials.directMeshTokenConfigured === true,
    },
  };
}

export function buildWorkbenchGovernanceRows(config: WorkbenchGovernanceConfig) {
  return [
    { label: "Control mode", value: config.controlMode },
    { label: "Topology", value: config.orchestration.topology },
    {
      label: "Agent orchestration",
      value: config.orchestration.singleOrchestratorPerAgent ? "single orch per agent" : "mutable",
    },
    {
      label: "Multi-orch auth",
      value: config.orchestration.multiOrchestratorAuthentication,
    },
    { label: "UI surface", value: config.uiSurface.authority },
    { label: "Agent library", value: config.library.replication },
  ];
}
