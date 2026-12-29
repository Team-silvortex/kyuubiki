export const INSTALLER_RUNTIME_PAYLOAD_STATUS = {
  store_root: "runtime",
  active_version: "2.7.0",
  previous_version: null,
  installed_versions: ["2.7.0"],
  rendered: "runtime payload ready",
};

const HUB_REGRESSION_GATE = {
  schema_version: "kyuubiki.regression-gate-report/v1",
  generated_at_unix_s: 1782022702,
  catalog_path: "tmp/regression-lane-catalog.json",
  overall_gate_status: "warn",
  failing_lane_count: 0,
  warning_lane_count: 1,
  lanes: [
    {
      id: "workflow-mesh",
      title: "Workflow mesh",
      category: "workflow-regression",
      status: "pass",
      gate_status: "pass",
      gate_reasons: [],
      generated_at_unix_s: 1782021499,
      links: ["workflow-mesh-regression/index.json"],
    },
    {
      id: "direct-mesh-docker",
      title: "Direct-mesh Docker",
      category: "benchmark",
      status: "pass",
      gate_status: "pass",
      gate_reasons: [],
      generated_at_unix_s: 1782009037,
      links: ["direct-mesh-benchmark-container/latest/summary.json"],
    },
    {
      id: "workflow-catalog",
      title: "Workflow catalog",
      category: "workflow-benchmark",
      status: "pass",
      gate_status: "warn",
      gate_reasons: [
        "workflow.heat-thermo-quad-benchmark-json median regression 308% exceeded warn threshold 20%",
        "workflow.heat-thermo-quad-benchmark-json average regression 126.667% exceeded warn threshold 30%",
      ],
      generated_at_unix_s: 1781942450,
      links: ["workflow-catalog-benchmark/latest/compare.json"],
    },
  ],
  rendered: "overall gate: warn | failing lanes: 0 | warning lanes: 1",
};

const INSTALLER_REGRESSION_GATE = {
  schema_version: "kyuubiki.regression-gate-report/v1",
  generated_at_unix_s: 1782022702,
  catalog_path: "tmp/regression-lane-catalog.json",
  overall_gate_status: "warn",
  failing_lane_count: 0,
  warning_lane_count: 1,
  lanes: HUB_REGRESSION_GATE.lanes,
  rendered: "overall gate: warn | failing lanes: 0 | warning lanes: 1",
};

export function hubMockSource() {
  return `(() => {
  window.__mockErrors = [];
  window.__mockInvocations = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} }, configurable: true });
  let currentLanguage = "en";
  window.addEventListener("error", (event) => {
    window.__mockErrors.push({
      type: "error",
      message: event.message,
      filename: event.filename,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    window.__mockErrors.push({
      type: "unhandledrejection",
      message: String(event.reason?.message || event.reason || "unknown rejection"),
    });
  });

  const regressionGateReport = ${JSON.stringify(HUB_REGRESSION_GATE, null, 2)};
  const directMeshSnapshot = {
    baseline_path: "tests/integration/benchmarks/direct-mesh-docker-baseline.json",
    output_root: "tmp/direct-mesh-benchmark-container/latest",
    baseline_mean_elapsed_s: 53.457,
    baseline_mean_rss_kib: 84725,
    repeat: 3,
    docker_run_network: "host",
    latest_exists: true,
    latest_generated_at: "2026-06-21T05:57:48Z",
    latest_mean_elapsed_s: 54.771,
    latest_mean_rss_kib: 85102,
    elapsed_delta_pct: 2.458,
    rss_delta_pct: 0.445,
    status: "within_baseline",
  };

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, window.location.href);
    if (url.origin === "http://127.0.0.1:4000" || url.origin === "http://localhost:4000") {
      if (url.pathname === "/api/health") {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/workloads/catalog") {
        return new Response(JSON.stringify({ schema_version: "kyuubiki.workload-catalog/v1", workloads: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/workflows/catalog") {
        return new Response(JSON.stringify({ workflows: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.startsWith("/api/v1/jobs/")) {
        return new Response(JSON.stringify({ status: "completed", rendered: "workflow job completed" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/api/v1/security-events") {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  window.__TAURI__ = {
    core: {
      invoke: async (command, payload) => {
        window.__mockInvocations.push({ command, payload });
        switch (command) {
          case "get_global_language_preference":
            return { language: currentLanguage };
          case "set_global_language_preference":
            currentLanguage = payload?.payload?.language || "en";
            return { language: currentLanguage };
          case "hub_environment":
            return {
              deployment_mode: "orchestrated_gui",
              host_platform: "macos",
              installer_gui_hint: "apps/installer-gui",
              workbench_gui_hint: "apps/workbench-gui",
              workbench_url: "http://127.0.0.1:3000",
              orchestrator_url: "http://127.0.0.1:4000",
            };
          case "hub_direct_mesh_regression_snapshot":
            return directMeshSnapshot;
          case "service_status":
            if (window.__mockHubStatusUnavailable) throw new Error("offline fixture");
            return { rendered: "services available", summary: {
              deployment_mode: "local", control_mode: "standalone", authority_mode: "self_directed",
              frontend_status: "running", orchestrator_status: "running",
              active_agent_count: 1, agent_count: 1, agents: [{ label: "agent[5001]", status: "running" }],
            } };
          case "hot_service_status":
            return { rendered: "hot-loop: stopped (native runtime control)\\ndeployment-mode: local" };
          case "read_runtime_log": {
            const service = payload?.payload?.service;
            if (!service) throw new Error("missing runtime log service");
            return { service, rendered: service + ": fixture log" };
          }
          case "hub_regression_gate_report":
            return regressionGateReport;
          case "launch_workbench_gui":
            return "workbench launch mock";
          case "doctor_report":
            return { rendered: "doctor ok" };
          case "project_bundle_pick_path":
            return payload?.payload?.kind === "directory" ? "/tmp" : "/tmp/existing.kyuubiki";
          case "guarded_mutation_action":
            return payload?.payload?.action === "project_bundle_create"
              ? JSON.stringify({
                  created: true,
                  path: "/tmp/ui-created.kyuubiki",
                  summary: {
                    project_id: "ui-created-project",
                    project_name: "ui-created",
                    schema: "kyuubiki.project/v2",
                    layout: "kyuubiki.project-layout/v1",
                  },
                })
              : "guarded mutation mock";
          case "open_docs_index":
            return "docs index mock";
          case "project_bundle_inspect":
            return JSON.stringify({ project_id: "ui-project", project_name: "UI project", schema: "kyuubiki.project/v2", layout: "kyuubiki.project-layout/v1", models: [], versions: [], jobs: [], results: [] });
          case "project_bundle_validate":
            return "project bundle validate mock";
          default:
            return null;
        }
      },
    },
    event: {
      listen: async () => () => {},
    },
  };
})();`;
}

