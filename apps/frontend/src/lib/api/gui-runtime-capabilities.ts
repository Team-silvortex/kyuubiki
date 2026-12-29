export type WorkbenchGuiHostKind = "browser" | "desktop_webview" | "mobile_webview";

export type WorkbenchGuiRuntimeCapability = {
  hostKind: WorkbenchGuiHostKind;
  canUseRemoteBackend: boolean;
  canHostOrchestra: boolean;
  canHostAgent: boolean;
  canInstallRuntime: boolean;
  canUseLocalhostBackend: boolean;
  backendSchemes: readonly ["http:", "https:"];
  posture: "remote_control" | "local_workstation";
};

export type WorkbenchGuiHostProbe = {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  isTauri?: boolean;
};

export type WorkbenchGuiBackendTargetDecision = {
  ok: boolean;
  reason?: "invalid_url" | "unsupported_scheme" | "localhost_forbidden" | "remote_unavailable";
};

export type GuiRuntimeCapabilityManifestBinding = {
  binding_id: string;
  target_kind:
    | "orchestra"
    | "agent"
    | "mesh"
    | "direct_runtime"
    | "installer_runtime"
    | "offline_bundle";
  binding_mode:
    | "http_control_plane"
    | "solver_rpc"
    | "direct_mesh"
    | "installer_plan"
    | "local_bundle"
    | "read_only";
  required_capabilities?: readonly string[];
  optional_capabilities?: readonly string[];
  mobile_supported: boolean;
};

export type GuiRuntimeCapabilityManifest = {
  schema_version: "kyuubiki.gui-runtime-capability-manifest/v1";
  surface_kind: "hub" | "workbench" | "installer" | "mobile_webview" | "browser_webview";
  runtime_bindings: readonly GuiRuntimeCapabilityManifestBinding[];
};

export type GuiRuntimeCapabilityBindingQuery = {
  hostKind?: WorkbenchGuiHostKind;
  includeOptional?: boolean;
};

export function resolveWorkbenchGuiRuntimeCapability(
  hostKind: WorkbenchGuiHostKind,
): WorkbenchGuiRuntimeCapability {
  const remoteBase = {
    hostKind,
    canUseRemoteBackend: true,
    backendSchemes: ["http:", "https:"] as const,
  };

  if (hostKind === "mobile_webview") {
    return {
      ...remoteBase,
      canHostOrchestra: false,
      canHostAgent: false,
      canInstallRuntime: false,
      canUseLocalhostBackend: false,
      posture: "remote_control",
    };
  }

  return {
    ...remoteBase,
    canHostOrchestra: hostKind === "desktop_webview",
    canHostAgent: hostKind === "desktop_webview",
    canInstallRuntime: hostKind === "desktop_webview",
    canUseLocalhostBackend: true,
    posture: "local_workstation",
  };
}

function isMobileSurface(manifest: GuiRuntimeCapabilityManifest, options: GuiRuntimeCapabilityBindingQuery) {
  return manifest.surface_kind === "mobile_webview" || options.hostKind === "mobile_webview";
}

function availableBindings(manifest: GuiRuntimeCapabilityManifest, options: GuiRuntimeCapabilityBindingQuery) {
  if (!isMobileSurface(manifest, options)) return manifest.runtime_bindings;
  return manifest.runtime_bindings.filter((binding) =>
    binding.mobile_supported === true && (
      (binding.target_kind === "orchestra" && binding.binding_mode === "http_control_plane") ||
      (binding.target_kind === "offline_bundle" && binding.binding_mode === "read_only")
    ),
  );
}

export function listGuiRuntimeManifestCapabilities(
  manifest: GuiRuntimeCapabilityManifest,
  options: GuiRuntimeCapabilityBindingQuery = {},
) {
  const capabilities = new Set<string>();
  for (const binding of availableBindings(manifest, options)) {
    for (const capability of binding.required_capabilities ?? []) capabilities.add(capability);
    if (options.includeOptional === true) {
      for (const capability of binding.optional_capabilities ?? []) capabilities.add(capability);
    }
  }
  return [...capabilities].sort();
}

export function hasGuiRuntimeManifestCapability(
  manifest: GuiRuntimeCapabilityManifest,
  capability: string,
  options: GuiRuntimeCapabilityBindingQuery = {},
) {
  return selectGuiRuntimeManifestBindings(manifest, capability, options).length > 0;
}

export function selectGuiRuntimeManifestBindings(
  manifest: GuiRuntimeCapabilityManifest,
  capability: string,
  options: GuiRuntimeCapabilityBindingQuery = {},
) {
  return availableBindings(manifest, options).filter((binding) => {
    if ((binding.required_capabilities ?? []).includes(capability)) return true;
    return options.includeOptional === true && (binding.optional_capabilities ?? []).includes(capability);
  });
}