export function installerMockSource() {
  return `(() => {
  window.__mockErrors = [];
  window.__mockInvocations = [];
  let currentLanguage = "en";
  let downloadedUpdateRecord = null;
  let appliedUpdateRecord = null;
  let savedEnvironment = null;
  window.addEventListener("error", (event) => {
    window.__mockErrors.push({
      type: "error",
      message: event.message,
      filename: event.filename,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    window.__mockErrors.push({
      type: "unhandledrejection",
      message: String(event.reason?.message || event.reason || "unknown rejection"),
    });
  });

  const regressionGateReport = ${JSON.stringify(INSTALLER_REGRESSION_GATE, null, 2)};
  const doctorReport = {
    platform: "macos",
    workspace: ".",
    checks: [
      { label: "Rust toolchain", ok: true },
      { label: "Node runtime", ok: true },
      { label: "Release layout", ok: true },
    ],
    rendered: "doctor ok",
  };

  window.__TAURI__ = {
    core: {
      invoke: async (command, payload) => {
        window.__mockInvocations.push({ command, payload });
        switch (command) {
          case "get_global_language_preference":
            return { language: currentLanguage };
          case "set_global_language_preference":
            currentLanguage = payload?.payload?.language || "en";
            return { language: currentLanguage };
          case "doctor_report":
            if (window.__installerDoctorUnavailable) throw new Error("fixture doctor unavailable");
            return doctorReport;
          case "installation_integrity_report":
            return {
              schema_version: "kyuubiki.installation-integrity/v1",
              platform: "macos",
              workspace: ".",
              current_version: "2.0.0",
              contract_rules: [],
              layout: [{ label: "Desktop", relative_path: ".", required: true, present: true, size_bytes: 512 }],
              version_checks: [{ label: "Shell", expected: "2.0.0", actual: "2.0.0", ok: true }],
              residues: [],
              issues: [],
              rendered: "integrity clear",
            };
          case "unified_update_plan":
            return {
              schema_version: "kyuubiki.unified-update-plan/v1",
              workspace: ".",
              current_version: "2.0.0",
              target_channel: "stable",
              target_tag: "moxi",
              target_version: "2.0.0",
              update_state: "unknown",
              summary: "No update pending.",
              contract_rules: [],
              artifacts: [],
              rendered: "update plan ready",
            };
          case "update_source_config":
            return {
              schema_version: "kyuubiki.update-source-config/v1",
              catalog_path: "tmp/unified-update/catalog.json",
              artifact_root: "tmp/unified-update/artifacts",
              download_dir: "tmp/unified-update/downloads",
              rendered: "local update source",
            };
          case "unified_update_preview":
            return {
              schema_version: "kyuubiki.unified-update-preview/v1",
              channel: "stable",
              target_version: "1.13.0",
              overall_status: "ready_for_apply",
              blocking_issues: 0,
              removable_residue: 0,
              steps: [],
              rendered: "preview ready",
            };
          case "runtime_payload_status":
            return ${JSON.stringify(INSTALLER_RUNTIME_PAYLOAD_STATUS)};
          case "installer_provenance_status":
            return {
              status: "verified",
              record_count: 1,
              head_digest: "d".repeat(64),
              ledger_schema: "kyuubiki.desktop-audit-ledger/v1",
              ledger_path: ".kyuubiki/installer/provenance.jsonl",
              rendered: "installer provenance verified",
            };
          case "latest_downloaded_update_record":
            return downloadedUpdateRecord;
          case "latest_applied_update_record":
            return appliedUpdateRecord;
          case "latest_staged_update_record":
            return null;
          case "read_env_file":
            return savedEnvironment;
          case "guarded_mutation_action": {
            const action = payload?.payload?.action;
            if (action === "write_env_file") {
              const form = payload.payload.envPayload;
              savedEnvironment = {
                deployment_mode: form.deploymentMode,
                storage_backend: form.storageBackend,
                agent_discovery: form.agentDiscovery,
                sqlite_database_path: form.sqliteDatabasePath,
                database_url_configured: Boolean(form.databaseUrlConfigured || form.databaseUrl),
              };
              return "environment written";
            }
            if (action === "download_update") {
              downloadedUpdateRecord = {
                channel: "stable",
                target_version: "2.7.1",
                download_dir: "dist/downloads/stable-2.7.1",
                manifest_path: "dist/downloads/stable-2.7.1/manifests/downloaded-update.json",
                downloaded_paths: ["dist/downloads/stable-2.7.1/installer/app/installer.bin"],
                rendered: "downloaded and digest verified",
              };
              return "downloaded and digest verified";
            }
            if (action === "apply_downloaded_update") {
              if (!downloadedUpdateRecord) throw new Error("download is required before apply");
              appliedUpdateRecord = {
                channel: downloadedUpdateRecord.channel,
                target_version: downloadedUpdateRecord.target_version,
                apply_dir: "dist/downloads/applied/stable-2.7.1",
                manifest_path: "dist/downloads/applied/stable-2.7.1/manifests/applied-update.json",
                source_download_manifest_path: downloadedUpdateRecord.manifest_path,
                rendered: "applied after digest revalidation",
              };
              return "applied after digest revalidation";
            }
            return "guarded mutation mock";
          }
          case "remote_deploy_policy":
            return {
              allowed_hosts: "solver-a",
              allowed_workspace_roots: "/opt/kyuubiki",
              effective_allowed_hosts: "solver-a",
              effective_allowed_workspace_roots: "/opt/kyuubiki",
              config_path: "config/installer-remote-policy.json",
              rendered: "remote policy mock",
            };
          case "certificate_authority_policy":
            return {
              storage_root: ".kyuubiki/credentials/installer/certificates",
              root_common_name: "kyuubiki-test-ca",
              default_validity_days: 365,
              require_for_orchestrated: true,
              require_for_offline_mesh: true,
              allow_ssh_trust_bootstrap: false,
              ca_initialized: false,
              config_path: "config/installer-certificate-policy.json",
              inventory_path: ".kyuubiki/credentials/installer/certificates/inventory.json",
              certificates: [],
              active_certificate_count: 0,
              revoked_certificate_count: 0,
              rendered: "certificate policy mock",
            };
          case "remote_node_registry":
            return {
              nodes: [{ label: "solver-a", target_host: "192.0.2.10", ssh_user: "kyuubiki", ssh_port: 22, workspace: "/opt/kyuubiki", control_mode: "orchestrated" }],
              rendered: "remote node registry mock",
            };
          case "service_status":
            return {
              rendered: "frontend healthy | orchestrator healthy | agents healthy",
              summary: {
                deployment_mode: "local",
                frontend_status: "running",
                orchestrator_status: "running",
                agent_count: 2,
                active_agent_count: 2,
                agents: [{ id: "agent-a", status: "running" }, { id: "agent-b", status: "running" }],
              },
            };
          case "regression_gate_report":
            return regressionGateReport;
          case "export_launch":
            if (!payload?.payload?.platform) throw new Error("missing launch platform");
            return "launch manifest for " + payload.payload.platform;
          case "read_runtime_log":
          case "start_log_stream":
          case "stop_log_stream":
            if (!payload?.payload?.service) throw new Error("missing runtime log service");
            return command === "read_runtime_log"
              ? { service: payload.payload.service, rendered: "runtime log mock" } : "ok";
          default:
            return null;
        }
      },
    },
    event: {
      listen: async () => () => {},
    },
  };
})();`;
}