export function resolveWorkbenchGuiRuntimeCapabilityFromManifest(
  hostKind: WorkbenchGuiHostKind,
  manifest: GuiRuntimeCapabilityManifest,
): WorkbenchGuiRuntimeCapability {
  const options = { hostKind, includeOptional: true };
  const base = resolveWorkbenchGuiRuntimeCapability(isMobileSurface(manifest, options) ? "mobile_webview" : hostKind);
  const bindings = availableBindings(manifest, options);
  if (base.hostKind === "mobile_webview") {
    return {
      ...base,
      canUseRemoteBackend: bindings.some((binding) => binding.target_kind === "orchestra"),
    };
  }

  const localBackendTargets = new Set(["agent", "mesh", "direct_runtime", "installer_runtime"]);
  const hasLocalBackendBinding = bindings.some((binding) =>
    localBackendTargets.has(binding.target_kind),
  );
  const hasInstallerBinding = bindings.some(
    (binding) => binding.target_kind === "installer_runtime" || binding.binding_mode === "installer_plan",
  );
  const capabilities = new Set(listGuiRuntimeManifestCapabilities(manifest, options));

  return {
    ...base,
    canHostOrchestra: base.canHostOrchestra && capabilities.has("orchestra.host"),
    canHostAgent: base.canHostAgent && capabilities.has("agent.host"),
    canInstallRuntime: base.canInstallRuntime && hasInstallerBinding,
    canUseLocalhostBackend: base.canUseLocalhostBackend && hasLocalBackendBinding,
  };
}

export function inferWorkbenchGuiHostKind(probe: WorkbenchGuiHostProbe = {}): WorkbenchGuiHostKind {
  const userAgent = (probe.userAgent ?? "").toLowerCase();
  const platform = (probe.platform ?? "").toLowerCase();
  const looksMobile =
    /android|iphone|ipad|ipod|mobile/u.test(userAgent) ||
    /iphone|ipad|ipod|android|ios/u.test(platform) ||
    (platform === "macintel" && (probe.maxTouchPoints ?? 0) > 1);

  // A native bridge exists on both desktop and mobile. It is not a desktop grant.
  if (looksMobile) return "mobile_webview";
  return probe.isTauri ? "desktop_webview" : "browser";
}

export function explainWorkbenchGuiRuntimeBoundary(capability: WorkbenchGuiRuntimeCapability) {
  if (capability.hostKind === "mobile_webview") {
    return {
      title: "Mobile GUI remote-control boundary",
      summary: capability.canUseRemoteBackend
        ? "Mobile WebView can operate the GUI and call remote backend APIs, but it cannot deploy or host orchestra, agents, or installer-managed runtimes."
        : "No mobile control plane is available. Local runtime hosting is not supported.",
      forbidden: ["host_orchestra", "host_agent", "install_runtime", "localhost_runtime_assumption"],
      allowed: capability.canUseRemoteBackend
        ? ["remote_backend_control", "workflow_authoring", "result_observation", "remote_job_submission"]
        : ["workflow_authoring", "result_observation"],
    };
  }

  return {
    title: "Workstation GUI runtime boundary",
    summary:
      "Desktop-capable GUI hosts may bind to local or remote backends while keeping runtime execution behind stable service contracts.",
    forbidden: ["ui_coupled_runtime_internals"],
    allowed: ["local_backend_control", "remote_backend_control", "installer_runtime_management"],
  };
}

export function isWorkbenchBackendTargetAllowedForGuiCapability(
  baseUrl: string,
  capability: WorkbenchGuiRuntimeCapability,
): WorkbenchGuiBackendTargetDecision {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }

  if (!capability.backendSchemes.includes(parsed.protocol as "http:" | "https:")) {
    return { ok: false, reason: "unsupported_scheme" };
  }

  if (isLocalhostName(parsed.hostname)) {
    if (!capability.canUseLocalhostBackend) return { ok: false, reason: "localhost_forbidden" };
  } else if (!capability.canUseRemoteBackend) {
    return { ok: false, reason: "remote_unavailable" };
  }

  return { ok: true };
}

function isLocalhostName(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^\[/u, "").replace(/[\].]$/u, "");
  return normalized === "localhost" || normalized.endsWith(".localhost") ||
    normalized === "0.0.0.0" || /^127(?:\.\d+){3}$/u.test(normalized) ||
    normalized === "::1" || normalized === "::" || /^::ffff:7f[\da-f]{2}:/u.test(normalized);
}
